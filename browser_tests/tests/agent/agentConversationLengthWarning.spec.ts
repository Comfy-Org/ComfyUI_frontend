import { expect, mergeTests } from '@playwright/test'

import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { webSocketFixture } from '@e2e/fixtures/ws'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

const test = mergeTests(agentTest, webSocketFixture)

test.use({ connectWebSocketToServer: false })

test(
  'keeps the conversation-length warning visible and settles only on the matching completion',
  {
    tag: ['@cloud', '@agent'],
    annotation: {
      type: 'issue',
      description: 'https://github.com/Comfy-Org/cloud/issues/21313',
    },
  },
  async ({ acceptedTurns, agentPanel, getAgentSocket }) => {
    await agentPanel.open()
    await agentPanel.sendMessage('Continue describing the workflow.')
    await expect(agentPanel.stopButton).toBeVisible()
    await expect.poll(() => acceptedTurns.length).toBe(1)

    const { thread_id, message_id } = acceptedTurns[0]
    const socket = await getAgentSocket()
    const send = (event: AgentWsEvent) => socket.send(JSON.stringify(event))
    const warningStart = 'This conversation got too long for the model.'
    const warningEnd = 'Start a new chat to continue.'
    const warning = agentPanel.root.getByText(`${warningStart} ${warningEnd}`, {
      exact: true,
    })

    await test.step('the warning starts while completion is still pending', async () => {
      send({
        type: 'agent_message_delta',
        data: { thread_id, message_id, delta: warningStart },
      })
      await expect(
        agentPanel.root.getByText(warningStart, { exact: true }),
      ).toBeVisible()
      await expect(agentPanel.stopButton).toBeVisible()
    })

    await test.step('an unrelated completion leaves Stop available', async () => {
      send({
        type: 'agent_message_done',
        data: { thread_id, message_id: 'unrelated-turn', usage: null },
      })
      send({
        type: 'agent_message_delta',
        data: { thread_id, message_id, delta: ` ${warningEnd}` },
      })
      await expect(warning).toBeVisible()
      await expect(agentPanel.stopButton).toBeVisible()
      await expect(agentPanel.sendButton).toHaveCount(0)
    })

    await test.step('matching completion restores Send and preserves the warning', async () => {
      send({
        type: 'agent_message_done',
        data: { thread_id, message_id, usage: null },
      })
      await expect(agentPanel.sendButton).toBeVisible()
      await expect(agentPanel.stopButton).toHaveCount(0)
      await expect(warning).toBeVisible()
    })
  },
)
