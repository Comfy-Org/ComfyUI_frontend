import type { HostDoc, HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest,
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
const CATCH_UP_SEED = 913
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

function seedInput(page: Page) {
  return new VueNodeHelpers(page)
    .getNodeLocator(HOST_ID)
    .getByRole('spinbutton', { name: 'seed', exact: true })
}

/** Writes a seed only the host document holds, so a reopened tab gets it from catch-up alone. */
function writeSeedOnlyInDocument(doc: HostDoc) {
  doc.apply([
    {
      op: 'set_widget',
      node_id: AGENT_SUBGRAPH_HOST_ID,
      widget: 'seed',
      value: CATCH_UP_SEED,
      old: EDITED_SEED,
      promoted: {
        instance_path: [HOST_ID],
        value_index: 1,
        host_widgets_values: [AGENT_SUBGRAPH_INITIAL_TEXT, EDITED_SEED],
      },
    },
  ])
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

function savedHostValuesOf(saved: unknown) {
  return (saved as typeof seed).nodes.find((n) => String(n.id) === HOST_ID)
    ?.widgets_values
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
  const input = seedInput(tabs.pages[0])
  await input.fill(String(EDITED_SEED))
  await input.press('Enter')
  return {
    ...tabs,
    doc,
    after: promoted(EDITED_SEED),
    caughtUp: promoted(CATCH_UP_SEED),
    docHostValues: () =>
      doc.projection().nodes.find((n) => String(n.id) === HOST_ID)
        ?.widgets_values,
  }
}

export const promotedHostTest = agentTest.extend<{
  promotedHost: {
    editSeedAfter: (deletePrompt: boolean) => ReturnType<typeof editSeedAfter>
    reopen: (doc: HostDoc, saved: unknown) => ReturnType<typeof openTabs>
  }
}>({
  promotedHost: async ({ createContext, agentFlagEnabled }, use) => {
    await use({
      editSeedAfter: (deleted) =>
        editSeedAfter(createContext, agentFlagEnabled, deleted),
      reopen: (doc, saved) =>
        openTabs(createContext, agentFlagEnabled, doc, saved as typeof seed, 1),
    })
  },
})
export {
  CATCH_UP_SEED,
  EDITED_SEED,
  hostWidgets,
  savedHostValues,
  savedHostValuesOf,
  savedWorkflow,
  seedInput,
  writeSeedOnlyInDocument,
}
