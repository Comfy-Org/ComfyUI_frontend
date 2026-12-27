import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { recordNodeCreations } from '@e2e/fixtures/utils/nodeCreatedObserver'

const ADDED_TITLE = 'KSampler'

test.describe('Node search box insertion target', { tag: '@node' }, () => {
  test('adds to the viewed subgraph, not the root graph', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
    await comfyPage.subgraph.enterSubgraphWithFallback('2')
    const nodeCreatedTitles = await recordNodeCreations(comfyPage)
    const rootBefore = await comfyPage.nodeOps.getNodeCount()
    const subgraphBefore = await comfyPage.subgraph.getNodeCount()

    await comfyPage.searchBoxV2.addNode(ADDED_TITLE)
    await comfyPage.nextFrame()

    await expect
      .poll(() => comfyPage.subgraph.getNodeCount())
      .toBe(subgraphBefore + 1)
    expect(await comfyPage.nodeOps.getNodeCount()).toBe(rootBefore)
    await expect.poll(nodeCreatedTitles).toEqual([ADDED_TITLE])
  })
})
