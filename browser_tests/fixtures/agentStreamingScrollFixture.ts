import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { webSocketFixture } from '@e2e/fixtures/ws'
import {
  MESSAGE_DONE_EVENT,
  TOOL_CALL_EVENT,
  agentTest,
  pushDelta,
  pushThinking,
  pushTurnEvent,
} from '@e2e/tests/agent/agentPanelMocks'
import type { WebSocketRoute } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import type { AgentTurnAccepted } from '@/workbench/extensions/agent/schemas/agentApiSchema'

export function paragraphs(count: number, prefix: string): string {
  return Array.from(
    { length: count },
    (_, index) => `${prefix} ${index + 1}: workflow detail.\n\n`,
  ).join('')
}

class AgentStreamingScrollDriver {
  constructor(
    private readonly agentPanel: AgentPanel,
    private readonly acceptedTurns: AgentTurnAccepted[],
    private readonly getAgentSocket: () => Promise<WebSocketRoute>,
  ) {}

  async sendAndAccept(prompt: string): Promise<string> {
    const nextTurnIndex = this.acceptedTurns.length
    await this.agentPanel.sendMessage(prompt)
    await expect.poll(() => this.acceptedTurns.length).toBe(nextTurnIndex + 1)
    await expect(this.agentPanel.sendingSpinner).toHaveCount(0)
    return this.acceptedTurns[nextTurnIndex].message_id
  }

  async streamReply(
    prompt: string,
    count: number,
    prefix: string,
  ): Promise<string> {
    const socket = await this.getAgentSocket()
    const messageId = await this.sendAndAccept(prompt)
    pushDelta(socket, paragraphs(count, prefix), messageId)
    return messageId
  }

  async openWorkSummaryAndSettle(): Promise<void> {
    await this.agentPanel.openWorkSummary()
    await this.agentPanel.waitForAnimationsToFinish()
  }

  async openWorkSummaryWithoutFocusAndSettle(): Promise<void> {
    await this.agentPanel.workSummary.dispatchEvent('click')
    await expect(this.agentPanel.workSummary).toHaveAttribute(
      'aria-expanded',
      'true',
    )
    await this.agentPanel.waitForAnimationsToFinish()
  }

  async closeWorkSummaryAndSettle(): Promise<void> {
    await this.agentPanel.closeWorkSummary()
    await this.agentPanel.waitForAnimationsToFinish()
  }

  async finishWorkedTurn(steps: number): Promise<void> {
    const socket = await this.getAgentSocket()
    const messageId = await this.sendAndAccept('Plan this workflow')
    pushThinking(
      socket,
      Array.from(
        { length: steps },
        (_, index) => `Step ${index + 1}: check the graph.`,
      ).join('\n\n'),
      messageId,
    )
    pushTurnEvent(socket, TOOL_CALL_EVENT, messageId)
    pushDelta(socket, 'Done.', messageId)
    pushTurnEvent(socket, MESSAGE_DONE_EVENT, messageId)

    await expect(this.agentPanel.workSummary).toHaveAttribute(
      'aria-expanded',
      'false',
    )
    await this.agentPanel.waitForAnimationsToFinish()
  }

  async finishWorkedTurnAfterLongReply(): Promise<void> {
    const socket = await this.getAgentSocket()
    const messageId = await this.streamReply(
      'Explain this workflow in detail',
      40,
      'Paragraph',
    )
    pushTurnEvent(socket, MESSAGE_DONE_EVENT, messageId)
    await expect(
      this.agentPanel.root.getByText('Paragraph 40: workflow detail.', {
        exact: true,
      }),
    ).toBeInViewport()

    await this.finishWorkedTurn(3)
  }
}

export const agentStreamingScrollTest = mergeTests(
  agentTest,
  webSocketFixture,
).extend<{ agentStreamingScroll: AgentStreamingScrollDriver }>({
  agentStreamingScroll: async (
    { acceptedTurns, agentPanel, getAgentSocket },
    use,
  ) => {
    await use(
      new AgentStreamingScrollDriver(agentPanel, acceptedTurns, getAgentSocket),
    )
  },
})
