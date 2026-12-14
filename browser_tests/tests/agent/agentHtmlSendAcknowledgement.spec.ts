import type { AgentMessage, WorkflowResponse } from '@comfyorg/ingest-types'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'

import {
  BLANK_WORKFLOW,
  agentTest as test
} from '@e2e/fixtures/agentPanelFixture'
import { addLoadImageNode } from '@e2e/fixtures/data/agent/agentRemoteApply'
import {
  agentThreadPage,
  agentThreadSummary
} from '@e2e/fixtures/data/agent/agentThreadList'
import { AgentRemoteApplyHarness } from '@e2e/fixtures/helpers/AgentRemoteApplyHarness'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

const CHAT_TITLE = 'Reference image workflow'
const EARLIER_PROMPT = 'Prepare the canvas'
const EARLIER_REPLY = 'The canvas is ready.'
const PROMPT = 'Add a Load Image node'
const REPLY = 'I added a Load Image node.'
const FIRST_NODE_ID = 7_020_001
const DRAFT_NAME = 'Reference image canvas'
const SAVED_AT = '2026-12-09T10:00:00Z'

test.describe(
  'Cloud Agent send with an unreadable HTML acknowledgement',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    for (const chat of ['new', 'existing'] as const) {
      test(
        `recovers one turn and one canvas edit from the ${chat} chat`,
        {
          annotation: {
            type: 'issue',
            description: 'https://linear.app/comfyorg/issue/PM-1951'
          }
        },
        async ({ page }) => {
          const agent = new AgentRemoteApplyHarness(page)
          const panel = agent.agentPanel
          const { turn } = agent
          const transcripts = new Map<string, AgentMessage[]>()
          let edits = 0

          await agent.setUp()
          const workflow: WorkflowResponse = {
            id: turn.workflow_id,
            name: DRAFT_NAME,
            created_at: SAVED_AT,
            updated_at: SAVED_AT,
            created_by: 'test-user-e2e',
            latest_version: 1
          }
          await page.route(`**/api/workflows/${workflow.id}`, (route) =>
            route.fulfill(jsonRoute(workflow))
          )
          await page.route(
            `**/api/workflows/${workflow.id}/sidebar-file`,
            (route) =>
              route.fulfill({
                ...jsonRoute({
                  code: 'WORKFLOW_OUT_OF_SYNC',
                  message: 'Workflow out of sync',
                  details: { reason: 'file_missing' }
                }),
                status: 409
              })
          )
          await page.route('**/api/agent/draft?*', (route) =>
            route.request().method() === 'GET' &&
            new URL(route.request().url()).searchParams.get('workflow_id') ===
              workflow.id
              ? route.fulfill(
                  jsonRoute({ version: 1, content: BLANK_WORKFLOW })
                )
              : route.fallback()
          )
          await page.route('**/api/agent/threads?*', (route) =>
            route.fulfill(
              jsonRoute(
                agentThreadPage(
                  [...transcripts].map(([id, messages]) =>
                    agentThreadSummary(id, CHAT_TITLE, {
                      workflow_id: turn.workflow_id,
                      message_count: messages.length
                    })
                  )
                )
              )
            )
          )
          await page.route('**/api/agent/threads/*/messages', async (route) => {
            const request = route.request()
            const requestedThread = new URL(request.url()).pathname.match(
              /\/threads\/([^/]+)\/messages$/
            )?.[1]
            if (requestedThread === undefined) return route.fallback()
            if (request.method() === 'GET') {
              return route.fulfill(
                jsonRoute(transcripts.get(requestedThread) ?? [])
              )
            }

            const { content } = zAgentPostMessageRequest.parse(
              request.postDataJSON()
            )
            const preparing = content === EARLIER_PROMPT
            const newThreadId =
              edits === 0 ? turn.thread_id : `${turn.thread_id}-${edits + 1}`
            const threadId =
              requestedThread === 'new' ? newThreadId : requestedThread
            const transcript = transcripts.get(threadId) ?? []
            const messageId = preparing ? turn.message_id : `edit-${edits + 1}`
            const base = {
              thread_id: threadId,
              turn_id: messageId,
              status: 'complete' as const,
              workflow_id: turn.workflow_id
            }
            transcript.push(
              {
                ...base,
                id: `user-${messageId}`,
                seq: transcript.length + 1,
                role: 'user',
                content: { text: content }
              },
              {
                ...base,
                id: messageId,
                seq: transcript.length + 2,
                role: 'assistant',
                content: { text: preparing ? EARLIER_REPLY : REPLY }
              }
            )
            transcripts.set(threadId, transcript)

            if (preparing) {
              return route.fulfill(jsonRoute(turn))
            }

            const update = agent.applyOnHost([
              addLoadImageNode(FIRST_NODE_ID + edits, edits)
            ])
            edits += 1
            if (chat === 'existing') agent.broadcast(update)

            return route.fulfill({
              status: 200,
              contentType: 'text/html; charset=utf-8',
              body: '<html><title>Gateway response</title></html>'
            })
          })

          await agent.openAndTarget()
          if (chat === 'existing') {
            await agent.sendPrompt(EARLIER_PROMPT)
            await agent.hostSocket.waitForSubscribe()
            agent.finishTurn(EARLIER_REPLY)
            await expect(
              agent.panel.getByText(EARLIER_REPLY, { exact: true })
            ).toBeVisible()
          }

          await test.step('show uncertainty without offering to resend', async () => {
            await panel.sendMessage(PROMPT)
            await expect(panel.pendingSendError).toBeVisible()
            await expect(panel.retryPendingButton).toHaveCount(0)
            await expect(panel.pendingSendError).toHaveText(
              enMessages.agent.sendFailedUncertain
            )
          })

          await test.step('open the saved conversation and see the accepted edit once', async () => {
            if (chat === 'existing') await panel.newChatButton.click()
            await panel.historyButton.click()
            const savedChat = panel.historyRecentRegion.getByRole('button', {
              name: CHAT_TITLE,
              exact: true
            })
            await expect(savedChat).toHaveCount(1)
            await savedChat.click()
            await expect(
              agent.panel.getByText(REPLY, { exact: true })
            ).toHaveCount(1)
            await expect(
              agent.panel.getByTestId('user-message-bubble')
            ).toHaveText(
              chat === 'existing' ? [EARLIER_PROMPT, PROMPT] : [PROMPT]
            )
            await expect(agent.node(FIRST_NODE_ID)).toBeVisible()
            await expect
              .poll(() => agent.settledCanvasNodeIds())
              .toEqual([String(FIRST_NODE_ID)])
            await expect(panel.pendingSendError).toHaveCount(0)
          })
        }
      )
    }
  }
)
