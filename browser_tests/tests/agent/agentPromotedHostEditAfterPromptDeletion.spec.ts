// Source: https://linear.app/comfyorg/issue/FRONT-5492
import type { HostDoc, HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_SEED,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
  agentSubgraphWidgetlessSinksWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const PROMPT_ID = 10
const EDITED_SEED = 7
const seed = agentSubgraphWidgetlessSinksWorkflow()

function hostWidgets(page: Page) {
  return page.evaluate(
    (id) =>
      (
        window.app!.rootGraph.nodes.find((n) => String(n.id) === id)?.widgets ??
        []
      ).map(({ name, value }) => ({ name, value })),
    HOST_ID,
  )
}

function savedHostValues(page: Page) {
  return page.evaluate(
    (id) =>
      window.app!.rootGraph.serialize().nodes.find((n) => String(n.id) === id)
        ?.widgets_values,
    HOST_ID,
  )
}

async function openTabs(
  createContext: () => Promise<BrowserContext>,
  agentFlagEnabled: boolean,
  doc: HostDoc,
  workflow: typeof seed,
  round: number,
) {
  const sockets: AgentFollowerHostSocket[] = []
  const broadcast = (frame: AgentWsEvent | HostFrame) => {
    for (const socket of sockets) socket.send(frame)
  }
  const reports: string[] = []
  const pages: Page[] = []
  const contexts = [await createContext(), await createContext()]
  for (const [index, context] of contexts.entries()) {
    const page = await context.newPage()
    page.on('console', (m) => {
      if (/agent_(graph|crdt)_/.test(m.text()))
        reports.push(`tab${index}: ${m.text().split('\n')[0]}`)
    })
    const socket = new AgentFollowerHostSocket(
      page,
      AGENT_SUBGRAPH_WORKFLOW_ID,
      doc,
      'apply',
      broadcast,
    )
    sockets.push(socket)
    await socket.install()
    await page.setViewportSize({ width: 1920, height: 1280 })
    await bootAgentApp(page, agentFlagEnabled, {
      onboardingCompleted: true,
      objectInfo: agentSubgraphNodeDefs,
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          message_id: `16630000-0000-4000-8000-0000000000${round}${index}`,
          thread_id: `16630000-0000-4000-8000-0000000001${round}${index}`,
          workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
        })
        await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
      },
    })
    await loadSeedIntoActiveTab(page, structuredClone(workflow))
    const panel = new AgentPanel(page)
    await panel.open()
    await panel.sendMessage('Edit the host')
    await socket.waitForSubscribe()
    await expect(new VueNodeHelpers(page).getNodeLocator(HOST_ID)).toBeVisible()
    pages.push(page)
  }
  return {
    pages,
    reports,
    broadcast,
    close: async () => {
      for (const context of contexts) await context.close()
    },
  }
}

function savedWorkflow(page: Page) {
  return page.evaluate(
    () =>
      JSON.parse(JSON.stringify(window.app!.rootGraph.serialize())) as unknown,
  )
}

async function editSeedAfter(
  createContext: () => Promise<BrowserContext>,
  agentFlagEnabled: boolean,
  deletePrompt: boolean,
) {
  const doc = agentSubgraphHostDocFor(seed)
  const tabs = await openTabs(createContext, agentFlagEnabled, doc, seed, 0)
  const prompt = { name: 'text', value: AGENT_SUBGRAPH_INITIAL_TEXT }
  const promoted = (value: number) => [
    ...(deletePrompt ? [] : [prompt]),
    { name: 'seed', value },
  ]
  if (deletePrompt) {
    const removed = seed.definitions.subgraphs[0].links
      .filter((l) => l.origin_id === PROMPT_ID || l.target_id === PROMPT_ID)
      .map((l) => l.id)
    tabs.broadcast(
      doc.apply([
        {
          op: 'delete_node',
          path: [HOST_ID],
          node_id: PROMPT_ID,
          removed_links: removed,
        },
      ]),
    )
  }
  const before = promoted(AGENT_SUBGRAPH_INITIAL_SEED)
  await expect
    .poll(() => Promise.all(tabs.pages.map(hostWidgets)))
    .toEqual([before, before])
  const input = new VueNodeHelpers(tabs.pages[0])
    .getNodeLocator(HOST_ID)
    .getByRole('spinbutton', { name: 'seed', exact: true })
  await input.fill(String(EDITED_SEED))
  await input.press('Enter')
  return {
    ...tabs,
    doc,
    after: promoted(EDITED_SEED),
    docHostValues: () =>
      doc.projection().nodes.find((n) => String(n.id) === HOST_ID)
        ?.widgets_values,
  }
}

test.describe(
  'Agent promoted host edit after an interior prompt is deleted',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    for (const { arm, deletePrompt } of [
      { arm: 'both prompts survive', deletePrompt: false },
      { arm: 'the agent deleted the prompt', deletePrompt: true },
    ])
      test(`a seed edit reaches the other tab and the document when ${arm}`, async ({
        browser,
        networkPolicy,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120000)
        async function createContext() {
          const context = await browser.newContext({ serviceWorkers: 'block' })
          await context.route('**/*', async (route) => {
            const violation = networkPolicy.violation(route.request())
            if (!violation) return route.fallback()
            networkPolicy.unexpected.add(violation)
            await route.abort('blockedbyclient')
          })
          await context.route(
            'https://{api,stagingapi}.comfy.org/comfy-nodes/*/node',
            (route) => route.fulfill({ status: 404, body: '' }),
          )
          await context.route(
            'https://utt.impactcdn.com/A6951770-3747-434a-9ac7-4e582e67d91f1.js',
            (route) =>
              route.fulfill({
                contentType: 'application/javascript',
                body: '',
              }),
          )
          await context.routeWebSocket(
            (url) =>
              !networkPolicy.origins.has(url.origin.replace(/^ws/, 'http')),
            async (socket) => {
              networkPolicy.unexpected.add(new URL(socket.url()).origin)
              await socket.close()
            },
          )
          return context
        }
        const run = await editSeedAfter(
          createContext,
          agentFlagEnabled,
          deletePrompt,
        )
        const values = run.after.map(({ value }) => value)
        let saved: unknown
        try {
          await expect
            .poll(() => Promise.all(run.pages.map(hostWidgets)))
            .toEqual([run.after, run.after])
          await expect
            .poll(() => Promise.all(run.pages.map(savedHostValues)))
            .toEqual([values, values])
          expect(run.docHostValues()).toEqual([
            AGENT_SUBGRAPH_INITIAL_TEXT,
            EDITED_SEED,
          ])
          expect(run.reports).toEqual([])
          saved = await savedWorkflow(run.pages[0])
        } finally {
          await run.close()
        }

        const reopened = await openTabs(
          createContext,
          agentFlagEnabled,
          run.doc,
          saved as typeof seed,
          1,
        )
        try {
          await expect
            .poll(() => Promise.all(reopened.pages.map(hostWidgets)))
            .toEqual([run.after, run.after])
          await expect
            .poll(() => Promise.all(reopened.pages.map(savedHostValues)))
            .toEqual([values, values])
          expect(reopened.reports).toEqual([])
        } finally {
          await reopened.close()
        }
      })
  },
)
