// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027057994
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25928#discussion_r5027270349
// A reopened tab pairs stamped document interiors with its live nodes.
// A saved ID collision can explain a renumbered sink, but matching position
// alone must not transfer edits to a deleted sink.
// Display-only previews contribute no saved widget values.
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
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_SINK_IDS,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
  agentSubgraphWidgetlessSinksWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Browser, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const [UPPER_ID, LOWER_ID] = AGENT_SUBGRAPH_SINK_IDS
const seed = agentSubgraphWidgetlessSinksWorkflow()
const definition = seed.definitions.subgraphs[0]
const record = (id: number) => {
  const node = definition.nodes.find((n) => n.id === id)
  if (!node) throw new Error(`Missing interior ${id}`)
  return node
}
const UPPER_POS = record(UPPER_ID).pos
const LOWER_POS = record(LOWER_ID).pos

interface Interior {
  pos: [number, number]
  fedBySampler?: boolean
  text?: unknown
}

/** Every sink and prompt in the open subgraph, by type then position. */
function interiors(page: Page): Promise<Record<string, Interior[]>> {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph!
    const sampler = graph.nodes.find((n) => n.type === 'KSampler')
    const round = (pos: ArrayLike<number>): [number, number] => [
      Math.round(pos[0]),
      Math.round(pos[1]),
    ]
    const byY = (a: { pos: number[] }, b: { pos: number[] }) =>
      a.pos[1] - b.pos[1]
    return {
      sinks: graph.nodes
        .filter((n) => n.type === 'AgentLatentSink')
        .map((n) => {
          const link = n.inputs[0]?.link
          const origin = link == null ? undefined : graph.links.get(link)
          return {
            pos: round(n.pos),
            fedBySampler: origin != null && origin.origin_id === sampler?.id,
          }
        })
        .sort(byY),
      prompts: graph.nodes
        .filter((n) => n.type === 'CLIPTextEncode')
        .map((n) => ({
          pos: round(n.pos),
          text: n.widgets?.find((w) => w.name === 'text')?.value,
        }))
        .sort(byY),
    }
  })
}

const round = (pos: readonly number[]) => [
  Math.round(pos[0]),
  Math.round(pos[1]),
]

function expected(fed: { upper?: boolean; lower?: boolean }, text: string) {
  return {
    sinks: [
      { pos: round(UPPER_POS), fedBySampler: fed.upper ?? false },
      { pos: round(LOWER_POS), fedBySampler: fed.lower ?? false },
    ],
    prompts: [{ pos: round(record(10).pos), text }],
  }
}

interface Tab {
  page: Page
  nodes: VueNodeHelpers
}

const PREVIEW_WIDGET = '$$canvas-image-preview'

/**
 * Shows an image preview on every interior sink through the app's own
 * draw-time preview path, as after a run, so each sink carries the
 * display-only `$$canvas-image-preview` widget before the document arrives.
 */
async function mountSinkPreviews(page: Page): Promise<void> {
  const mounted = await page.evaluate(async (name) => {
    const image = new Image()
    image.src =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
    await image.decode()
    const subgraph = [...window.app!.rootGraph.subgraphs.values()][0]
    const sinks = subgraph.nodes.filter((n) => n.type === 'AgentLatentSink')
    for (const sink of sinks) {
      sink.imgs = [image]
      sink.onDrawBackground?.(
        document.createElement('canvas').getContext('2d')!,
      )
    }
    return sinks.filter((n) =>
      n.widgets?.some((w) => w.name === name && w.serialize === false),
    ).length
  }, PREVIEW_WIDGET)
  expect(mounted, 'sinks showing a display-only preview').toBe(2)
}

/** How many sinks in the open subgraph still show their preview. */
function previewedSinks(page: Page): Promise<number> {
  return page.evaluate(
    (name) =>
      window
        .app!.canvas.graph!.nodes.filter((n) => n.type === 'AgentLatentSink')
        .filter((n) => n.widgets?.some((w) => w.name === name)).length,
    PREVIEW_WIDGET,
  )
}

/** Every tab shows `count` sink previews, the ones mounted before the document arrived. */
function expectPreviews(tabs: Tab[], count: number): Promise<unknown> {
  return Promise.all(
    tabs.map(({ page }) =>
      expect.poll(() => previewedSinks(page), { timeout: 15_000 }).toBe(count),
    ),
  )
}

function expectEveryTab(tabs: Tab[], value: unknown): Promise<unknown> {
  return Promise.all(
    tabs.map(({ page }) =>
      expect.poll(() => interiors(page), { timeout: 15_000 }).toEqual(value),
    ),
  )
}

async function openTwoTabs(
  browser: Browser,
  agentFlagEnabled: boolean,
  host: HostDoc,
  saved: typeof seed,
  { preview = false }: { preview?: boolean } = {},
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
          message_id: `25924558-0000-4000-8000-00000000000${index}`,
          thread_id: `25924558-0000-4000-8000-00000000001${index}`,
          workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
        })
        await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
      },
    })
    await loadSeedIntoActiveTab(page, saved)
    if (preview) await mountSinkPreviews(page)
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

function addSink(id: number) {
  const node = structuredClone(record(id))
  return {
    op: 'add_node' as const,
    path: [HOST_ID],
    node_id: id,
    class_type: 'AgentLatentSink',
    pos: [node.pos[0], node.pos[1]],
    node,
  }
}

/**
 * The workflow minted without `ids`, which a peer then adds after the mint,
 * so the document stamps each one as a post-mint node.
 */
function hostWithAddedSinks(...ids: number[]): HostDoc {
  const minted = structuredClone(seed)
  const definition = minted.definitions.subgraphs[0]
  definition.nodes = definition.nodes.filter((n) => !ids.includes(n.id))
  const host = agentSubgraphHostDocFor(minted)
  for (const id of ids) host.apply([addSink(id)])
  return host
}

/** A peer deleted an added sink and its undo restored it, still stamped. */
function hostWithRestoredSink(id: number): HostDoc {
  const host = hostWithAddedSinks(id)
  host.apply([
    { op: 'delete_node', path: [HOST_ID], node_id: id, removed_links: [] },
  ])
  host.apply([addSink(id)])
  return host
}

function feedSink(host: HostDoc, sinkId: number, linkId: number): HostFrame {
  return host.apply([
    {
      op: 'connect',
      path: [HOST_ID],
      link_id: linkId,
      from_node: 11,
      from_slot: 0,
      to_node: sinkId,
      to_slot: 0,
      link_type: 'LATENT',
    },
  ])
}

function setPromptText(host: HostDoc, value: string): HostFrame {
  return host.apply([
    {
      op: 'set_widget',
      node_id: 10,
      widget: 'text',
      value,
      path: [HOST_ID, '10'],
      inner_widget: 'text',
    },
  ])
}

test.describe(
  'Agent widgetless subgraph interiors across reopened tabs',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25928#discussion_r5027639623
    test('a replacement at the same position receives the link without the deleted title', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const saved = structuredClone(seed)
      const stale = saved.definitions.subgraphs[0].nodes.find(
        (n) => n.id === LOWER_ID,
      )!
      Object.assign(stale, { title: 'Deleted sink' })
      const doc = agentSubgraphHostDocFor(saved)
      doc.apply([
        {
          op: 'delete_node',
          path: [HOST_ID],
          node_id: LOWER_ID,
          removed_links: [],
        },
      ])
      const added = addSink(LOWER_ID)
      doc.apply([{ ...added, node_id: 50, node: { ...added.node, id: 50 } }])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
      try {
        fresh.broadcast(feedSink(doc, 50, 42))
        await Promise.all(
          fresh.tabs.map(async ({ page }) => {
            await expect
              .poll(() =>
                page.evaluate(() =>
                  window
                    .app!.canvas.graph!.nodes.filter(
                      (n) =>
                        n.type === 'AgentLatentSink' &&
                        n.inputs[0]?.link != null,
                    )
                    .map((n) => n.title === 'Deleted sink'),
                ),
              )
              .toEqual([false])
          }),
        )
      } finally {
        await fresh.close()
      }
    })

    for (const { shows, preview, previews } of [
      { shows: '', preview: false, previews: 0 },
      { shows: ' showing an image preview', preview: true, previews: 2 },
    ]) {
      for (const { label, host } of [
        { label: 'added by a peer', host: () => hostWithAddedSinks(LOWER_ID) },
        {
          label: 'restored by an undo',
          host: () => hostWithRestoredSink(LOWER_ID),
        },
      ])
        test(`a remapped widgetless sink${shows} ${label} is not duplicated and takes later edits`, async ({
          browser,
          agentFlagEnabled,
        }) => {
          test.setTimeout(90000)
          const doc = host()
          const fresh = await openTwoTabs(
            browser,
            agentFlagEnabled,
            doc,
            seed,
            {
              preview,
            },
          )
          try {
            await expectEveryTab(
              fresh.tabs,
              expected({}, AGENT_SUBGRAPH_INITIAL_TEXT),
            )
            await expectPreviews(fresh.tabs, previews)
            fresh.broadcast(feedSink(doc, LOWER_ID, 40))
            await expectEveryTab(
              fresh.tabs,
              expected({ lower: true }, AGENT_SUBGRAPH_INITIAL_TEXT),
            )
            fresh.broadcast(setPromptText(doc, 'edited prompt'))
            await expectEveryTab(
              fresh.tabs,
              expected({ lower: true }, 'edited prompt'),
            )
            await expectPreviews(fresh.tabs, previews)
          } finally {
            await fresh.close()
          }
        })

      test(`two added widgetless sinks of one type${shows} keep edits on the intended sink after an undo reorders them`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(90000)
        const doc = hostWithAddedSinks(UPPER_ID, LOWER_ID)
        // An undo re-appends the restored sink at the end of the live node
        // list, and autosave keeps that order. The document order differs.
        const saved = structuredClone(seed)
        const nodes = saved.definitions.subgraphs[0].nodes
        nodes.push(...nodes.splice(2, 1))
        expect(nodes.map((n) => n.id)).toEqual([10, 11, LOWER_ID, UPPER_ID])
        const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved, {
          preview,
        })
        try {
          await expectEveryTab(
            fresh.tabs,
            expected({}, AGENT_SUBGRAPH_INITIAL_TEXT),
          )
          await expectPreviews(fresh.tabs, previews)
          fresh.broadcast(feedSink(doc, UPPER_ID, 41))
          await expectEveryTab(
            fresh.tabs,
            expected({ upper: true }, AGENT_SUBGRAPH_INITIAL_TEXT),
          )
        } finally {
          await fresh.close()
        }
      })
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5057807002
    test('a renumbered seed keeps its links beside a peer sink added at its position after the colliding root node is deleted', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      // Load renumbered sink 14 to 15 because root node 14 held its id, and
      // autosave kept 15. The user then deleted root node 14.
      const RENUMBERED_ID = 15
      const PEER_ID = 50
      const saved = structuredClone(seed)
      saved.nodes = saved.nodes.filter((n) => n.id !== LOWER_ID)
      const definition = saved.definitions.subgraphs[0]
      const lower = definition.nodes.find((n) => n.id === LOWER_ID)!
      lower.id = RENUMBERED_ID
      saved.last_node_id = RENUMBERED_ID
      definition.state.lastNodeId = RENUMBERED_ID
      const doc = agentSubgraphHostDocFor(seed)
      doc.apply([{ op: 'delete_node', node_id: LOWER_ID, removed_links: [] }])
      const added = addSink(LOWER_ID)
      doc.apply([
        { ...added, node_id: PEER_ID, node: { ...added.node, id: PEER_ID } },
      ])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
      const sinks = (page: Page) =>
        page.evaluate((renumberedId) => {
          const graph = window.app!.canvas.graph!
          return graph.nodes
            .filter((n) => n.type === 'AgentLatentSink')
            .map((n) => ({
              pos: [Math.round(n.pos[0]), Math.round(n.pos[1])],
              seed: String(n.id) === String(renumberedId),
              fed: n.inputs[0]?.link != null,
            }))
            .sort(
              (a, b) => a.pos[1] - b.pos[1] || Number(b.seed) - Number(a.seed),
            )
        }, RENUMBERED_ID)
      const layout = (fed: { seed?: boolean; peer?: boolean }) => [
        { pos: round(UPPER_POS), seed: false, fed: false },
        { pos: round(LOWER_POS), seed: true, fed: fed.seed ?? false },
        { pos: round(LOWER_POS), seed: false, fed: fed.peer ?? false },
      ]
      const expectSinks = (value: unknown) =>
        Promise.all(
          fresh.tabs.map(({ page }) =>
            expect.poll(() => sinks(page), { timeout: 15_000 }).toEqual(value),
          ),
        )
      try {
        await expectSinks(layout({}))
        // A fresh host edit after the reopen binds to the seed, not the peer.
        fresh.broadcast(feedSink(doc, LOWER_ID, 40))
        await expectSinks(layout({ seed: true }))
        fresh.broadcast(feedSink(doc, PEER_ID, 41))
        await expectSinks(layout({ seed: true, peer: true }))
      } finally {
        await fresh.close()
      }
    })

    test('two added widgetless sinks of one type keep edits on the intended sink after an undo reorders them', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const doc = hostWithAddedSinks(UPPER_ID, LOWER_ID)
      // An undo re-appends the restored sink at the end of the live node
      // list, and autosave keeps that order. The document order differs.
      const saved = structuredClone(seed)
      const nodes = saved.definitions.subgraphs[0].nodes
      nodes.push(...nodes.splice(2, 1))
      expect(nodes.map((n) => n.id)).toEqual([10, 11, LOWER_ID, UPPER_ID])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
      try {
        await expectEveryTab(
          fresh.tabs,
          expected({}, AGENT_SUBGRAPH_INITIAL_TEXT),
        )
        fresh.broadcast(feedSink(doc, UPPER_ID, 41))
        await expectEveryTab(
          fresh.tabs,
          expected({ upper: true }, AGENT_SUBGRAPH_INITIAL_TEXT),
        )
      } finally {
        await fresh.close()
      }
    })
  },
)
