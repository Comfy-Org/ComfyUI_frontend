import type { NodeId } from '@/platform/extApi/types'
import type { SimulacrumActivate } from '@/platform/extApi/simulacra/activate'

/** Shows each node's execution time as its status, through the ephemeral `present` writer. */
export const activateTimingStatusHybrid: SimulacrumActivate = (ctx) => {
  const startedAt = new Map<NodeId, number>()

  ctx.queue.onNodeExecuting(({ nodeId, at }, present) => {
    startedAt.set(nodeId, at)
    present.setStatus(nodeId, { level: 'info', text: '…' })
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
    present.setStatus(nodeId, { level: 'info', text: `${ms}ms` })
  })
}
