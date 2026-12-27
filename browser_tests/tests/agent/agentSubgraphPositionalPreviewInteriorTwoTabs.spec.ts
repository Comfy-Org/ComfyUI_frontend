// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930#pullrequestreview-6473235750
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25930#discussion_r5028052324
// A reopened tab pairs stamped document interiors with its live nodes on type,
// position and saved widget values. When the document keeps only positional
// `widgets_values` (no catalog entry, no named values), a display-only image
// preview mounted ahead of the saved control must not shift those positions,
// or the node is built a second time.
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
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Browser, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const [UPPER_ID, LOWER_ID] = AGENT_SUBGRAPH_SINK_IDS
const [UPPER_PREFIX, LOWER_PREFIX] = AGENT_SUBGRAPH_SAVER_PREFIXES
const SAVER_TITLE = 'Agent Latent Saver'
const PREVIEW_WIDGET = '$$canvas-image-preview'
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

/** Every saver in the open subgraph, by position. */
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
      .sort((a, b) => a.pos[1] - b.pos[1])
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

/**
 * Shows an image preview on every interior saver through the app's own
 * draw-time preview path, then moves that display-only widget ahead of the
 * saved `filename_prefix`, before the document arrives.
 */
async function mountPreviewsAhead(page: Page): Promise<void> {
  const mounted = await page.evaluate(async (name) => {
    const image = new Image()
    image.src =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
    await image.decode()
    const subgraph = [...window.app!.rootGraph.subgraphs.values()][0]
    const nodes = subgraph.nodes.filter((n) => n.type === 'AgentLatentSaver')
    for (const node of nodes) {
      node.imgs = [image]
      node.onDrawBackground?.(
        document.createElement('canvas').getContext('2d')!,
      )
      const widgets = node.widgets ?? []
      const at = widgets.findIndex((w) => w.name === name)
      if (at > 0) widgets.unshift(...widgets.splice(at, 1))
    }
    return nodes.filter(
      (n) => n.widgets?.[0]?.name === name && n.widgets[0].serialize === false,
    ).length
  }, PREVIEW_WIDGET)
  expect(mounted, 'savers showing a preview ahead of the saved control').toBe(2)
}

/** Every tab shows exactly two saver nodes with the expected state. */
async function expectEveryTab(tabs: Tab[], value: Saver[]): Promise<void> {
  await Promise.all(
    tabs.map(async ({ page, nodes }) => {
      await expect.poll(() => savers(page), { timeout: 15_000 }).toEqual(value)
      await expect(nodes.getNodeByTitle(SAVER_TITLE)).toHaveCount(2)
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

/**
 * The workflow minted without `ids` against an empty catalog, which a peer
 * then adds, so the document stamps each one as a post-mint node.
 */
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

/** A peer deleted an added saver and its undo restored it, still stamped. */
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

    test('two added savers of one type keep edits on the intended saver after an undo reorders them', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const doc = hostWithAddedSavers(UPPER_ID, LOWER_ID)
      // An undo re-appends the restored saver at the end of the live node
      // list, and autosave keeps that order. The document order differs.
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
  },
)
