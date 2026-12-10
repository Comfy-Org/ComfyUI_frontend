import { expect, mergeTests } from '@playwright/test'

import {
  APPROVAL_RUN_OPTION_ID,
  RUN_APPROVAL_EVENT,
  agentTurnLockTest
} from '@e2e/fixtures/agentTurnLockFixture'
import {
  capturedProperties,
  hostTelemetryFixture
} from '@e2e/fixtures/hostTelemetryFixture'

const test = mergeTests(agentTurnLockTest, hostTelemetryFixture)

const MESSAGE_SENT = 'app:agent_message_sent'
const APPROVAL_SHOWN = 'app:agent_run_approval_shown'
const APPROVAL_RESOLVED = 'app:agent_run_approval_resolved'

test.describe.configure({ timeout: 120_000 })
test.use({
  connectWebSocketToServer: false,
  turnLockFeatures: { enable_telemetry: true }
})

// FRONT-4421: one turn sent, approved and stopped through the panel reports
// each step once and reaches the server with the user's choice.
test.describe(
  'Agent turn dispatch, approval and stop',
  { tag: ['@cloud', '@agent'] },
  () => {
    test('sends once, records the Run decision once, and stops the running turn', async ({
      page,
      turnLock,
      hostTelemetryWithoutBuildStamp
    }) => {
      const telemetry = (event: string) =>
        capturedProperties(hostTelemetryWithoutBuildStamp, event)

      await test.step('send a prompt', async () => {
        await turnLock.openOnBlankWorkflow()
        await turnLock.startTurn('render the workflow and then upscale it')
        await expect
          .poll(() => telemetry(MESSAGE_SENT))
          .toMatchObject([{ input_method: 'typed', thread_id: null }])
      })

      const live = await turnLock.liveSocket()

      await test.step('approve the run', async () => {
        turnLock.push(live, RUN_APPROVAL_EVENT)
        await expect(turnLock.approvalCard).toBeVisible()
        await expect.poll(() => telemetry(APPROVAL_SHOWN)).toHaveLength(1)

        await turnLock.runApprovalButton.click()
        await expect
          .poll(() => turnLock.answeredAsks())
          .toEqual([APPROVAL_RUN_OPTION_ID])
        turnLock.resolveApproval(live)
        await expect(turnLock.approvalCard).toHaveCount(0)
        await expect
          .poll(() => telemetry(APPROVAL_RESOLVED))
          .toMatchObject([{ decision: 'run' }])
      })

      await test.step('stop the running turn', async () => {
        const cancel = page.waitForRequest(
          '**/api/agent/threads/*/messages/*/cancel'
        )
        await turnLock.stopButton.click()
        expect((await cancel).method()).toBe('POST')
      })

      expect(telemetry(MESSAGE_SENT)).toHaveLength(1)
      expect(telemetry(APPROVAL_SHOWN)).toHaveLength(1)
      expect(telemetry(APPROVAL_RESOLVED)).toHaveLength(1)
    })
  }
)
