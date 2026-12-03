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

/** Simulacrum of rgthree-comfy built strictly on `@comfyorg/ext`. */
export const activateRgthreeSimulacrum: ExtensionActivate = (ctx) => {
  const nodeMeta = ctx.components.define({
    key: 'rgthree.nodeMeta',
    target: 'node',
    parse: parseRgthreeMeta,
    migrateLegacy: migrateLegacyRgthreeMeta,
    persist: true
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
      const node = menuCtx.doc.getNode(menuCtx.nodeId)
      if (!node) return
      const nextBypass = node.mode !== 'bypass'
      const currentMeta = menuCtx.doc.getComponent(nodeMeta, menuCtx.nodeId)
      menuCtx.doc.dispatch([
        {
          op: 'setNodeFields',
          nodeId: menuCtx.nodeId,
          mode: nextBypass ? 'bypass' : 'always'
        },
        {
          op: 'setComponent',
          componentKey: nodeMeta.key,
          targetId: menuCtx.nodeId,
          value: {
            ...(currentMeta?.note ? { note: currentMeta.note } : {}),
            fastMuted: nextBypass
          }
        }
      ])
    }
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
      const result = doc.dispatch([
        {
          op: 'setComponent',
          componentKey: nodeMeta.key,
          targetId: nodeId,
          value: { note: `preset:${file.name}` }
        }
      ])
      return result.ok
    }
  })
}
