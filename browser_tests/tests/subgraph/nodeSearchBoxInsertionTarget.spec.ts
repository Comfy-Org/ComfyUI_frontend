import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

const ADDED_TITLE = 'KSampler'

async function recordNodeCreated(comfyPage: ComfyPage) {
  await comfyPage.page.evaluate(() => {
    const created: string[] = []
    Object.assign(window, { __nodeCreatedTitles: created })
    window.app!.registerExtension({
      name: 'Test.SearchBoxInsertionTarget',
      nodeCreated(node) {
        created.push(node.title)
      }
    })
  })
}

async function nodeCreatedTitles(comfyPage: ComfyPage): Promise<string[]> {
  return comfyPage.page.evaluate(
    () =>
      (window as unknown as { __nodeCreatedTitles: string[] })
        .__nodeCreatedTitles
  )
}

test.describe('Node search box insertion target', { tag: '@node' }, () => {
  test('adds to the viewed subgraph, not the root graph', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
    await comfyPage.subgraph.enterSubgraphWithFallback('2')
    await recordNodeCreated(comfyPage)
    const rootBefore = await comfyPage.nodeOps.getNodeCount()
    const subgraphBefore = await comfyPage.subgraph.getNodeCount()

    await comfyPage.searchBoxV2.addNode(ADDED_TITLE)
    await comfyPage.nextFrame()

    await expect
      .poll(() => comfyPage.subgraph.getNodeCount())
      .toBe(subgraphBefore + 1)
    expect(await comfyPage.nodeOps.getNodeCount()).toBe(rootBefore)
    await expect.poll(() => nodeCreatedTitles(comfyPage)).toEqual([ADDED_TITLE])
  })
})
