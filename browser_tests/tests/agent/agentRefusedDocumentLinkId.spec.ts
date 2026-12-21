import { expect } from '@playwright/test'

import { refusedLinkTest as test } from '@e2e/fixtures/agentRefusedDocumentLinkIdFixture'
import {
  CATCH_UP_MARKER_NODE,
  FREE_LINK_ID,
  FREE_SINK,
  FREE_SOURCE,
  INTERIOR_SINK,
  MARKER_NODE,
  OCCUPIED_LINK_ID,
  REFUSED_SINK,
  REFUSED_SOURCE,
  SEED_NODES,
  SUBGRAPH_HOST,
  addDeliveryMarker,
  connect,
} from '@e2e/fixtures/data/agent/refusedDocumentLinkId'

test.describe(
  'Agent follower refuses a document link whose id a subgraph link holds',
  { tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'] },
  () => {
    test('keeps the colliding input disconnected through catch-up and preserves the subgraph wire', async ({
      refusedLinkFollower,
    }) => {
      const { host, hostSocket, vueNodes, docOps, expectNodesVisible } =
        refusedLinkFollower

      await test.step('the agent sends a link whose id the subgraph link holds', async () => {
        hostSocket.send(
          host.apply([connect(OCCUPIED_LINK_ID, REFUSED_SOURCE, REFUSED_SINK)]),
        )
        hostSocket.send(host.apply([addDeliveryMarker()]))
        await expect(vueNodes.getNodeLocator(String(MARKER_NODE))).toBeVisible()
      })

      await test.step('the refused input renders disconnected', async () => {
        await expect(
          vueNodes.getInputSlotRow(String(REFUSED_SINK), 0),
        ).not.toHaveClass(/lg-slot--connected/)
      })

      await test.step('catch-up delivers another colliding edit and preserves every node', async () => {
        await hostSocket.beginAgentOutage()
        host.apply([
          {
            op: 'disconnect',
            link_id: OCCUPIED_LINK_ID,
            to_node: REFUSED_SINK,
            to_slot: 0,
          },
        ])
        host.apply([
          connect(OCCUPIED_LINK_ID, REFUSED_SOURCE, REFUSED_SINK),
          addDeliveryMarker(CATCH_UP_MARKER_NODE),
        ])
        hostSocket.endAgentOutage()
        await expect(
          vueNodes.getNodeLocator(String(CATCH_UP_MARKER_NODE)),
        ).toBeVisible()
        await expectNodesVisible([...SEED_NODES, MARKER_NODE])
        await expect(
          vueNodes.getInputSlotRow(String(REFUSED_SINK), 0),
        ).not.toHaveClass(/lg-slot--connected/)
      })

      await test.step('a later free link renders connected', async () => {
        hostSocket.send(
          host.apply([connect(FREE_LINK_ID, FREE_SOURCE, FREE_SINK)]),
        )
        await expect(
          vueNodes.getInputSlotRow(String(FREE_SINK), 0),
        ).toHaveClass(/lg-slot--connected/)
        await expect(
          vueNodes.getInputSlotRow(String(REFUSED_SINK), 0),
        ).not.toHaveClass(/lg-slot--connected/)
      })

      await test.step('the follower wrote nothing back', () => {
        expect(docOps()).toEqual([])
      })

      await test.step('inside the subgraph, the input holding the id remains connected', async () => {
        await vueNodes.enterSubgraph(String(SUBGRAPH_HOST))
        await expect(
          vueNodes.getInputSlotRow(String(INTERIOR_SINK), 0),
        ).toHaveClass(/lg-slot--connected/)
      })
    })

    test("deleting the refused link's target preserves an unseen unrelated link", async ({
      refusedLinkFollower,
    }) => {
      const { host, hostSocket, vueNodes, docOps, releaseHumanUpdates } =
        refusedLinkFollower

      await test.step('the agent sends the colliding link', async () => {
        hostSocket.send(
          host.apply([connect(OCCUPIED_LINK_ID, REFUSED_SOURCE, REFUSED_SINK)]),
        )
        hostSocket.send(host.apply([addDeliveryMarker()]))
        await expect(vueNodes.getNodeLocator(String(MARKER_NODE))).toBeVisible()
      })

      const freeLinkFrame = host.apply([
        connect(FREE_LINK_ID, FREE_SOURCE, FREE_SINK),
      ])

      await test.step("the user deletes the refused link's target before receiving the free link", async () => {
        await vueNodes.deleteNode(String(REFUSED_SINK))
        await expect(vueNodes.getNodeLocator(String(REFUSED_SINK))).toHaveCount(
          0,
        )
        await expect.poll(docOps).toContain(`delete_node:${REFUSED_SINK}`)
      })

      await test.step('the unrelated link survives in the document', () => {
        expect(host.link(OCCUPIED_LINK_ID)).toBeUndefined()
        expect(host.link(FREE_LINK_ID)).toEqual([
          FREE_LINK_ID,
          FREE_SOURCE,
          0,
          FREE_SINK,
          0,
          'IMAGE',
        ])
      })

      await test.step('the unseen link renders connected only after ordered delivery', async () => {
        await expect(
          vueNodes.getInputSlotRow(String(FREE_SINK), 0),
        ).not.toHaveClass(/lg-slot--connected/)
        hostSocket.send(freeLinkFrame)
        releaseHumanUpdates()
        await expect(
          vueNodes.getInputSlotRow(String(FREE_SINK), 0),
        ).toHaveClass(/lg-slot--connected/)
      })
    })
  },
)
