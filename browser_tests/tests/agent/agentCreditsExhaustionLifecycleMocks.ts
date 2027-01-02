import type { AgentMessage } from '@comfyorg/ingest-types'
import type { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { hostTelemetryFixture } from '@e2e/fixtures/hostTelemetryFixture'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { webSocketFixture } from '@e2e/fixtures/ws'
import type { AgentFundingState } from '@e2e/tests/agent/agentPanelMocks'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'
import type { Page, WebSocketRoute } from '@playwright/test'
import { expect, mergeTests } from '@playwright/test'

import type {
  AgentTurnAccepted,
  AgentWsEvent,
} from '@/workbench/extensions/agent/schemas/agentApiSchema'

interface CompletedTurn {
  prompt: string
  accepted: AgentTurnAccepted
}

function toThreadHistory(turns: CompletedTurn[]): AgentMessage[] {
  return turns.flatMap(({ prompt, accepted }, index) => [
    {
      id: `${accepted.message_id}-user`,
      thread_id: accepted.thread_id,
      turn_id: accepted.message_id,
      seq: index * 2 + 1,
      role: 'user',
      status: 'complete',
      content: { text: prompt },
    },
    {
      id: accepted.message_id,
      thread_id: accepted.thread_id,
      turn_id: accepted.message_id,
      seq: index * 2 + 2,
      role: 'assistant',
      status: 'complete',
      content: { text: '' },
    },
  ])
}

class AgentCreditsLifecycleFixture {
  readonly completedTurns: CompletedTurn[] = []

  constructor(
    private readonly page: Page,
    private readonly agentPanel: AgentPanel,
    private readonly acceptedTurns: AgentTurnAccepted[],
    private readonly getAgentSocket: () => Promise<WebSocketRoute>,
    private readonly setFundingState: (state: AgentFundingState) => void,
  ) {}

  async completeTurn(
    prompt: string,
    {
      fundingState,
      refusalText,
    }: { fundingState: AgentFundingState; refusalText?: string },
  ): Promise<void> {
    const acceptedTurnCount = this.acceptedTurns.length
    await this.agentPanel.sendMessage(prompt)
    await expect
      .poll(() => this.acceptedTurns.length)
      .toBe(acceptedTurnCount + 1)
    const accepted = this.acceptedTurns.at(acceptedTurnCount)
    if (accepted === undefined) {
      throw new Error('Accepted turn fixture did not record the submitted turn')
    }

    await expect(this.agentPanel.stopButton).toBeVisible()
    this.setFundingState(fundingState)
    const billingRefresh = this.page.waitForResponse(
      (response) =>
        response.request().method() === 'GET' &&
        new URL(response.url()).pathname === '/api/billing/status',
    )
    const turn = {
      message_id: accepted.message_id,
      thread_id: accepted.thread_id,
    }
    const doneEvent: AgentWsEvent = {
      type: 'agent_message_done',
      data:
        refusalText === undefined
          ? {
              ...turn,
              usage: {
                input_tokens: 4493,
                output_tokens: 425,
                total_tokens: 12393,
                cache_read_input_tokens: 35596,
                cache_creation_input_tokens: 0,
              },
            }
          : {
              ...turn,
              usage: null,
              refusal: { kind: 'no_funds', can_add_credit: true },
            },
    }
    const ws = await this.getAgentSocket()
    if (refusalText !== undefined) {
      const refusalDelta: AgentWsEvent = {
        type: 'agent_message_delta',
        data: { ...turn, delta: refusalText },
      }
      ws.send(JSON.stringify(refusalDelta))
    }
    ws.send(JSON.stringify(doneEvent))
    this.completedTurns.push({ prompt, accepted })
    await billingRefresh
  }
}

const base = mergeTests(agentTest, hostTelemetryFixture, webSocketFixture)

export const test = base.extend<{
  creditsLifecycle: AgentCreditsLifecycleFixture
}>({
  creditsLifecycle: async (
    { acceptedTurns, agentBilling, agentPanel, getAgentSocket, page },
    use,
  ) => {
    const lifecycle = new AgentCreditsLifecycleFixture(
      page,
      agentPanel,
      acceptedTurns,
      getAgentSocket,
      (state) => agentBilling.setFundingState(state),
    )
    await page.route('**/api/agent/threads/*/messages', (route) =>
      route.request().method() === 'GET'
        ? route.fulfill(jsonRoute(toThreadHistory(lifecycle.completedTurns)))
        : route.fallback(),
    )
    await use(lifecycle)
  },
})
