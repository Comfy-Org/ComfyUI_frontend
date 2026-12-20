import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'

// FRONT-4417: https://linear.app/comfyorg/issue/FRONT-4417
test.describe(
  'Agent workflow tab navigation',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({ conversationCase: 'agent-rec-text-only-answer' })

    test('opens only the latest of two workflows the agent announces back-to-back', async ({
      agentConversation,
    }) => {
      const FIRST = {
        workflowId: '6b0f2a91-3c4d-4e5f-8a6b-7c8d9e0f1a2b',
        name: 'Abandoned draft',
      }
      const SECOND = {
        workflowId: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b',
        name: 'Final layout',
      }
      const topbar = agentConversation.topbar

      await test.step('a turn completes on the original workflow', async () => {
        await agentConversation.runTurns()
      })

      await test.step('the agent announces two new workflows before the first tab opens', async () => {
        agentConversation.announceEmptyWorkflows([FIRST, SECOND])
        await expect(topbar.getActiveTab()).toContainText(SECOND.name)
        await expect
          .poll(() => agentConversation.subscribeCount(SECOND.workflowId))
          .toBeGreaterThanOrEqual(1)
      })

      await test.step('the superseded workflow left no tab and no subscription behind', async () => {
        await expect(topbar.getWorkflowTab(SECOND.name)).toHaveCount(1)
        await expect(topbar.getWorkflowTab(FIRST.name)).toHaveCount(0)
        expect(agentConversation.subscribeCount(FIRST.workflowId)).toBe(0)
      })
    })
  },
)
