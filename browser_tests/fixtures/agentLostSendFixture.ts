import type { Locator } from '@playwright/test'

import type { AgentMessage } from '@comfyorg/ingest-types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

import { agentAskTest } from '@e2e/fixtures/agentAskTurnFixture'
import type { AskTurn } from '@e2e/fixtures/agentAskTurnFixture'
import {
  lostSendTranscript,
  singleChoiceQuestionFrame
} from '@e2e/fixtures/data/agent/agentAskFrames'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'

type ServerState = 'unreachable' | 'waiting' | 'taken'

interface LostSend extends AskTurn {
  card: Locator
  checkAgain: Locator
  posts: () => number
  serverIs: (state: ServerState) => void
}

interface LostSendOptions {
  prompt: string
  askId: string
  question: string
  replacement: string
  reply: string
  server?: ServerState
}

export const agentLostSendTest = agentAskTest.extend<{
  loseSendOverQuestion: (options: LostSendOptions) => Promise<LostSend>
}>({
  loseSendOverQuestion: async ({ page, startAskTurn }, use) => {
    await use(async (options) => {
      const { prompt, askId, question, replacement, reply } = options
      const turn = await startAskTurn(prompt, 'auto')
      const ask = singleChoiceQuestionFrame(askId, question)
      turn.send(ask)
      const card = turn.questionCard(question)
      await card.waitFor()

      let state = options.server ?? 'unreachable'
      let posts = 0
      await page.route('**/api/agent/threads/*/messages', (route) => {
        if (route.request().method() === 'POST') {
          posts += 1
          return route.abort('failed')
        }
        if (state === 'unreachable') return route.abort('failed')
        const transcript: AgentMessage[] = lostSendTranscript(
          prompt,
          state === 'waiting' ? { ask } : { replacement, reply }
        )
        return route.fulfill(jsonRoute(transcript))
      })

      await turn.panel
        .getByRole('textbox', { name: AGENT_COMPOSER_LABEL })
        .fill(replacement)
      await turn.panel
        .getByRole('button', { name: enMessages.agent.send, exact: true })
        .click()

      return {
        ...turn,
        card,
        checkAgain: turn.panel.getByRole('button', {
          name: enMessages.agent.sendCheckAgain
        }),
        posts: () => posts,
        serverIs: (next) => {
          state = next
        }
      }
    })
  }
})
