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
  AGENT_EMPTY_WIDGET_CATALOG,
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_SAVER_PREFIXES,
  AGENT_SUBGRAPH_SINK_IDS,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
  agentSubgraphPositionalSaversWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import {
  mountPreviewsAhead,
  PREVIEW_WIDGET,
  previewContent,
  removeSavedInterior,
} from '@e2e/fixtures/utils/agentSaverPreviews'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Browser, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const [UPPER_ID, LOWER_ID] = AGENT_SUBGRAPH_SINK_IDS
const [UPPER_PREFIX, LOWER_PREFIX] = AGENT_SUBGRAPH_SAVER_PREFIXES
const SAVER_TITLE = 'Agent Latent Saver'
const seed = agentSubgraphPositionalSaversWorkflow()
const definition = seed.definitions.subgraphs[0]
const record = (id: number) => {
  const node = definition.nodes.find((n) => n.id === id)
  if (!node) throw new Error(`Missing interior ${id}`)
  return node
}
const round = (pos: readonly number[]) => [
  Math.round(pos[0]),
  Math.round(pos[1]),
]

interface Saver {
  pos: [number, number]
  fedBySampler: boolean
  prefix: unknown
  previewFirst: boolean
}

function savers(page: Page): Promise<Saver[]> {
  return page.evaluate((preview) => {
    const graph = window.app!.canvas.graph!
    const sampler = graph.nodes.find((n) => n.type === 'KSampler')
    return graph.nodes
      .filter((n) => n.type === 'AgentLatentSaver')
      .map((n) => {
        const link = n.inputs[0]?.link
        const origin = link == null ? undefined : graph.links.get(link)
        return {
          pos: [Math.round(n.pos[0]), Math.round(n.pos[1])] as [number, number],
          fedBySampler: origin != null && origin.origin_id === sampler?.id,
          prefix: n.widgets?.find((w) => w.name === 'filename_prefix')?.value,
          previewFirst: n.widgets?.[0]?.name === preview,
        }
      })
      .sort(
        (a, b) =>
          a.pos[1] - b.pos[1] ||
          String(a.prefix).localeCompare(String(b.prefix)),
      )
  }, PREVIEW_WIDGET)
}

function expected(fed: { upper?: boolean; lower?: boolean }): Saver[] {
  return [
    {
      pos: round(record(UPPER_ID).pos) as [number, number],
      fedBySampler: fed.upper ?? false,
      prefix: UPPER_PREFIX,
      previewFirst: true,
    },
    {
      pos: round(record(LOWER_ID).pos) as [number, number],
      fedBySampler: fed.lower ?? false,
      prefix: LOWER_PREFIX,
      previewFirst: true,
    },
  ]
}

interface Tab {
  page: Page
  nodes: VueNodeHelpers
}

async function expectEveryTab(tabs: Tab[], value: Saver[]): Promise<void> {
  await Promise.all(
    tabs.map(async ({ page, nodes }) => {
      await expect.poll(() => savers(page), { timeout: 15_000 }).toEqual(value)
      await expect(nodes.getNodeByTitle(SAVER_TITLE)).toHaveCount(value.length)
    }),
  )
}

async function openTwoTabs(
  browser: Browser,
  agentFlagEnabled: boolean,
  host: HostDoc,
  saved: typeof seed,
) {
  const contexts = [await browser.newContext(), await browser.newContext()]
  const sockets: AgentFollowerHostSocket[] = []
  const broadcast = (frame: AgentWsEvent | HostFrame) => {
    for (const socket of sockets) socket.send(frame)
  }
  const tabs: Tab[] = []
  for (const [index, context] of contexts.entries()) {
    const page = await context.newPage()
    const socket = new AgentFollowerHostSocket(
      page,
      AGENT_SUBGRAPH_WORKFLOW_ID,
      host,
      'hold',
      broadcast,
    )
    sockets.push(socket)
    await socket.install()
    await page.setViewportSize({ width: 1920, height: 1280 })
    await bootAgentApp(page, agentFlagEnabled, {
      onboardingCompleted: true,
      settings: { 'Comfy.VueNodes.Enabled': true },
      objectInfo: agentSubgraphNodeDefs,
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          message_id: `25930562-0000-4000-8000-00000000000${index}`,
          thread_id: `25930562-0000-4000-8000-00000000001${index}`,
          workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
        })
        await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
      },
    })
    await loadSeedIntoActiveTab(page, saved)
    await mountPreviewsAhead(page)
    const agentPanel = new AgentPanel(page)
    await agentPanel.open()
    await agentPanel.sendMessage('Edit inside the subgraph')
    await socket.waitForSubscribe()
    const nodes = new VueNodeHelpers(page)
    await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
    await nodes.enterSubgraph(HOST_ID)
    tabs.push({ page, nodes })
  }
  return {
    tabs,
    broadcast,
    close: async () => {
      for (const context of contexts) await context.close()
    },
  }
}

function addSaver(id: number) {
  const node = structuredClone(record(id))
  return {
    op: 'add_node' as const,
    path: [HOST_ID],
    node_id: id,
    class_type: 'AgentLatentSaver',
    pos: [node.pos[0], node.pos[1]],
    node,
  }
}

function hostWithAddedSavers(...ids: number[]): HostDoc {
  const minted = structuredClone(seed)
  const definition = minted.definitions.subgraphs[0]
  definition.nodes = definition.nodes.filter((n) => !ids.includes(n.id))
  const host = agentSubgraphHostDocFor(minted, {
    widgetCatalog: AGENT_EMPTY_WIDGET_CATALOG,
  })
  for (const id of ids) host.apply([addSaver(id)])
  return host
}

function hostWithRestoredSaver(id: number): HostDoc {
  const host = hostWithAddedSavers(id)
  host.apply([
    { op: 'delete_node', path: [HOST_ID], node_id: id, removed_links: [] },
  ])
  host.apply([addSaver(id)])
  return host
}

function feedSaver(host: HostDoc, saverId: number, linkId: number): HostFrame {
  return host.apply([
    {
      op: 'connect',
      path: [HOST_ID],
      link_id: linkId,
      from_node: 11,
      from_slot: 0,
      to_node: saverId,
      to_slot: 0,
      link_type: 'LATENT',
    },
  ])
}

test.describe(
  'Agent positional saved values with a preview ahead across reopened tabs',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930
    test('a replacement using a freed root id gets its own saver without the stale preview', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const minted = structuredClone(seed)
      const root = minted.nodes.find((n) => n.id === LOWER_ID)!
      minted.nodes.push({ ...root, id: 50 })
      minted.last_node_id = 50
      const doc = agentSubgraphHostDocFor(minted, {
        widgetCatalog: AGENT_EMPTY_WIDGET_CATALOG,
      })
      doc.apply([
        {
          op: 'delete_node',
          path: [HOST_ID],
          node_id: LOWER_ID,
          removed_links: [],
        },
      ])
      const replacement = addSaver(LOWER_ID)
      Object.assign(replacement, { node_id: 50 })
      Object.assign(replacement.node, { id: 50 })
      doc.apply([
        { op: 'delete_node', node_id: 50, removed_links: [] },
        replacement,
      ])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, seed)
      try {
        const [upper, stale] = expected({})
        await expectEveryTab(fresh.tabs, [
          upper,
          stale,
          { ...stale, previewFirst: false },
        ])
        fresh.broadcast(feedSaver(doc, 50, 42))
        await expectEveryTab(fresh.tabs, [
          upper,
          stale,
          { ...stale, previewFirst: false, fedBySampler: true },
        ])
      } finally {
        await fresh.close()
      }
    })

    for (const { label, host } of [
      { label: 'added by a peer', host: () => hostWithAddedSavers(LOWER_ID) },
      {
        label: 'restored by an undo',
        host: () => hostWithRestoredSaver(LOWER_ID),
      },
    ])
      test(`a saver ${label} keeps one copy, its wiring and its saved value`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(90000)
        const doc = host()
        const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, seed)
        try {
          await expectEveryTab(fresh.tabs, expected({}))
          fresh.broadcast(feedSaver(doc, LOWER_ID, 40))
          await expectEveryTab(fresh.tabs, expected({ lower: true }))
        } finally {
          await fresh.close()
        }
      })

    test('a saver added with a saved list longer than its widgets keeps one copy across reopens', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150000)
      const minted = structuredClone(seed)
      const mintedDefinition = minted.definitions.subgraphs[0]
      mintedDefinition.nodes = mintedDefinition.nodes.filter(
        (n) => n.id !== LOWER_ID,
      )
      const doc = agentSubgraphHostDocFor(minted, {
        widgetCatalog: AGENT_EMPTY_WIDGET_CATALOG,
      })
      const added = addSaver(LOWER_ID)
      added.node.widgets_values = [LOWER_PREFIX, 'old']
      doc.apply([added])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, seed)
      let autosaved: typeof seed
      try {
        await expectEveryTab(fresh.tabs, expected({}))
        fresh.broadcast(feedSaver(doc, LOWER_ID, 40))
        await expectEveryTab(fresh.tabs, expected({ lower: true }))
        autosaved = (await fresh.tabs[0].page.evaluate(() =>
          window.app!.rootGraph.serialize(),
        )) as unknown as typeof seed
      } finally {
        await fresh.close()
      }
      const reloaded = await openTwoTabs(
        browser,
        agentFlagEnabled,
        doc,
        autosaved,
      )
      try {
        await expectEveryTab(reloaded.tabs, expected({ lower: true }))
      } finally {
        await reloaded.close()
      }
    })

    test('two added savers of one type keep edits on the intended saver after an undo reorders them', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const doc = hostWithAddedSavers(UPPER_ID, LOWER_ID)
      const saved = structuredClone(seed)
      const nodes = saved.definitions.subgraphs[0].nodes
      nodes.push(...nodes.splice(2, 1))
      expect(nodes.map((n) => n.id)).toEqual([10, 11, LOWER_ID, UPPER_ID])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
      try {
        await expectEveryTab(fresh.tabs, expected({}))
        fresh.broadcast(feedSaver(doc, UPPER_ID, 41))
        await expectEveryTab(fresh.tabs, expected({ upper: true }))
      } finally {
        await fresh.close()
      }
    })

    for (const { label, id } of [
      { label: 'reusing the deleted saver id', id: LOWER_ID },
      { label: 'under a new id', id: 50 },
    ])
      test(`a same-type replacement ${label} keeps its own saved value and no preview after its colliding root node and an unrelated prompt are deleted`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(150000)
        const RENUMBERED_ID = 15
        const PROMPT_ID = 10
        const REPLACEMENT_PREFIX = 'replacement prefix'
        const saved = structuredClone(seed)
        saved.nodes = saved.nodes.filter((n) => n.id !== LOWER_ID)
        const definition = saved.definitions.subgraphs[0]
        const promptLinks = removeSavedInterior(definition, PROMPT_ID)
        definition.nodes.find((n) => n.id === LOWER_ID)!.id = RENUMBERED_ID
        saved.last_node_id = RENUMBERED_ID
        definition.state.lastNodeId = RENUMBERED_ID
        const doc = hostWithAddedSavers(LOWER_ID)
        doc.apply([
          {
            op: 'delete_node',
            path: [HOST_ID],
            node_id: LOWER_ID,
            removed_links: [],
          },
        ])
        doc.apply([
          {
            op: 'delete_node',
            path: [HOST_ID],
            node_id: PROMPT_ID,
            removed_links: promptLinks,
          },
        ])
        doc.apply([{ op: 'delete_node', node_id: LOWER_ID, removed_links: [] }])
        const replacement = addSaver(LOWER_ID)
        Object.assign(replacement, { node_id: id })
        Object.assign(replacement.node, {
          id,
          widgets_values: [REPLACEMENT_PREFIX],
        })
        doc.apply([replacement])
        const layout = (fed: boolean): Saver[] => {
          const [upper, stale] = expected({})
          return [
            upper,
            stale,
            {
              ...stale,
              prefix: REPLACEMENT_PREFIX,
              previewFirst: false,
              fedBySampler: fed,
            },
          ]
        }
        const savedPrefixes = (page: Page) =>
          page.evaluate(() =>
            window
              .app!.rootGraph.serialize()
              .definitions!.subgraphs!.flatMap((d) => d.nodes ?? [])
              .filter((n) => n.type === 'AgentLatentSaver')
              .map((n) => n.widgets_values)
              .sort((a, b) => String(a).localeCompare(String(b))),
          )
        const expectSaved = (tabs: Tab[]) =>
          Promise.all(
            tabs.map(({ page }) =>
              expect
                .poll(() => savedPrefixes(page), { timeout: 15_000 })
                .toEqual([
                  [LOWER_PREFIX],
                  [REPLACEMENT_PREFIX],
                  [UPPER_PREFIX],
                ]),
            ),
          )
        const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
        let autosaved: typeof seed
        try {
          await expectEveryTab(fresh.tabs, layout(false))
          await expectSaved(fresh.tabs)
          fresh.broadcast(feedSaver(doc, id, 41))
          await expectEveryTab(fresh.tabs, layout(true))
          await expectSaved(fresh.tabs)
          autosaved = (await fresh.tabs[0].page.evaluate(() =>
            window.app!.rootGraph.serialize(),
          )) as unknown as typeof seed
        } finally {
          await fresh.close()
        }
        const reloaded = await openTwoTabs(
          browser,
          agentFlagEnabled,
          doc,
          autosaved,
        )
        try {
          await expectEveryTab(reloaded.tabs, layout(true))
          await expectSaved(reloaded.tabs)
        } finally {
          await reloaded.close()
        }
      })
    for (const { arm, prefix, layout, previews } of [
      {
        arm: 'an undo restoring the seed saver',
        prefix: LOWER_PREFIX,
        layout: (fed: boolean): Saver[] => expected({ lower: fed }),
        previews: [
          { prefix: UPPER_PREFIX, previewOf: UPPER_PREFIX },
          { prefix: LOWER_PREFIX, previewOf: LOWER_PREFIX },
        ],
      },
      {
        arm: 'an independent replacement at the seed saver position',
        prefix: 'replacement prefix',
        layout: (fed: boolean): Saver[] => {
          const [upper, stale] = expected({})
          return [
            upper,
            stale,
            {
              ...stale,
              prefix: 'replacement prefix',
              previewFirst: false,
              fedBySampler: fed,
            },
          ]
        },
        previews: [
          { prefix: UPPER_PREFIX, previewOf: UPPER_PREFIX },
          { prefix: LOWER_PREFIX, previewOf: LOWER_PREFIX },
          { prefix: 'replacement prefix', previewOf: null },
        ],
      },
    ])
      test(`after ${arm}, the deleted seed saver's preview stays only on the saver whose output it shows`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(90000)
        const doc = agentSubgraphHostDocFor(seed, {
          widgetCatalog: AGENT_EMPTY_WIDGET_CATALOG,
        })
        doc.apply([
          {
            op: 'delete_node',
            path: [HOST_ID],
            node_id: LOWER_ID,
            removed_links: [],
          },
        ])
        const readded = addSaver(LOWER_ID)
        readded.node.widgets_values = [prefix]
        doc.apply([readded])
        const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, seed)
        try {
          await expectEveryTab(fresh.tabs, layout(false))
          await Promise.all(
            fresh.tabs.map(({ page }) =>
              expect
                .poll(() => previewContent(page), { timeout: 15_000 })
                .toEqual(previews),
            ),
          )
          fresh.broadcast(feedSaver(doc, LOWER_ID, 42))
          await expectEveryTab(fresh.tabs, layout(true))
        } finally {
          await fresh.close()
        }
      })
  },
)
