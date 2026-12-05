import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  nodesOutsideViewport,
  overlappingNodePairs
} from '@e2e/fixtures/utils/nodeLayoutGeometry'

test.describe(
  'Subgraph unpack placement',
  { tag: ['@subgraph', '@vue-nodes'] },
  () => {
    const SUBGRAPH_NODE_TITLE = 'New Subgraph'

    test('places unpacked nodes in view and clear of the nodes beside the subgraph node', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(
        'subgraphs/subgraph-between-close-neighbours'
      )
      const { nodes } = comfyPage.vueNodes
      await expect(nodes).toHaveCount(3)

      await comfyPage.subgraph.unpackViaContextMenu(SUBGRAPH_NODE_TITLE)

      await expect(nodes).toHaveCount(4)
      await expect.poll(() => overlappingNodePairs(nodes)).toEqual([])
      await expect
        .poll(() => nodesOutsideViewport(comfyPage.page, nodes))
        .toEqual([])
    })
  }
)
