import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { locatorsOverlap } from '@e2e/fixtures/utils/locatorBox'
import { expect } from '@playwright/test'

// Recorded full-stack source: the agent adds three nodes at x=1845, 2165 and
// 2485, beyond the visible canvas. See the fixture provenance for cloud SHA,
// thread, message and raw-capture digest.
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

        // Agent writes never move the user's camera implicitly.
        expect(
          await page.evaluate(() => {
            const { ds } = window.app!.canvas
            return { scale: ds.scale, offset: [...ds.offset] }
          }),
        ).toEqual(before)
        expect(
          await agentConversation.nodesOutsideVisibleCanvas(added),
        ).not.toEqual([])

        // The minimap is the passive locator while the camera remains under the
        // user's control. Its accessible summary is renderer-owned and reports
        // the same scoped decorations painted on the canvas.
        const minimap = page.getByTestId('minimap-container')
        await expect(minimap).toBeVisible()
        await expect(minimap).toHaveAttribute(
          'aria-label',
          'Minimap. Highlighted nodes: 3',
        )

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

      // The panel claims the minimap's agent decoration layer while it is
      // mounted and gives it back when it unmounts. Nothing inside the panel
      // shows whether that handover worked, so the accessible summary of the
      // minimap is the only user-visible evidence: a layer the panel failed to
      // release is still claimed on the next open, and the reopened panel then
      // paints nothing for the rest of the session.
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

    test(`recorded ${SEQUENTIAL_CASE} keeps the report clear of the minimap and a bottom toast`, async ({
      agentConversation,
      page,
    }) => {
      await page.setViewportSize({ width: 1150, height: 800 })
      await agentConversation.runTurns()

      const report = page.getByTestId('agent-graph-added-toast')
      const minimap = page.getByTestId('minimap-container')
      await expect(report).toBeVisible()
      await expect(minimap).toBeVisible()
      await expect
        .poll(() => locatorsOverlap(report, minimap), {
          message: 'the report must not cover the minimap',
        })
        .toBe(false)

      await page.locator('[data-toast-stack]').evaluate((stack) => {
        const toast = document.createElement('div')
        toast.dataset.testid = 'staged-bottom-toast'
        toast.style.width = '420px'
        toast.style.height = '56px'
        stack.appendChild(toast)
      })
      const toast = page.getByTestId('staged-bottom-toast')
      await expect(toast).toBeVisible()
      await expect
        .poll(() => locatorsOverlap(report, toast), {
          message: 'the report must sit above a bottom toast',
        })
        .toBe(false)

      await page.setViewportSize({ width: 1150, height: 600 })
      async function expectReportInViewport(height: string) {
        await toast.evaluate(
          (element, value) => (element.style.height = value),
          height,
        )
        await expect(toast).toHaveCSS('height', height)
        await expect(report).toBeInViewport({ ratio: 1 })
        await expect(
          report.getByText('The agent added 3 nodes to the graph'),
        ).toBeInViewport({ ratio: 1 })
      }

      await expectReportInViewport('400px')
      await expectReportInViewport('520px')

      await toast.evaluate((element) => (element.style.height = '56px'))
      await expect.poll(() => locatorsOverlap(report, toast)).toBe(false)
      await expect(report).toBeInViewport({ ratio: 1 })
    })
  },
)
