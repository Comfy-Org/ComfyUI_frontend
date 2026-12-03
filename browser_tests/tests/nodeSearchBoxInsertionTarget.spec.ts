// Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/20061
// Resolving the insertion graph before LiteGraph.createNode must keep search-box
// insertion landing in the graph the user is viewing, with nodeCreated fired
// exactly once for the added node.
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

async function rootNodeCount(comfyPage: ComfyPage): Promise<number> {
  return comfyPage.page.evaluate(() => window.app!.rootGraph.nodes.length)
}

test.describe('Node search box insertion target', { tag: '@node' }, () => {
  test('adds to the root graph and announces the node once', async ({
    comfyPage
  }) => {
    await recordNodeCreated(comfyPage)
    const before = await rootNodeCount(comfyPage)

    await comfyPage.searchBoxV2.addNode(ADDED_TITLE)

    await expect.poll(() => rootNodeCount(comfyPage)).toBe(before + 1)
    await expect.poll(() => nodeCreatedTitles(comfyPage)).toEqual([ADDED_TITLE])
  })

  test('adds to the viewed subgraph, not the root graph', async ({
    comfyPage
  }) => {
    await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
    await comfyPage.subgraph.enterSubgraphWithFallback('2')
    await recordNodeCreated(comfyPage)
    const rootBefore = await rootNodeCount(comfyPage)
    const subgraphBefore = await comfyPage.subgraph.getNodeCount()

    await comfyPage.searchBoxV2.addNode(ADDED_TITLE)

    await expect
      .poll(() => comfyPage.subgraph.getNodeCount())
      .toBe(subgraphBefore + 1)
    expect(await rootNodeCount(comfyPage)).toBe(rootBefore)
    await expect.poll(() => nodeCreatedTitles(comfyPage)).toEqual([ADDED_TITLE])
  })
})
