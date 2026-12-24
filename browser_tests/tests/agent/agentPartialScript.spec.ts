import assert from 'node:assert/strict'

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

// https://linear.app/comfyorg/issue/BE-28327
// A run_script commit that the document refuses partway keeps the edits before
// the refused op, so the row must say the canvas is partly edited.
test.describe('partial script edits (BE-28327)', { tag: '@cloud' }, () => {
  for (const { name, extra, label } of [
    {
      // The frame cloud main sends today: error_code only.
      name: 'reports a partly applied script without counts',
      extra: {},
      label:
        'Script edits partially applied. Some edits reached the canvas and the rest did not.',
    },
    {
      // https://github.com/Comfy-Org/cloud/pull/21802 (structured outcome)
      name: 'reports the accepted edit and refused remainder',
      extra: {
        edit_outcome: {
          state: 'partial',
          staged_count: 2,
          applied_count: 1,
          remaining_count: 1,
          failed_index: 1,
          failure_code: 'unknown_widget',
          requires_canvas_refresh: true,
        },
      },
      label: 'Script edits partially applied. Applied 1, remaining 1.',
    },
  ] as const) {
    test(name, async ({ agentPanel, getAgentSocket, postedMessages }) => {
      await agentPanel.open()
      const socket = await getAgentSocket()
      await agentPanel.sendMessage('Edit two widgets')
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
