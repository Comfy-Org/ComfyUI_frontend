import { t } from '@/platform/extApiEcs/schema'
import {
  ExecState,
  Groups,
  NodeMode,
  WORKSPACE,
  defineComponent,
  defineExtension,
  defineSetting,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  DeferredCommandBuffer,
  EcsExtensionDefinition,
  ExecCtx,
  GroupId,
  NodeExecutionMode,
  NodeId,
  PresentCtx,
  WorldReader
} from '@/platform/extApiEcs/types'

interface NodeTimingValue {
  readonly status: 'running' | 'done'
  readonly startedAt?: number
  readonly durationMs?: number
}

const TIMING_BADGE_ID = 'easyuse-timing'

const ShowExecutionTimingSetting = defineSetting(
  'easyUse.showExecutionTiming',
  {
    name: 'Show Execution Timing Badges',
    category: ['Easy-Use', 'Execution'],
    description:
      'Displays live ephemeral execution duration badges on nodes without dirtying the workflow.',
    schema: t.boolean(),
    defaultValue: true
  }
)

const NodeTiming = defineComponent<NodeTimingValue, false>('easyUse:timing', {
  target: 'node',
  persist: false
})

function formatDurationMs(durationMs: number): string {
  const safe = Math.max(0, durationMs)
  if (safe < 1000) return `${Math.round(safe)}ms`
  return `${(safe / 1000).toFixed(2)}s`
}

function clearAllTimingBadges(ctx: ExecCtx | PresentCtx): void {
  for (const nodeId of ctx.query()) {
    ctx.setBadge(nodeId, TIMING_BADGE_ID, null)
    ctx.set(nodeId, NodeTiming, undefined)
  }
}

function resolveDurationMs(
  ctx: ExecCtx,
  nodeId: NodeId,
  finishedAt?: number
): number {
  const execDuration = ctx.get(nodeId, ExecState)?.durationMs
  if (execDuration !== undefined) return execDuration
  const startedAt = ctx.get(nodeId, NodeTiming)?.startedAt
  if (startedAt !== undefined && finishedAt !== undefined) {
    return Math.max(0, finishedAt - startedAt)
  }
  return 0
}

function findGroupNodeIds(
  world: WorldReader,
  groupId: GroupId | undefined
): readonly NodeId[] {
  if (!groupId) return []
  const groups = world.get(WORKSPACE, Groups)?.groups ?? []
  return groups.find((group) => group.id === groupId)?.nodeIds ?? []
}

function isGroupBypassed(
  world: WorldReader,
  nodeIds: readonly NodeId[]
): boolean {
  return (
    nodeIds.length > 0 &&
    nodeIds.every((id) => world.get(id, NodeMode) === 'bypass')
  )
}

function toggleGroupBypass(
  world: WorldReader,
  cmd: DeferredCommandBuffer,
  groupId: GroupId
): void {
  const nodeIds = findGroupNodeIds(world, groupId)
  if (nodeIds.length === 0) return
  const nextMode: NodeExecutionMode = isGroupBypassed(world, nodeIds)
    ? 'always'
    : 'bypass'
  for (const nodeId of nodeIds) {
    cmd.setMode(nodeId, nextMode)
  }
}

/** Bevy ECS (`@comfyorg/ext-ecs`) simulacrum of ComfyUI-Easy-Use. */
export const easyUseEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/easy-use',
  version: '0.1.0',
  components: [NodeTiming],
  settings: [ShowExecutionTimingSetting],
  systems: {
    present: [
      {
        id: 'easy-use-timing-visibility',
        run(ctx) {
          if (!ctx.setting(ShowExecutionTimingSetting)) {
            clearAllTimingBadges(ctx)
          }
        }
      }
    ]
  },
  observers: [
    observe('execution:start', (_payload, ctx) => {
      clearAllTimingBadges(ctx)
    }),
    observe('execution:nodeExecuting', (payload, ctx) => {
      if (!ctx.setting(ShowExecutionTimingSetting)) {
        ctx.setBadge(payload.nodeId, TIMING_BADGE_ID, null)
        return
      }
      ctx.set(payload.nodeId, NodeTiming, {
        status: 'running',
        startedAt: payload.at
      })
      ctx.setBadge(payload.nodeId, TIMING_BADGE_ID, {
        text: 'Running...',
        tone: 'active',
        slot: 'header'
      })
    }),
    observe('execution:nodeExecuted', (payload, ctx) => {
      if (!ctx.setting(ShowExecutionTimingSetting)) {
        ctx.setBadge(payload.nodeId, TIMING_BADGE_ID, null)
        return
      }
      const durationMs = resolveDurationMs(ctx, payload.nodeId, payload.at)
      const label = formatDurationMs(durationMs)
      ctx.set(payload.nodeId, NodeTiming, {
        status: 'done',
        durationMs
      })
      ctx.setBadge(payload.nodeId, TIMING_BADGE_ID, {
        text: label,
        tone: 'ok',
        slot: 'header',
        tooltip: `Executed in ${label}`
      })
    })
  ],
  menus: [
    {
      target: 'group',
      items: [
        {
          id: 'easyuse-toggle-group-bypass',
          group: 'Easy-Use',
          order: 10,
          label(menuCtx) {
            const nodeIds = findGroupNodeIds(menuCtx.world, menuCtx.groupId)
            return isGroupBypassed(menuCtx.world, nodeIds)
              ? 'Enable Group Nodes'
              : 'Bypass Group Nodes'
          },
          when: (menuCtx) => menuCtx.groupId !== undefined,
          run(menuCtx) {
            if (!menuCtx.groupId) return
            toggleGroupBypass(menuCtx.world, menuCtx.cmd, menuCtx.groupId)
          }
        }
      ]
    }
  ]
})
