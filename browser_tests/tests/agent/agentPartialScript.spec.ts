import type { AgentToolCallFrame } from '@comfyorg/ingest-types'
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

import enMessages from '@/locales/en/main.json' with { type: 'json' }

const test = mergeTests(agentTest, webSocketFixture)

// BE-28327: the terminal frame cloud main sends for a script whose batch the
// document took only up to a refused op (runscript.go errBlock
// "edits_partial", published by broadcast.go toolCall). Typed against the
// generated ingest contract, which carries error_code and no outcome counts.
const PARTIAL_SCRIPT_FRAME = {
  type: 'agent_tool_call',
  data: {
    tool_call_id: 'call-run-script',
    tool_name: 'run_script',
    status: 'error',
    duration_ms: 120,
    error_code: 'edits_partial',
    message_id: TOOL_CALL_EVENT.data.message_id,
    thread_id: TOOL_CALL_EVENT.data.thread_id,
  },
} satisfies AgentToolCallFrame

// A script whose edits never reached the canvas is an ordinary failure.
const NOT_APPLIED_SCRIPT_FRAME = {
  ...PARTIAL_SCRIPT_FRAME,
  data: { ...PARTIAL_SCRIPT_FRAME.data, error_code: 'edits_not_applied' },
} satisfies AgentToolCallFrame

const PARTIAL_LABEL = enMessages.agent.toolPartialScript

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
  test('reports a partly applied script from the server error code', async ({
    agentPanel,
    getAgentSocket,
    postedMessages,
  }) => {
    const socket = await test.step('request script edits', async () => {
      await agentPanel.open()
      const socket = await getAgentSocket()
      await agentPanel.sendMessage('Edit three widgets')
      await expect.poll(() => postedMessages.length).toBe(1)
      return socket
    })

    await test.step('receive the partly applied result', async () => {
      pushAgentEvent(socket, PARTIAL_SCRIPT_FRAME)
      pushAgentEvent(socket, MESSAGE_DONE_EVENT)
      await expect(agentPanel.sendButton).toBeVisible()
    })

    await test.step('inspect the script outcome', async () => {
      await agentPanel.openWorkSummary()
      await expect(agentPanel.activityRows).toHaveText([PARTIAL_LABEL])
      await expectLabelWithinRow(agentPanel.activityRows.first(), 2)
    })
  })

  test('keeps a script whose edits did not apply an ordinary failure', async ({
    agentPanel,
    getAgentSocket,
    postedMessages,
  }) => {
    const socket = await test.step('request script edits', async () => {
      await agentPanel.open()
      const socket = await getAgentSocket()
      await agentPanel.sendMessage('Edit three widgets')
      await expect.poll(() => postedMessages.length).toBe(1)
      return socket
    })

    await test.step('receive the failed result', async () => {
      pushAgentEvent(socket, NOT_APPLIED_SCRIPT_FRAME)
      pushAgentEvent(socket, MESSAGE_DONE_EVENT)
      await expect(agentPanel.sendButton).toBeVisible()
    })

    await test.step('inspect the script outcome', async () => {
      await agentPanel.openWorkSummary()
      await expect(agentPanel.activityRows).toHaveCount(1)
      await expect(agentPanel.activityRows).not.toHaveText([PARTIAL_LABEL])
    })
  })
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
      await expect(agentPanel.activityRows).toHaveText([PARTIAL_LABEL])
    })
  },
)
