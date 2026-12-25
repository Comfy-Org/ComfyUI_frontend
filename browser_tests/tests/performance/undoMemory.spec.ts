import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import type { WorkspaceStore } from '@e2e/types/globals'

test(
  'Moving a node reuses unchanged text across undo steps',
  { tag: '@perf' },
  async ({ comfyPage }) => {
    const { page, workflow } = comfyPage
    const payloadSize = 2 * 1024 * 1024
    const warmup = 4
    const moves = 12
    const graph = await comfyPage.nodeOps.getSerializedGraph()
    graph.extra = { ...graph.extra, payload: 'A'.repeat(payloadSize) }
    await workflow.loadGraphData(graph)
    await expect.poll(() => workflow.getUndoQueueSize()).toBe(0)
    await fitToViewInstant(comfyPage)
    const node = await comfyPage.nodeOps.getNodeRefByType('EmptyLatentImage')
    const session = await page.context().newCDPSession(page)
    async function retainedAfterMoves(count: number, undoSize: number) {
      for (let i = 0; i < count; i++) {
        await node.dragBy({ x: i % 2 ? -40 : 40, y: 0 })
        await workflow.waitForHistorySettled()
      }
      await expect.poll(() => workflow.getUndoQueueSize()).toBe(undoSize)
      await session.send('HeapProfiler.collectGarbage')
      await session.send('HeapProfiler.collectGarbage')
      return (await session.send('Runtime.getHeapUsage')).usedSize
    }

    try {
      const before = await retainedAfterMoves(warmup, warmup)
      const after = await retainedAfterMoves(moves, warmup + moves)
      const preserved = await page.evaluate((size) => {
        const store = window.app!.extensionManager as WorkspaceStore
        const history = store.workflow.activeWorkflow!.changeTracker.undoQueue
        const payload = 'A'.repeat(size)
        return history.every((state) => state.extra?.payload === payload)
      }, payloadSize)
      expect(preserved).toBe(true)
      // A full copy per move retains at least 24 MiB. Allow for unrelated page allocations.
      expect(after - before).toBeLessThan((payloadSize * moves) / 2)
    } finally {
      await session.detach()
    }
  },
)
