import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import {
  nodesOutsideViewport,
  overlappingNodePairs,
} from '@e2e/fixtures/utils/nodeLayoutGeometry'

test.describe(
  'Subgraph unpack placement',
  { tag: ['@subgraph', '@vue-nodes'] },
  () => {
    const SUBGRAPH_NODE_TITLE = 'New Subgraph'

    for (const { name, workflow, unpackedCount } of [
      {
        name: 'the nodes beside the subgraph node',
        workflow: 'subgraphs/subgraph-between-close-neighbours',
        unpackedCount: 4,
      },
      {
        name: 'a node that only their rendered height reaches',
        workflow: 'subgraphs/subgraph-above-close-neighbour',
        unpackedCount: 5,
      },
    ]) {
      test(`places unpacked nodes in view and clear of ${name}`, async ({
        comfyPage,
      }) => {
        await comfyPage.workflow.loadWorkflow(workflow)
        const { nodes } = comfyPage.vueNodes
        await expect(nodes).toHaveCount(3)

        await comfyPage.subgraph.unpackViaContextMenu(SUBGRAPH_NODE_TITLE)

        await expect(nodes).toHaveCount(unpackedCount)
        await expect.poll(() => overlappingNodePairs(nodes)).toEqual([])
        await expect
          .poll(() => nodesOutsideViewport(comfyPage.page, nodes))
          .toEqual([])
      })
    }
  },
)
