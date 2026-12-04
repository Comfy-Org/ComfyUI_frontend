import { t } from '@/platform/extApi/schema'
import { defineComponent } from '@/platform/extApi/tokens'
import type { ExtensionActivate } from '@/platform/extApi/types'

type RgthreeNodeMeta = Readonly<Record<string, string | boolean>>

function parseRgthreeMeta(raw: unknown): RgthreeNodeMeta | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined
  }
  const record = raw as Record<string, unknown>
  const out: Record<string, string | boolean> = {}
  if (typeof record.note === 'string') out.note = record.note
  if (typeof record.fastMuted === 'boolean') out.fastMuted = record.fastMuted
  return out
}

function migrateLegacyRgthreeMeta(
  legacy: Readonly<Record<string, unknown>>
): RgthreeNodeMeta | undefined {
  if (typeof legacy.rgthree_note !== 'string') return undefined
  return { note: legacy.rgthree_note }
}

const RGTHREE_NODE_META = defineComponent('rgthree.nodeMeta', {
  target: 'node',
  persist: true,
  schema: t.custom<RgthreeNodeMeta>(parseRgthreeMeta),
  migrateLegacy: migrateLegacyRgthreeMeta
})

/** Simulacrum of rgthree-comfy built on Proposal H (`@comfyorg/ext`). */
export const activateRgthreeSimulacrum: ExtensionActivate = (ctx) => {
  ctx.components.register(RGTHREE_NODE_META)

  ctx.present.forAllNodes((node) => {
    if (node.mode !== 'bypass') return undefined
    return {
      badges: [
        {
          id: 'fast-bypass',
          text: 'RG3 Bypass',
          tone: 'warn',
          slot: 'header'
        }
      ]
    }
  })

  ctx.menus.addAction({
    id: 'rgthree-queue-selected',
    target: 'node',
    group: 'rgthree',
    order: 10,
    label: 'Queue Selected Output',
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    async run(menuCtx) {
      if (!menuCtx.nodeId) return
      await ctx.queue.run(menuCtx.doc.info.uid, {
        targetNodeIds: [menuCtx.nodeId]
      })
    }
  })

  ctx.menus.addAction({
    id: 'rgthree-toggle-bypass',
    target: 'node',
    group: 'rgthree',
    order: 20,
    label(menuCtx) {
      const node = menuCtx.nodeId
        ? menuCtx.doc.getNode(menuCtx.nodeId)
        : undefined
      return node?.mode === 'bypass' ? 'Unbypass Node' : 'Bypass Node'
    },
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      const targetNodeId = menuCtx.nodeId
      const node = menuCtx.doc.getNode(targetNodeId)
      if (!node) return
      const nextBypass = node.mode !== 'bypass'
      const currentMeta = menuCtx.doc.getComponent(
        RGTHREE_NODE_META,
        targetNodeId
      )
      menuCtx.doc.edit((tx) => {
        tx.node(targetNodeId)
          .mode(nextBypass ? 'bypass' : 'always')
          .set(RGTHREE_NODE_META, {
            ...(currentMeta?.note ? { note: currentMeta.note } : {}),
            fastMuted: nextBypass
          })
      })
    }
  })

  ctx.rules.onNodeDoubleClick(({ doc, nodeId }) => {
    const meta = doc.getComponent(RGTHREE_NODE_META, nodeId)
    if (!meta?.note) return
    ctx.ui.notify({
      severity: 'info',
      summary: 'rgthree Note',
      detail: String(meta.note)
    })
  })

  ctx.rules.registerConnectionRule(
    (candidate) => candidate.source.nodeId !== candidate.target.nodeId
  )

  ctx.rules.registerNodeDropHandler({
    nodeTypes: [],
    canDrop: (file) =>
      file.type === 'application/json' ||
      Boolean(file.name?.toLowerCase().endsWith('.json')),
    async onDrop(doc, nodeId, file) {
      const result = doc.edit((tx) => {
        tx.node(nodeId).set(RGTHREE_NODE_META, { note: `preset:${file.name}` })
      })
      return result.ok
    }
  })
}
