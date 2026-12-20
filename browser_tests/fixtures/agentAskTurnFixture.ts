import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { zAgentAnswerRequest } from '@comfyorg/ingest-types/zod'
import type {
  AgentAskServerFrame,
  AgentError,
  AgentRunMode,
} from '@comfyorg/ingest-types'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

import { agentTest, bootAgentApp } from '@e2e/fixtures/agentPanelFixture'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  ASK_WORKFLOW_ID,
  answerPath,
  askTurnIds,
} from '@e2e/fixtures/data/agent/agentAskFrames'
import { emptyAgentThreadList } from '@e2e/fixtures/data/agent/agentThreadList'
import { AGENT_COMPOSER_LABEL } from '@e2e/fixtures/utils/agentComposerLabel'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import type { WorkspaceStore } from '@e2e/types/globals'

const CATALOG: WidgetCatalog = { types: {} }
const SEED: WorkflowJSON = { nodes: [], links: [] }

interface AnswerCall {
  path: string
  body: unknown
}

export interface AskTurn {
  panel: Locator
  send: (frame: AgentWsEvent | AgentAskServerFrame | HostFrame) => void
  answers: () => AnswerCall[]
  holdAnswer: (askId: string) => Promise<() => void>
  refuseAnswer: (askId: string, status: number) => Promise<void>
  questionCard: (prompt: string) => Locator
  answer: (prompt: string, option: string) => Promise<void>
}

function isAnswerTo(askId: string): (url: URL) => boolean {
  return (url) => decodeURIComponent(url.pathname) === answerPath(askId)
}

/** Node definitions a spec needs on the canvas, e.g. a priced api node. */
export interface AskTurnOptions extends Pick<
  NonNullable<Parameters<typeof bootAgentApp>[2]>,
  'features' | 'settings'
> {
  objectInfo?: Record<string, ComfyNodeDef>
}

async function startAskTurn(
  page: Page,
  prompt: string,
  storedMode: AgentRunMode['mode'],
  { objectInfo, settings, features }: AskTurnOptions = {},
): Promise<AskTurn> {
  const hostSocket = new AgentFollowerHostSocket(
    page,
    ASK_WORKFLOW_ID,
    new HostDoc(ASK_WORKFLOW_ID, SEED, CATALOG),
  )
  const send = (frame: AgentWsEvent | AgentAskServerFrame | HostFrame) =>
    hostSocket.send(frame)
  const answerCalls: AnswerCall[] = []

  const runMode: AgentRunMode = { mode: storedMode, credit_limit: null }
  await page.route('**/api/agent/run-mode', (route) =>
    route.fulfill(jsonRoute(runMode)),
  )
  await page.route('**/api/agent/threads/*/asks/*/answer', (route) => {
    const request = route.request()
    const body: unknown = request.postDataJSON()
    answerCalls.push({
      path: decodeURIComponent(new URL(request.url()).pathname),
      body,
    })
    const { selected } = zAgentAnswerRequest.parse(body)
    return route.fulfill(jsonRoute({ status: 'answered', selected }))
  })
  await page.route('**/api/agent/threads?*', (route) =>
    route.fulfill(jsonRoute(emptyAgentThreadList())),
  )
  await page.route('**/api/agent/threads/*/messages', (route) => {
    if (route.request().method() === 'POST') {
      return route.fulfill({
        status: 202,
        contentType: 'application/json',
        body: JSON.stringify({ ...askTurnIds, workflow_id: ASK_WORKFLOW_ID }),
      })
    }
    return route.fulfill(jsonRoute([]))
  })
  await hostSocket.install()

  await bootAgentApp(page, true, {
    settings: { 'Comfy.Graph.CanvasInfo': false, ...settings },
    ...(features && { features }),
    ...(objectInfo && { objectInfo }),
  })

  // The app bridge is available before startup has finished loading the graph.
  await page.waitForFunction(() => {
    const workspace = window.app?.extensionManager as WorkspaceStore | undefined
    return (
      workspace?.spinner === false && workspace.workflow.activeWorkflow != null
    )
  })
  await nextFrame(page)

  const panel = page.locator('#agent-panel-root')
  await expect(page.getByTestId('integrated-tab-bar-actions')).toHaveAttribute(
    'data-agent-gate-settled',
    'true',
    { timeout: 8_000 },
  )
  await new AgentPanel(page).open(30_000)

  await expect.poll(() => hostSocket.connectionCount()).toBeGreaterThan(0)

  await panel.getByRole('textbox', { name: AGENT_COMPOSER_LABEL }).fill(prompt)
  await panel.getByRole('button', { name: enMessages.agent.send }).click()
  await expect(panel.getByText(prompt).first()).toBeVisible()

  const questionCard = (prompt: string) =>
    panel
      .getByRole('group', { name: enMessages.agent.askUser.card })
      .filter({ hasText: prompt })

  return {
    panel,
    send,
    answers: () => answerCalls,
    holdAnswer: async (askId) => {
      let release = () => {}
      const held = new Promise<void>((resolve) => {
        release = resolve
      })
      await page.route(isAnswerTo(askId), async (route) => {
        await held
        await route.fallback()
      })
      return release
    },
    refuseAnswer: async (askId, status) => {
      await page.route(isAnswerTo(askId), (route) =>
        route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'refused' } satisfies AgentError),
        }),
      )
    },
    questionCard,
    answer: async (prompt, option) => {
      const card = questionCard(prompt)
      await card.getByRole('radio', { name: option }).click()
      await card.getByRole('button', { name: enMessages.g.submit }).click()
    },
  }
}

export const agentAskTest = agentTest.extend<{
  startAskTurn: (
    prompt: string,
    storedMode: AgentRunMode['mode'],
    options?: AskTurnOptions,
  ) => Promise<AskTurn>
}>({
  startAskTurn: async ({ page }, use) => {
    await use((prompt, storedMode, options) =>
      startAskTurn(page, prompt, storedMode, options),
    )
  },
})
