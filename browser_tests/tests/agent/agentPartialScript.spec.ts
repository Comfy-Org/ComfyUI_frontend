import assert from 'node:assert/strict'

import { promptHistoryTest } from '@e2e/fixtures/agentPromptHistoryFixture'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  TOOL_CALL_EVENT,
  agentTest,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import { expect, mergeTests } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

test.use({ connectWebSocketToServer: false, locale: 'en-US' })

test.describe('partial script edits (BE-28327)', { tag: '@cloud' }, () => {
  for (const { name, extra, label } of [
    {
      name: 'reports a partly applied script without counts',
      extra: {},
      label:
        'Script edits partially applied. Some edits were applied and others were not.',
    },
    {
      name: 'reports the accepted edit and refused remainder',
      extra: {
        edit_outcome: {
          state: 'partial',
          staged_count: 3,
          applied_count: 1,
          remaining_count: 2,
          failed_index: 1,
          failure_code: 'unknown_widget',
          requires_canvas_refresh: true,
        },
      },
      label: 'Script edits partially applied. Applied 1, remaining 2.',
    },
  ] as const) {
    test(name, async ({ agentPanel, getAgentSocket, postedMessages }) => {
      await agentPanel.open()
      const socket = await getAgentSocket()
      await agentPanel.sendMessage('Edit three widgets')
      await expect.poll(() => postedMessages.length).toBe(1)
      assert(
        TOOL_CALL_EVENT.type === 'agent_tool_call',
        'Expected the fixture tool-call event',
      )
      pushAgentEvent(socket, {
        type: 'agent_tool_call',
        data: {
          ...TOOL_CALL_EVENT.data,
          tool_name: 'run_script',
          status: 'error',
          error_code: 'edits_partial',
          ...extra,
        },
      })
      pushAgentEvent(socket, MESSAGE_DONE_EVENT)
      await expect(agentPanel.sendButton).toBeVisible()
      await agentPanel.openWorkSummary()
      await expect(agentPanel.activityRows).toHaveText([label])
    })
  }
})

promptHistoryTest.use({ connectWebSocketToServer: false, locale: 'en-US' })
promptHistoryTest(
  'restores partial script edits after reopening history',
  { tag: '@cloud' },
  async ({ agentPanel, promptHistory }) => {
    await agentPanel.open()
    await agentPanel.sendMessage('Edit three widgets')
    await expect.poll(() => promptHistory.requests.length).toBe(1)
    promptHistory.completeLatestTurn({
      text: 'Finished.',
      tool_calls: [
        {
          id: 'script',
          tool_call_id: 'script',
          tool_name: 'run_script',
          status: 'error',
          error_code: 'edits_partial',
        },
      ],
    })
    await agentPanel.stopButton.click()
    await agentPanel.reload()
    await agentPanel.openWorkSummary()
    await expect(agentPanel.activityRows).toHaveText([
      'Script edits partially applied. Some edits were applied and others were not.',
    ])
  },
)
