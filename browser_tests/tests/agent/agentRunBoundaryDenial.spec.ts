import { expect, mergeTests } from '@playwright/test'

import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  agentTest,
  pushAgentEvent
} from '@e2e/tests/agent/agentPanelMocks'

const test = mergeTests(agentTest, webSocketFixture)

test.describe(
  'Agent run approval boundary',
  { tag: ['@cloud', '@agent'] },
  () => {
    test.use({ connectWebSocketToServer: false, locale: 'en-US' })

    // Cloud #10551: the approval boundary can refuse a run before dispatch.
    for (const outcome of ['refused', 'unattempted', 'accepted'] as const) {
      test(`shows the ${outcome} run outcome`, async ({
        agentPanel,
        getAgentSocket,
        postedMessages
      }) => {
        await agentPanel.open()
        const socket = await getAgentSocket()
        await agentPanel.sendMessage('Run this workflow')
        await expect.poll(() => postedMessages.length).toBe(1)

        if (MESSAGE_DONE_EVENT.type !== 'agent_message_done') {
          throw new Error('Expected the fixture message-done event')
        }
        const run = {
          message_id: MESSAGE_DONE_EVENT.data.message_id,
          thread_id: MESSAGE_DONE_EVENT.data.thread_id,
          tool_call_id: 'call-run',
          tool_name: 'run'
        }
        if (outcome === 'refused') {
          pushAgentEvent(socket, {
            type: 'agent_tool_call',
            data: { ...run, status: 'error', error_code: 'approval_required' }
          })
        } else if (outcome === 'accepted') {
          pushAgentEvent(socket, {
            type: 'agent_tool_call',
            data: { ...run, status: 'running' }
          })
          pushAgentEvent(socket, {
            type: 'agent_tool_call',
            data: { ...run, status: 'success', duration_ms: 1200 }
          })
        }
        pushAgentEvent(socket, MESSAGE_DONE_EVENT)

        await expect(agentPanel.sendButton).toBeVisible()
        const refusal = agentPanel.root.getByText(
          'Workflow run blocked because approval could not be verified',
          { exact: true }
        )
        if (outcome === 'unattempted') {
          await expect(agentPanel.activityRows).toHaveCount(0)
          await expect(refusal).toHaveCount(0)
        } else {
          await agentPanel.openWorkSummary()
          if (outcome === 'refused') {
            await expect(refusal).toBeVisible()
          } else {
            await expect(agentPanel.activityRows).toHaveText(['Run'])
            await expect(refusal).toHaveCount(0)
          }
        }
      })
    }
  }
)
