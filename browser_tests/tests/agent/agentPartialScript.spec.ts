import { promptHistoryTest } from '@e2e/fixtures/agentPromptHistoryFixture'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  TOOL_CALL_EVENT,
  agentTest,
  pushAgentEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import type { Locator } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

const test = mergeTests(agentTest, webSocketFixture)

const UNCOUNTED_LABEL =
  'Script edits partially applied. Some edits were applied and others were not.'

async function expectLabelWithinRow(
  row: Locator,
  minLines: number,
): Promise<void> {
  const layout = await row
    .locator('span')
    .first()
    .evaluate((label) => {
      const style = getComputedStyle(label)
      const box = label.getBoundingClientRect()
      const item = label.closest('[role="listitem"]')!.getBoundingClientRect()
      return {
        clipped: label.scrollWidth > label.clientWidth,
        lines: Math.round(box.height / parseFloat(style.lineHeight)),
        insideRow: box.left >= item.left && box.right <= item.right,
      }
    })
  expect(layout.clipped).toBe(false)
  expect(layout.insideRow).toBe(true)
  expect(layout.lines).toBeGreaterThanOrEqual(minLines)
}

test.use({
  connectWebSocketToServer: false,
  locale: 'en-US',
  viewport: { width: 1280, height: 800 },
})

test.describe('partial script edits (BE-28327)', { tag: '@cloud' }, () => {
  for (const { name, extra, label, minLines } of [
    {
      name: 'reports a partly applied script without counts',
      extra: {},
      label: UNCOUNTED_LABEL,
      minLines: 2,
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
      minLines: 1,
    },
  ] as const) {
    test(name, async ({ agentPanel, getAgentSocket, postedMessages }) => {
      const socket = await test.step('request script edits', async () => {
        await agentPanel.open()
        const socket = await getAgentSocket()
        await agentPanel.sendMessage('Edit three widgets')
        await expect.poll(() => postedMessages.length).toBe(1)
        return socket
      })

      await test.step('receive a partly applied result', async () => {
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
      })

      await test.step('inspect the script outcome', async () => {
        await agentPanel.openWorkSummary()
        await expect(agentPanel.activityRows).toHaveText([label])
        await expectLabelWithinRow(agentPanel.activityRows.first(), minLines)
      })
    })
  }
})

promptHistoryTest.use({ connectWebSocketToServer: false, locale: 'en-US' })
promptHistoryTest(
  'restores partial script edits after reopening history',
  { tag: '@cloud' },
  async ({ agentPanel, promptHistory }) => {
    await promptHistoryTest.step('request script edits', async () => {
      await agentPanel.open()
      await agentPanel.sendMessage('Edit three widgets')
      await expect.poll(() => promptHistory.requests.length).toBe(1)
    })
    await promptHistoryTest.step('complete the turn in history', async () => {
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
    })
    await promptHistoryTest.step('reload the page', async () => {
      await agentPanel.reload()
    })
    await promptHistoryTest.step('inspect the restored outcome', async () => {
      await agentPanel.openWorkSummary()
      await expect(agentPanel.activityRows).toHaveText([UNCOUNTED_LABEL])
    })
  },
)
