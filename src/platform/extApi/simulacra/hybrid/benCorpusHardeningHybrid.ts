import type { ExtensionActivate } from '@/platform/extApi/types'

/**
 * Proposal H — Ben Corpus Hardening Showcase:
 * Exercises the corpus-proven primitives surfaced by Ben's 128-pack / 72.7M-dl
 * audit and Review Notes (Q9, Q16, Q17, Keep V4 #8):
 * - `rules.onNodeDoubleClick` (57 V1 packs)
 * - `rules.registerWidgetNormalizer` (16 V1 packs, single-undo pre-commit snap)
 * - `present.forAllNodes` wildcard ordering (runs AFTER owning-pack & type rules)
 * - `defs.setTypeColor` for pack-owned custom slot types (refuses core overrides)
 * - `@deprecated queue.registerLegacyVirtualResolver` bridge for top-5 packs
 */
export const activateBenCorpusHardeningHybrid: ExtensionActivate = (ctx) => {
  ctx.defs.setTypeColor('MYPACK_BUS', '#f59e0b')

  // Pre-commit width normalizer: snaps to multiples of 64 within the SAME undo step
  ctx.rules.registerWidgetNormalizer(({ nodeType, widgetName, value }) => {
    if (nodeType !== 'ResolutionPad' || widgetName !== 'width') return undefined
    if (typeof value !== 'number') return undefined
    return Math.max(64, Math.min(2048, Math.round(value / 64) * 64))
  })

  // Double-click notification: toggles collapsed state cleanly through doc.edit
  ctx.rules.onNodeDoubleClick(({ doc, nodeId }) => {
    const node = doc.getNode(nodeId)
    if (!node || node.type !== 'ResolutionPad') return
    doc.edit((tx) => tx.node(nodeId).collapsed(!node.collapsed))
  })

  // Wildcard presentation rule (Q9: runs strictly after owning-pack & type-targeted rules)
  ctx.present.forAllNodes((node) =>
    node.mode === 'bypass'
      ? {
          badges: [
            { id: 'bypassed', text: 'BYPASS', tone: 'warn', slot: 'header' }
          ]
        }
      : undefined
  )

  // @deprecated virtual-node prompt bridge (emits deprecation telemetry toward Python V3)
  ctx.queue.registerLegacyVirtualResolver({
    id: 'legacy-set-get-bridge',
    nodeTypes: ['SetNode', 'GetNode'],
    resolve({ doc, nodeId }) {
      const node = doc.getNode(nodeId)
      if (!node) return undefined
      return { omitFromPrompt: true }
    }
  })
}
