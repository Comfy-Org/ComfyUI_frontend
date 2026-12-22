import { expect } from '@playwright/test'

import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import type { WorkspaceStore } from '@e2e/types/globals'

const STALE_ROOT_ID = '00000000-0000-4000-8000-00000000dead'

test.describe(
  'Agent edits after undo and redo over a stale history root id',
  { tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-three-sequential-adds',
      humanOpsHost: 'apply',
    })

    test('the host still accepts a human edit made after undo and redo', async ({
      agentConversation,
      comfyPage,
      page,
    }) => {
      test.setTimeout(90_000)

      await agentConversation.runTurns()
      await page.locator('#graph-canvas').focus()

      const liveRootId = await page.evaluate((stale) => {
        const { activeWorkflow } = (
          window.app!.extensionManager as WorkspaceStore
        ).workflow
        const tracker = activeWorkflow!.changeTracker
        for (const state of [...tracker.undoQueue, ...tracker.redoQueue])
          state.id = stale
        return window.app!.graph.id
      }, STALE_ROOT_ID)
      expect(liveRootId).not.toBe(STALE_ROOT_ID)

      const afterAgentEdit = await page.evaluate(
        () => window.app!.graph.nodes.length,
      )

      await comfyPage.keyboard.undo()
      await expect
        .poll(() => page.evaluate(() => window.app!.graph.nodes.length))
        .toBe(afterAgentEdit - 1)
      await comfyPage.keyboard.redo()
      await expect
        .poll(() => page.evaluate(() => window.app!.graph.nodes.length))
        .toBe(afterAgentEdit)

      expect(await page.evaluate(() => window.app!.graph.id)).toBe(liveRootId)

      const nodeId = await agentConversation.addNoteThroughSearchBox({
        x: 400,
        y: 400,
      })
      const outcomes = await agentConversation.waitForHumanOps(1)
      expect(outcomes.some((outcome) => outcome.outcome === 'applied')).toBe(
        true,
      )
      await expect.poll(() => agentConversation.hostNodeIds()).toContain(nodeId)
    })
  },
)
