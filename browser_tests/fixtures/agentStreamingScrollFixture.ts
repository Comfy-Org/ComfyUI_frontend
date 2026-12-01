import type { WebSocketRoute } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  TOOL_CALL_EVENT,
  agentTest,
  pushDelta,
  pushThinking,
  pushTurnEvent
} from '@e2e/tests/agent/agentPanelMocks'

class AgentStreamingScrollDriver {
  constructor(
    private readonly agentPanel: AgentPanel,
    private readonly acceptedTurns: AgentTurnAccepted[],
    private readonly getAgentSocket: () => Promise<WebSocketRoute>
  ) {}

  paragraphs(count: number, prefix: string): string {
    return Array.from(
      { length: count },
      (_, index) => `${prefix} ${index + 1}: workflow detail.\n\n`
    ).join('')
  }

  async sendAndAccept(prompt: string): Promise<string> {
    const nextTurnIndex = this.acceptedTurns.length
    await this.agentPanel.sendMessage(prompt)
    await expect.poll(() => this.acceptedTurns.length).toBe(nextTurnIndex + 1)
    await expect(this.agentPanel.sendingSpinner).toHaveCount(0)
    const accepted = this.acceptedTurns.at(nextTurnIndex)
    if (!accepted) {
      throw new Error('Accepted turn fixture did not record the submitted turn')
    }
    return accepted.message_id
  }

  async finishWorkedTurn({
    prompt = 'Plan this workflow',
    steps,
    reply = 'Done.'
  }: {
    prompt?: string
    steps: number
    reply?: string
  }): Promise<string> {
    const socket = await this.getAgentSocket()
    const messageId = await this.sendAndAccept(prompt)
    pushThinking(
      socket,
      Array.from(
        { length: steps },
        (_, index) => `Step ${index + 1}: check the graph.`
      ).join('\n\n'),
      messageId
    )
    pushTurnEvent(socket, TOOL_CALL_EVENT, messageId)
    pushDelta(socket, reply, messageId)
    pushTurnEvent(socket, MESSAGE_DONE_EVENT, messageId)

    await expect(this.agentPanel.workSummary).toHaveAttribute(
      'aria-expanded',
      'false'
    )
    await this.agentPanel.waitForAnimationsToFinish()
    return messageId
  }

  async finishWorkedTurnAfterLongReply(): Promise<void> {
    const socket = await this.getAgentSocket()
    const introTurn = await this.sendAndAccept(
      'Explain this workflow in detail'
    )
    pushDelta(socket, this.paragraphs(40, 'Paragraph'), introTurn)
    pushTurnEvent(socket, MESSAGE_DONE_EVENT, introTurn)
    await expect(
      this.agentPanel.root.getByText('Paragraph 40: workflow detail.', {
        exact: true
      })
    ).toBeInViewport()

    await this.finishWorkedTurn({ steps: 3 })
  }
}

export const agentStreamingScrollTest = mergeTests(
  agentTest,
  webSocketFixture
).extend<{ scrollChat: AgentStreamingScrollDriver }>({
  scrollChat: async ({ acceptedTurns, agentPanel, getAgentSocket }, use) => {
    await use(
      new AgentStreamingScrollDriver(agentPanel, acceptedTurns, getAgentSocket)
    )
  }
})
