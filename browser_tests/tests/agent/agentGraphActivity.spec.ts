import { expect } from '@playwright/test'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'

const SEQUENTIAL_CASE = 'agent-rec-three-sequential-adds'

test.describe(
  'Agent graph activity',
  { tag: ['@cloud', '@canvas', '@vue-nodes'] },
  () => {
    test.describe.configure({ timeout: 90_000 })
    test.use({ conversationCase: SEQUENTIAL_CASE })

    test(`recorded ${SEQUENTIAL_CASE} reports every added node and frames them only on request`, async ({
      agentConversation,
      page,
    }) => {
      const added = agentConversation.addedNodeIds()
      expect(added).toHaveLength(3)

      await test.step('replay reports arrivals without moving the camera', async () => {
        const before = await page.evaluate(() => {
          const { ds } = window.app!.canvas
          return { scale: ds.scale, offset: [...ds.offset] }
        })

        await agentConversation.runTurns()

        expect(
          await page.evaluate(() => {
            const { ds } = window.app!.canvas
            return { scale: ds.scale, offset: [...ds.offset] }
          }),
        ).toEqual(before)
        expect(
          await agentConversation.nodesOutsideVisibleCanvas(added),
          'the recorded adds land beyond the visible canvas',
        ).not.toEqual([])

        const minimap = page.getByTestId('minimap-container')
        await expect(minimap).toBeVisible()
        await expect(
          minimap,
          "the minimap's renderer-owned summary is the passive locator while the camera stays with the user",
        ).toHaveAttribute('aria-label', 'Minimap. Highlighted nodes: 3')

        const report = page.getByTestId('agent-graph-added-toast')
        await expect(report).toBeVisible()
        await expect(report).toContainText(
          'The agent added 3 nodes to the graph',
        )
      })

      await test.step('View nodes frames every added node', async () => {
        const report = page.getByTestId('agent-graph-added-toast')
        await report.getByRole('button', { name: /View nodes/i }).click()
        await expect
          .poll(() => agentConversation.nodesOutsideVisibleCanvas(added))
          .toEqual([])
      })
    })

    test(`recorded ${SEQUENTIAL_CASE} reports the same nodes again after the panel closes and reopens`, async ({
      agentConversation,
      page,
    }) => {
      const added = agentConversation.addedNodeIds()
      await agentConversation.runTurns()

      const minimap = page.getByTestId('minimap-container')
      const panel = new AgentPanel(page)
      await expect(minimap).toHaveAttribute(
        'aria-label',
        `Minimap. Highlighted nodes: ${added.length}`,
      )

      await panel.close()
      await expect(minimap).toHaveAttribute(
        'aria-label',
        'Minimap. Highlighted nodes: 0',
      )

      await panel.open()
      await expect(minimap).toHaveAttribute(
        'aria-label',
        `Minimap. Highlighted nodes: ${added.length}`,
      )
    })

    test(`recorded ${SEQUENTIAL_CASE} removes deleted nodes from the minimap activity`, async ({
      agentConversation,
      page,
    }) => {
      const added = agentConversation.addedNodeIds()
      expect(added).toHaveLength(3)
      await agentConversation.runTurns()

      const minimap = page.getByTestId('minimap-container')
      await expect(minimap).toHaveAttribute(
        'aria-label',
        `Minimap. Highlighted nodes: ${added.length}`,
      )

      await page
        .getByTestId('agent-graph-added-toast')
        .getByRole('button', { name: /View nodes/i })
        .click()
      await expect
        .poll(() => agentConversation.nodesOutsideVisibleCanvas(added))
        .toEqual([])

      const removedNodeId = added[0]
      await agentConversation.vueNodes.deleteNode(removedNodeId)

      await expect(
        agentConversation.vueNodes.getNodeLocator(removedNodeId),
      ).toHaveCount(0)
      await expect(minimap).toHaveAttribute(
        'aria-label',
        `Minimap. Highlighted nodes: ${added.length - 1}`,
      )
    })
  },
)
