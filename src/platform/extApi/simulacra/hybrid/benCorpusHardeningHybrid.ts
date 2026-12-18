import { nodeIn } from '@/platform/extApi/simulacra/readerNodes'
import type { SimulacrumActivate } from '@/platform/extApi/simulacra/activate'

/** Shows a widget normalizer, a node double-click rule, a custom slot type color and the deprecated virtual-node resolver. */
export const activateBenCorpusHardeningHybrid: SimulacrumActivate = (
  ctx,
  migration
) => {
  ctx.defs.setTypeColor('MYPACK_BUS', '#f59e0b')

  ctx.rules.registerWidgetNormalizer(({ nodeType, widgetName, value }) => {
    if (nodeType !== 'ResolutionPad' || widgetName !== 'width') return undefined
    if (typeof value !== 'number') return undefined
    return Math.max(64, Math.min(2048, Math.round(value / 64) * 64))
  })

  ctx.rules.onNodeDoubleClick(({ doc, nodeId }) => {
    const node = nodeIn(doc, nodeId)
    if (!node || node.type !== 'ResolutionPad') return
    doc.edit((tx) => tx.node(nodeId).collapsed(!node.collapsed))
  })

  migration.registerLegacyVirtualResolver(ctx, {
    id: 'legacy-set-get-bridge',
    nodeTypes: ['SetNode', 'GetNode'],
    resolve({ doc, nodeId }) {
      const node = nodeIn(doc, nodeId)
      if (!node) return undefined
      return { omitFromPrompt: true }
    }
  })
}
