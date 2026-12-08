import type { ExtensionActivate, NodeId } from '@/platform/extApi/types'

/**
 * Proposal H — Op 5 (Execution Timing + Multi-Badge Tray):
 * Uses `onNodeExecuting` / `onNodeExecuted` with compile-time ephemeral `present`
 * writer. Badges are keyed by `(packId, 'timing')` so competing telemetry packs
 * never clobber each other.
 */
export const activateTimingBadgesHybrid: ExtensionActivate = (ctx) => {
  const startedAt = new Map<NodeId, number>()

  ctx.queue.onNodeExecuting(({ nodeId, at }, present) => {
    startedAt.set(nodeId, at)
    present.setBadge(nodeId, 'timing', {
      text: '…',
      tone: 'active',
      slot: 'header'
    })
  })

  ctx.queue.onNodeExecuted(({ nodeId, at, output }, present) => {
    const start = startedAt.get(nodeId)
    startedAt.delete(nodeId)
    const ms =
      typeof output.duration_ms === 'number'
        ? Math.round(output.duration_ms)
        : start !== undefined && at !== undefined
          ? Math.round(at - start)
          : 0
    present.setBadge(nodeId, 'timing', {
      text: `${ms}ms`,
      tone: 'ok',
      slot: 'header'
    })
  })
}
