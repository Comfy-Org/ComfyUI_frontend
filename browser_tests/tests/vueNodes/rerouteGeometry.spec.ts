import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { toRerouteId } from '@comfyorg/graph-model/rerouteId'

test.describe('Native reroute geometry', { tag: '@vue-nodes' }, () => {
  test('survives subgraph navigation', async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow(
      'reroute/single-native-reroute-default-workflow'
    )
    await comfyPage.canvasOps.expectRootReroutePositions({
      [toRerouteId(1)]: { x: 372.67, y: 415.33 }
    })

    const ksampler = await comfyPage.nodeOps.getNodeRefById('3')
    await comfyPage.command.executeCommand('Comfy.Canvas.FitView')
    await comfyPage.vueNodes.selectNode(String(ksampler.id))
    await expect
      .poll(() => comfyPage.nodeOps.getSelectedNodeIds())
      .toContain(toNodeId('3'))
    const subgraphNode = await ksampler.convertToSubgraph()

    await comfyPage.vueNodes.enterSubgraph(subgraphNode.id)
    await comfyPage.subgraph.exitViaBreadcrumb()

    await comfyPage.canvasOps.expectRootReroutePositions({
      [toRerouteId(1)]: { x: 372.67, y: 415.33 }
    })
  })
})

test.describe('Connected reroute persistence', { tag: '@canvas' }, () => {
  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/17511
  for (const vueNodes of [false, true]) {
    test(
      `connected link keeps its reroute after reload in ${vueNodes ? 'Nodes 2.0' : 'legacy'}`,
      { tag: vueNodes ? '@vue-nodes' : [] },
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow(
          'reroute/single-native-reroute-default-workflow'
        )

        const linkId = toLinkId(3)
        const rerouteId = toRerouteId(1)
        const readLinkReroute = () =>
          comfyPage.page.evaluate(
            (id) => window.app!.graph.links.get(id)?.parentId,
            linkId
          )

        await expect.poll(readLinkReroute).toBe(rerouteId)
        await comfyPage.workflow.reloadAndWaitForApp()

        await comfyPage.canvasOps.expectRootReroutePositions({
          [rerouteId]: { x: 372.67, y: 415.33 }
        })
        await expect.poll(readLinkReroute).toBe(rerouteId)
      }
    )
  }
})
