import { expect } from '@playwright/test'

import {
  EARLIER_PROMPT,
  EARLIER_REPLY,
  PROMPT,
  acknowledgementIssue,
  htmlSendAcknowledgementTest as test,
} from '@e2e/fixtures/agentHtmlSendAcknowledgementFixture'

test.describe(
  'Cloud Agent send with an unreadable HTML acknowledgement',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test(
      'recovers one turn and one canvas edit from the new chat',
      acknowledgementIssue,
      async ({ acknowledgement }) => {
        await acknowledgement.sendAndExpectUncertainty()
        await acknowledgement.reopenAndExpectOneEdit([PROMPT])
        await expect(
          acknowledgement.agent.agentPanel.pendingSendError,
        ).toHaveCount(0)
      },
    )

    test.describe('existing chat', () => {
      test.use({ broadcastAcceptedEdit: true })

      test(
        'recovers one turn and one canvas edit from the existing chat',
        acknowledgementIssue,
        async ({ acknowledgement }) => {
          const { agent } = acknowledgement
          await agent.sendPrompt(EARLIER_PROMPT)
          await agent.hostSocket.waitForSubscribe()
          agent.finishTurn(EARLIER_REPLY)
          await expect(
            agent.panel.getByText(EARLIER_REPLY, { exact: true }),
          ).toBeVisible()

          await acknowledgement.sendAndExpectUncertainty()
          await agent.agentPanel.newChatButton.click()
          await acknowledgement.reopenAndExpectOneEdit([EARLIER_PROMPT, PROMPT])
          await expect(agent.agentPanel.pendingSendError).toHaveCount(0)
        },
      )
    })
  },
)
