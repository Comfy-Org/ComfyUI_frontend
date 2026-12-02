import { expect, mergeTests } from '@playwright/test'

import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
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
    for (const outcome of [
      'refused',
      'failed',
      'unattempted',
      'accepted'
    ] as const) {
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
        }
        if (outcome === 'refused' || outcome === 'failed') {
          pushAgentEvent(socket, {
            type: 'agent_tool_call',
            data: { ...run, status: 'error' }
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/24678#discussion_r4771055802
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/24678#discussion_r4773617988
    test('keeps the replayed approval refusal after a duplicate error on a restored run', async ({
      agentPanel,
      acceptedTurns,
      getAgentSocket,
      nextAgentSocket,
      page
    }) => {
      const prompt = 'Run this workflow'
      await agentPanel.open()
      await agentPanel.sendMessage(prompt)
      await expect(agentPanel.stopButton).toBeVisible()
      await expect.poll(() => acceptedTurns.length).toBe(1)
      const { thread_id, message_id, workflow_id } = acceptedTurns[0]
      const run = { tool_call_id: 'call-run', tool_name: 'run' }

      await page.route(`**/api/agent/threads/${thread_id}/messages`, (route) =>
        route.fulfill(
          jsonRoute([
            {
              id: 'user-run',
              turn_id: message_id,
              thread_id,
              workflow_id,
              role: 'user',
              status: 'complete',
              seq: 1,
              content: { text: prompt }
            },
            {
              id: message_id,
              turn_id: message_id,
              thread_id,
              role: 'assistant',
              status: 'streaming',
              seq: 2,
              content: {
                tool_calls: [{ ...run, id: run.tool_call_id, status: 'error' }]
              }
            }
          ])
        )
      )

      await getAgentSocket()
      const restoredSocket = nextAgentSocket()
      await agentPanel.reload()
      await expect(agentPanel.activityRows).toHaveText(['Run'])

      const socket = await restoredSocket
      const result = { ...run, thread_id, message_id, status: 'error' } as const
      pushAgentEvent(socket, {
        type: 'agent_tool_call',
        data: {
          ...result,
          error_code: 'approval_required'
        }
      })

      await expect(agentPanel.activityRows).toHaveText([
        'Workflow run blocked because approval could not be verified'
      ])

      pushAgentEvent(socket, { type: 'agent_tool_call', data: result })
      if (MESSAGE_DONE_EVENT.type !== 'agent_message_done') {
        throw new Error('Expected the fixture message-done event')
      }
      pushAgentEvent(socket, {
        ...MESSAGE_DONE_EVENT,
        data: { ...MESSAGE_DONE_EVENT.data, thread_id, message_id }
      })
      await expect(agentPanel.sendButton).toBeVisible()
      if (
        (await agentPanel.workSummary.getAttribute('aria-expanded')) === 'false'
      ) {
        await agentPanel.openWorkSummary()
      }

      await expect(agentPanel.activityRows).toHaveText([
        'Workflow run blocked because approval could not be verified'
      ])
    })
  }
)
