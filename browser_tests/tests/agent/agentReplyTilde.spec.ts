import { expect, mergeTests } from '@playwright/test'

import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  agentMessageDeltaEvent,
  agentTest,
} from '@e2e/tests/agent/agentPanelMocks'

const test = mergeTests(agentTest, webSocketFixture)

test.describe('Agent reply tildes', { tag: ['@cloud', '@ui'] }, () => {
  test.use({ connectWebSocketToServer: false })

  test(
    'renders entities after a literal tilde in inline code',
    {
      annotation: {
        type: 'regression',
        description: 'https://linear.app/comfyorg/issue/PM-1968',
      },
    },
    async ({ agentPanel, getAgentSocket, postedMessages }) => {
      await agentPanel.open()
      const socket = await getAgentSocket()
      await agentPanel.sendMessage('Explain the draft settings')
      await expect.poll(() => postedMessages).toHaveLength(1)

      socket.send(
        JSON.stringify(
          agentMessageDeltaEvent(
            'Use <code>~draft &copy and notes</code> instead of ~~old~~.',
          ),
        ),
      )

      const reply = agentPanel.root.getByTestId('markdown-stream').last()
      await expect(reply.locator('code')).toHaveText('~draft © and notes')
      await expect(reply.locator('del')).toHaveText('old')

      socket.send(JSON.stringify(MESSAGE_DONE_EVENT))
      await expect(reply.locator('code')).toHaveText('~draft © and notes')
    },
  )
})
