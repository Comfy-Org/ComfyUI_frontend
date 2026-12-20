import { expect } from '@playwright/test'

import type { AgentMessage } from '@comfyorg/ingest-types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { promptHistoryTest as test } from '@e2e/fixtures/agentPromptHistoryFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'

const THINKING_ROUND_1 =
  'The user wants a loader node, so I will search for one.'
const THINKING_ROUND_2 = 'Found a match; adding it to the graph.'
const THINKING_FINAL = 'Both steps succeeded, so I can answer.'
const TRACE = [
  THINKING_ROUND_1,
  'Search nodes',
  THINKING_ROUND_2,
  'Add node',
  THINKING_FINAL,
]

test.describe.configure({ timeout: 120_000 })
test.use({ connectWebSocketToServer: false })

test(
  'keeps a completed turn work summary, thinking included, after reload and chat switching',
  {
    tag: ['@cloud', '@ui'],
    annotation: [
      {
        type: 'source',
        description: 'https://linear.app/comfyorg/issue/PM-717',
      },
      {
        type: 'source',
        description: 'https://linear.app/comfyorg/issue/FRONT-3803',
      },
    ],
  },
  async ({ page, promptHistory }) => {
    await new AgentPanel(page).open()
    await page
      .getByRole('button', {
        name: enMessages.sideToolbar.newBlankWorkflow,
        exact: true,
      })
      .click()
    const panel = page.locator('#agent-panel-root')
    await expect(panel).toBeVisible()

    const composer = panel.getByRole('textbox', { name: AGENT_COMPOSER_LABEL })
    await composer.pressSequentially('find a node for me')
    await panel
      .getByRole('button', { name: enMessages.agent.send, exact: true })
      .click()
    await expect.poll(() => promptHistory.requests.length).toBe(1)

    await test.step('serve history with content.tool_calls passed through verbatim, as the real backend does and the shared fixture does not', async () => {
      await page.route('**/api/agent/threads/*/messages', (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        const request = promptHistory.requests.at(0)
        if (!request) return route.fallback()
        const threadId = new URL(route.request().url()).pathname
          .split('/')
          .at(-2)!
        promptHistory.historyRequestThreadIds.push(threadId)
        const turnId = 'e2e-tool-call-turn'
        const messages: AgentMessage[] = [
          {
            id: 'e2e-tool-call-user',
            thread_id: threadId,
            turn_id: turnId,
            seq: 1,
            role: 'user',
            status: 'complete',
            workflow_id: request.workflow_id,
            content: { text: request.content },
          },
          {
            id: turnId,
            thread_id: threadId,
            turn_id: turnId,
            seq: 2,
            role: 'assistant',
            status: 'complete',
            content: {
              text: 'Found it.',
              thinking: [
                { text: THINKING_ROUND_1, tool_call_id: 'call-1' },
                { text: THINKING_ROUND_2, tool_call_id: 'call-2' },
                { text: THINKING_FINAL },
              ],
              tool_calls: [
                {
                  id: 'call-1',
                  tool_call_id: 'call-1',
                  tool_name: 'search_nodes',
                  status: 'success',
                  duration_ms: 420,
                },
                {
                  id: 'call-2',
                  tool_call_id: 'call-2',
                  tool_name: 'add_node',
                  status: 'success',
                  duration_ms: 180,
                },
              ],
            },
          },
        ]
        return route.fulfill(jsonRoute(messages))
      })
    })

    await test.step('stop the socket-less turn so the reload does not race a reply that streams forever', async () => {
      await panel
        .getByRole('button', { name: enMessages.agent.stop, exact: true })
        .click()
    })

    await page.reload()
    await expect(
      page.getByTestId('integrated-tab-bar-actions'),
    ).toHaveAttribute('data-agent-gate-settled', 'true', { timeout: 30_000 })
    const reopenedPanel = page.locator('#agent-panel-root')
    await expect(reopenedPanel).toBeVisible({ timeout: 30_000 })

    const summary = reopenedPanel.getByRole('button', {
      name: new RegExp(`^${enMessages.agent.worked}(?: for .+)?$`),
    })
    await expect(summary).toBeVisible({ timeout: 10_000 })
    await expect(
      reopenedPanel.getByText(enMessages.agent.workedNotConfirmedOnCanvas),
    ).toHaveCount(0)
    await expect(
      reopenedPanel.getByTestId('agent-canvas-unconfirmed'),
    ).toHaveCount(0)
    await expect(summary).toHaveAttribute('aria-expanded', 'false')
    await expect(reopenedPanel.getByText('Search nodes')).toBeHidden()

    await summary.click()
    await expect(reopenedPanel.getByText('Search nodes')).toBeVisible()
    await expect(reopenedPanel.getByText('Add node')).toBeVisible()
    await expect(reopenedPanel.getByRole('listitem')).toHaveText(TRACE)
    const restoredThreadId = promptHistory.historyRequestThreadIds.at(-1)
    expect(restoredThreadId).toBeTruthy()
    const historyRequestCount = promptHistory.historyRequestThreadIds.length

    await reopenedPanel
      .getByRole('button', { name: enMessages.agent.newChat })
      .click()
    await expect(summary).toHaveCount(0)
    await expect(reopenedPanel.getByTestId('user-message-bubble')).toHaveCount(
      0,
    )
    await reopenedPanel
      .getByRole('button', { name: enMessages.agent.showChatHistory })
      .click()
    await reopenedPanel
      .getByRole('region', { name: enMessages.agent.historyRecent })
      .getByRole('button', { name: 'Inline reference round trip', exact: true })
      .click()
    await expect
      .poll(() => promptHistory.historyRequestThreadIds.length)
      .toBeGreaterThan(historyRequestCount)
    await expect
      .poll(() => promptHistory.historyRequestThreadIds.at(-1))
      .toBe(restoredThreadId)
    await expect(summary).toHaveAttribute('aria-expanded', 'false')
    await expect(reopenedPanel.getByTestId('user-message-bubble')).toHaveText(
      'find a node for me',
    )
    await summary.click()
    await expect(reopenedPanel.getByText('Search nodes')).toBeVisible()
    await expect(reopenedPanel.getByText('Add node')).toBeVisible()
    await expect(reopenedPanel.getByRole('listitem')).toHaveText(TRACE)
  },
)
