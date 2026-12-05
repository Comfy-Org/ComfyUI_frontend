import { t } from '@/platform/extApiEcs/schema'
import {
  NodeMode,
  Selection,
  WORKSPACE,
  defineCommand,
  defineComponent,
  defineExtension
} from '@/platform/extApiEcs/tokens'
import type {
  DeferredCommandBuffer,
  EcsExtensionDefinition,
  NodeId,
  PresentCtx,
  WorldReader
} from '@/platform/extApiEcs/types'

interface RgthreeStateValue {
  readonly note?: string
  readonly fastBypassed?: boolean
  readonly fastMuted?: boolean
}

function migrateLegacyRgthreeState(
  legacy: Readonly<Record<string, unknown>>
): RgthreeStateValue | undefined {
  if (typeof legacy.rgthree_note !== 'string') return undefined
  return { note: legacy.rgthree_note }
}

const RgthreeState = defineComponent<RgthreeStateValue>('rgthree:state', {
  target: 'node',
  persist: true,
  schema: t.object({
    note: t.optional(t.string()),
    fastBypassed: t.optional(t.boolean()),
    fastMuted: t.optional(t.boolean())
  }),
  migrateLegacy: migrateLegacyRgthreeState
})

const QUEUE_SELECTED_CMD = defineCommand('rgthree:queueSelected', {
  label: 'rgthree: Queue Selected Output'
})

const TOGGLE_BYPASS_CMD = defineCommand('rgthree:toggleBypass', {
  label: 'rgthree: Toggle Bypass on Selected'
})

const TOGGLE_MUTE_CMD = defineCommand('rgthree:toggleMute', {
  label: 'rgthree: Toggle Mute on Selected'
})

function toggleNodeMode(
  world: WorldReader,
  cmd: DeferredCommandBuffer,
  nodeId: NodeId,
  targetMode: 'bypass' | 'mute'
): void {
  const currentMode = world.get(nodeId, NodeMode) ?? 'always'
  const enableTarget = currentMode !== targetMode
  const existing = world.get(nodeId, RgthreeState)
  cmd.setMode(nodeId, enableTarget ? targetMode : 'always')
  cmd.setComponent(nodeId, RgthreeState, {
    ...(existing?.note ? { note: existing.note } : {}),
    fastBypassed: targetMode === 'bypass' ? enableTarget : false,
    fastMuted: targetMode === 'mute' ? enableTarget : false
  })
}

function presentRgthreeNode(ctx: PresentCtx, nodeId: NodeId): void {
  const mode = ctx.get(nodeId, NodeMode)
  if (mode === 'bypass') {
    ctx.setBadge(nodeId, 'rgthree-mode', {
      text: 'RG3 Bypass',
      tone: 'warn',
      slot: 'header'
    })
  } else if (mode === 'mute') {
    ctx.setBadge(nodeId, 'rgthree-mode', {
      text: 'RG3 Mute',
      tone: 'neutral',
      slot: 'header'
    })
  } else {
    ctx.setBadge(nodeId, 'rgthree-mode', null)
  }

  const state = ctx.get(nodeId, RgthreeState)
  if (state?.note) {
    ctx.setBadge(nodeId, 'rgthree-note', {
      text: 'Note',
      tone: 'info',
      slot: 'header',
      tooltip: state.note
    })
  } else {
    ctx.setBadge(nodeId, 'rgthree-note', null)
  }
}

function presentRgthreeNodes(ctx: PresentCtx): void {
  for (const nodeId of ctx.query()) {
    presentRgthreeNode(ctx, nodeId)
  }
}

/** Bevy ECS (`@comfyorg/ext-ecs`) simulacrum of rgthree-comfy. */
export const rgthreeEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/rgthree',
  version: '0.1.0',
  components: [RgthreeState],
  commands: [
    {
      token: QUEUE_SELECTED_CMD,
      run({ world, cmd }) {
        const nodeIds = world.get(WORKSPACE, Selection)?.nodeIds ?? []
        if (nodeIds.length === 0) return
        cmd.queuePrompt({ targetNodeIds: nodeIds })
      }
    },
    {
      token: TOGGLE_BYPASS_CMD,
      run({ world, cmd }) {
        const nodeIds = world.get(WORKSPACE, Selection)?.nodeIds ?? []
        for (const nodeId of nodeIds) {
          toggleNodeMode(world, cmd, nodeId, 'bypass')
        }
      }
    },
    {
      token: TOGGLE_MUTE_CMD,
      run({ world, cmd }) {
        const nodeIds = world.get(WORKSPACE, Selection)?.nodeIds ?? []
        for (const nodeId of nodeIds) {
          toggleNodeMode(world, cmd, nodeId, 'mute')
        }
      }
    }
  ],
  systems: {
    present: [{ id: 'rgthree-present', run: presentRgthreeNodes }]
  },
  menus: [
    {
      target: 'node',
      items: [
        {
          id: 'rgthree-queue-selected',
          group: 'rgthree',
          order: 10,
          label: 'Queue Selected Output',
          command: QUEUE_SELECTED_CMD,
          when: (menuCtx) => menuCtx.nodeId !== undefined,
          run(menuCtx) {
            if (!menuCtx.nodeId) return
            menuCtx.cmd.queuePrompt({ targetNodeIds: [menuCtx.nodeId] })
          }
        },
        {
          id: 'rgthree-toggle-bypass',
          group: 'rgthree',
          order: 20,
          label(menuCtx) {
            const mode = menuCtx.nodeId
              ? menuCtx.world.get(menuCtx.nodeId, NodeMode)
              : undefined
            return mode === 'bypass' ? 'Unbypass Node' : 'Bypass Node'
          },
          command: TOGGLE_BYPASS_CMD,
          when: (menuCtx) => menuCtx.nodeId !== undefined,
          run(menuCtx) {
            if (!menuCtx.nodeId) return
            toggleNodeMode(menuCtx.world, menuCtx.cmd, menuCtx.nodeId, 'bypass')
          }
        },
        {
          id: 'rgthree-toggle-mute',
          group: 'rgthree',
          order: 30,
          label(menuCtx) {
            const mode = menuCtx.nodeId
              ? menuCtx.world.get(menuCtx.nodeId, NodeMode)
              : undefined
            return mode === 'mute' ? 'Unmute Node' : 'Mute Node'
          },
          command: TOGGLE_MUTE_CMD,
          when: (menuCtx) => menuCtx.nodeId !== undefined,
          run(menuCtx) {
            if (!menuCtx.nodeId) return
            toggleNodeMode(menuCtx.world, menuCtx.cmd, menuCtx.nodeId, 'mute')
          }
        }
      ]
    }
  ],
  doubleClickHandlers: [
    {
      id: 'rgthree-note-inspector',
      onDoubleClick({ world, cmd, nodeId }) {
        const state = world.get(nodeId, RgthreeState)
        if (!state?.note) return false
        cmd.notify({
          severity: 'info',
          summary: 'rgthree Note',
          detail: state.note
        })
        return true
      }
    }
  ],
  connectionValidators: [
    {
      id: 'rgthree-no-self-loop',
      validate(request) {
        if (request.origin.nodeId === request.target.nodeId) {
          return {
            allow: false,
            reason: 'Self-loop connections are not allowed'
          }
        }
        return true
      }
    }
  ],
  dropHandlers: [
    {
      id: 'rgthree-json-workflow-drop',
      accept: (file) =>
        file.type === 'application/json' ||
        Boolean(file.name?.toLowerCase().endsWith('.json')),
      onDrop({ world, cmd, nodeId, file }) {
        const existing = world.get(nodeId, RgthreeState)
        const note = `preset:${file.name}`
        cmd.setComponent(nodeId, RgthreeState, {
          ...existing,
          note
        })
        cmd.notify({
          severity: 'info',
          summary: 'rgthree Workflow Preset Attached',
          detail: note
        })
        return true
      }
    }
  ]
})
