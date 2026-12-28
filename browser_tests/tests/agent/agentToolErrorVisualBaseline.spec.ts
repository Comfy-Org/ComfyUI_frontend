import assert from 'node:assert/strict'

import { expectElementScreenshot } from '@e2e/fixtures/utils/screenshotRegion'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  TOOL_CALL_EVENT,
  agentTest,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

test.describe(
  'Cloud Agent tool error visual baseline',
  { tag: ['@cloud', '@screenshot'] },
  () => {
    test.use({
      connectWebSocketToServer: false,
      viewport: { width: 1280, height: 800 },
      deviceScaleFactor: 1,
      locale: 'en-US',
    })

    test('shows the failed Add node activity row', async ({
      agentPanel,
      getAgentSocket,
      postedMessages,
    }) => {
      await agentPanel.open()
      const socket = await getAgentSocket()
      await agentPanel.sendMessage('Add a sampler node')
      await expect.poll(() => postedMessages.length).toBe(1)

      // Pin the failure glyph and tool label for Comfy-Org/ComfyUI_frontend#17530.
      assert(
        TOOL_CALL_EVENT.type === 'agent_tool_call',
        'Expected the fixture tool-call event',
      )
      pushAgentEvent(socket, {
        type: 'agent_tool_call',
        data: {
          message_id: TOOL_CALL_EVENT.data.message_id,
          thread_id: TOOL_CALL_EVENT.data.thread_id,
          tool_call_id: 'call-add-node',
          tool_name: 'add_node',
          status: 'error',
        },
      })
      pushAgentEvent(socket, MESSAGE_DONE_EVENT)

      await expect(agentPanel.sendButton).toBeVisible()
      await agentPanel.openWorkSummary()
      const failedRow = agentPanel.activityRows
      await expect(failedRow).toHaveText(['Add node'])
      await expect(failedRow).toBeVisible()
      await expect(failedRow.locator('i')).toHaveClass(/lucide--circle-x/)
      await expectElementScreenshot(failedRow, 'agent-tool-error.png')
    })
  },
)
