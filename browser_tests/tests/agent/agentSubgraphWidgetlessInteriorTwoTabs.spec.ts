// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027057994
// A reopened tab pairs stamped document interiors with its live nodes.
// A saved ID collision can explain a renumbered sink, but matching position
// alone must not transfer edits to a deleted sink.
import type {
  AppliedWireBatch,
  HostDoc,
  HostFrame,
} from '@e2e/fixtures/agentConversationHostDoc'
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
import * as Y from 'yjs'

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

function previewedSinks(page: Page): Promise<number> {
  return page.evaluate(
    (name) =>
      window
        .app!.canvas.graph!.nodes.filter((n) => n.type === 'AgentLatentSink')
        .filter((n) => n.widgets?.some((w) => w.name === name)).length,
    PREVIEW_WIDGET,
  )
}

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
  const reports: string[] = []
  for (const [index, context] of contexts.entries()) {
    const page = await context.newPage()
    // The applier reports a dropped edit as agent_graph_link_unresolved.
    page.on('console', (m) => {
      if (m.text().includes('agent_graph_'))
        reports.push(`tab${index}: ${m.text().slice(0, 300)}`)
    })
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
    sockets,
    reports,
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

/** Applies each batch of `frames` as its own host frame, in order. */
function applyFrames(
  host: HostDoc,
  frames: readonly Parameters<HostDoc['apply']>[0][],
): void {
  for (const ops of frames) host.apply(ops)
}

type SinkStep = Parameters<HostDoc['apply']>[0] | ((host: HostDoc) => void)

/** Applies each step: a batch of ops as its own host frame, or a callback. */
function applySteps(host: HostDoc, steps: readonly SinkStep[]): void {
  for (const step of steps)
    if (typeof step === 'function') step(host)
    else host.apply(step)
}

interface FixedBatch {
  ids: string[]
  outcomes: string[]
  /** Whether the deletion stamp's last writer comes after the add's order stamp. */
  removalWrittenLast: boolean
}

/**
 * Applies `ops` as one batch with fixed op ids, then reads the writers of the
 * deletion stamp `removalKey` and the order stamp `orderKey` on two replicas
 * that receive the batch after and before the rest of the history.
 */
function applyFixedBatch(
  host: HostDoc,
  ops: Parameters<HostDoc['apply']>[0],
  batch: FixedBatch,
  [removalKey, orderKey]: readonly [string, string],
): AppliedWireBatch {
  const prior = host.fullUpdate()
  const applied = host.applyWithOpIds(ops, batch.ids)
  const { update, outcomes } = applied
  expect(outcomes).toEqual(batch.outcomes)
  const replicas = [
    [prior, update],
    [update, prior],
  ].map((updates) => {
    const replica = new Y.Doc()
    for (const next of updates) Y.applyUpdate(replica, next)
    const stamps = replica.getMap<unknown>('__stamps')
    return {
      removal: stamps._map.get(removalKey)?.id,
      order: stamps._map.get(orderKey)?.id,
    }
  })
  expect(replicas[1]).toEqual(replicas[0])
  const { removal, order } = replicas[0]
  expect(
    removal !== undefined &&
      order !== undefined &&
      removal.client === order.client &&
      removal.clock > order.clock,
  ).toBe(batch.removalWrittenLast)
  return applied
}

/**
 * Delivers each applied batch again: its frame a second time, then the frame
 * of the host re-applying its exact ops. Returns the replay's outcomes.
 */
function replayBatches(
  host: HostDoc,
  batches: readonly AppliedWireBatch[],
  broadcast: (frame: HostFrame) => void,
): string[][] {
  return batches.map((batch) => {
    const again = host.applyWireOps(batch.ops)
    broadcast(batch.frame)
    broadcast(again.frame)
    return again.outcomes
  })
}

type TwoTabs = Awaited<ReturnType<typeof openTwoTabs>>

/** Which sink the saved cable 40 ends on: the renumbered stale one or a built one. */
type SavedFeed = 'stale' | 'built'

/**
 * What a tab would save: its sink count, the sink cable 40 feeds, the host's
 * promoted widget values, and `extra`.
 */
function savedSinks(page: Page, renumberedId: number) {
  return page.evaluate((renumberedId) => {
    const workflow = window.app!.rootGraph.serialize()
    const definition = workflow.definitions!.subgraphs![0]
    const fed = (definition.links ?? []).find((link) => link.id === 40)
    const feeds = !fed
      ? 'none'
      : String(fed.target_id) === String(renumberedId)
        ? 'stale'
        : 'built'
    return {
      workflow,
      state: {
        sinks: definition.nodes!.filter((n) => n.type === 'AgentLatentSink')
          .length,
        feeds,
        host: workflow.nodes.find((n) => String(n.id) === '11')?.widgets_values,
        unrelated: workflow.extra?.unrelatedMetadata,
      },
    }
  }, renumberedId)
}

/** The host's promoted widgets as the tab holds them. */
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

/** A report's tab, error code and first message line. */
function reportLine(report: string): string {
  return report.split('\n')[0].replace(/^(tab\d+): \[Reported error\]: /, '$1 ')
}

/**
 * Checks what each tab would save, then reopens both tabs on the first tab's
 * saved workflow and checks the canvas and the saved state again. Returns the
 * reopened tabs.
 */
async function reopenFromSave(
  fresh: TwoTabs,
  feed: SavedFeed,
  {
    open,
    renumberedId,
    sinks,
    layout,
    unrelated,
  }: {
    open: (saved: typeof seed) => Promise<TwoTabs>
    renumberedId: number
    sinks: (page: Page) => Promise<unknown>
    layout: unknown[]
    unrelated: unknown
  },
): Promise<TwoTabs> {
  const host = [AGENT_SUBGRAPH_INITIAL_SEED]
  const expected = { sinks: layout.length, feeds: feed, host, unrelated }
  const saved = await Promise.all(
    fresh.tabs.map(({ page }) => savedSinks(page, renumberedId)),
  )
  expect(saved.map(({ state }) => state)).toEqual([expected, expected])
  await fresh.close()
  const reopened = await open(saved[0].workflow as unknown as typeof seed)
  await Promise.all(
    reopened.tabs.map(({ page }) =>
      expect.poll(() => sinks(page), { timeout: 15_000 }).toEqual(layout),
    ),
  )
  const again = await Promise.all(
    reopened.tabs.map(({ page }) => savedSinks(page, renumberedId)),
  )
  expect(again.map(({ state }) => state)).toEqual([expected, expected])
  for (const { page } of reopened.tabs)
    expect(await hostWidgets(page)).toEqual([
      { name: 'seed', value: AGENT_SUBGRAPH_INITIAL_SEED },
    ])
  // The document still sizes host 11's values for the deleted prompt and the
  // seed, so each reopened tab refuses them once, and nothing else is reported.
  const mismatch = `agent_graph_host_widgets_mismatch Error: Subgraph host ${HOST_ID} (${definition.id}) carries 2 opaque widget values for 1 promoted widgets`
  const lines = reopened.reports.map(reportLine)
  expect(lines).toHaveLength(2)
  expect(lines).toEqual(
    expect.arrayContaining([`tab0 ${mismatch}`, `tab1 ${mismatch}`]),
  )
  return reopened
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

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
const ids = [UPPER_ID, LOWER_ID, 15]
const sources = [11, 30, 31]

function latentLink(id: number, from: number, to: number) {
  return {
    id,
    origin_id: from,
    origin_slot: 0,
    target_id: to,
    target_slot: 0,
    type: 'LATENT',
  }
}

interface Slots {
  inputs: { link: number | null }[]
  outputs: { links: number[] | null }[]
}
const slots = (node: unknown) => node as Slots

function wire(
  definition: (typeof seed)['definitions']['subgraphs'][number],
  link: ReturnType<typeof latentLink>,
) {
  definition.links.push(link)
  const from = slots(definition.nodes.find((n) => n.id === link.origin_id)!)
  const to = slots(definition.nodes.find((n) => n.id === link.target_id)!)
  from.outputs[0].links = [...(from.outputs[0].links ?? []), link.id]
  to.inputs[0].link = link.id
}

function removeInterior(
  definition: (typeof seed)['definitions']['subgraphs'][number],
  id: number,
): number[] {
  const removed = definition.links
    .filter((l) => l.origin_id === id || l.target_id === id)
    .map((l) => l.id)
  const kept = (link: number | null) => link == null || !removed.includes(link)
  definition.links = definition.links.filter((l) => !removed.includes(l.id))
  definition.nodes = definition.nodes.filter((n) => n.id !== id)
  for (const node of definition.nodes) {
    const { inputs, outputs } = slots(node)
    for (const input of inputs) if (!kept(input.link)) input.link = null
    for (const output of outputs)
      output.links = output.links?.filter(kept) ?? null
  }
  for (const input of definition.inputs)
    input.linkIds = input.linkIds.filter(kept)
  return removed
}

/** Runs `steps` in `order`. */
function runInOrder<K extends string>(
  steps: Record<K, () => unknown>,
  order: readonly K[],
) {
  for (const step of order) steps[step]()
}

function wiredTriple(mode: string) {
  const saved = structuredClone(seed)
  const d = saved.definitions.subgraphs[0]
  const third = structuredClone(record(UPPER_ID))
  third.id = 15
  third.order = d.nodes.length
  d.nodes.push(third)
  saved.nodes.push({
    ...structuredClone(saved.nodes.find((n) => n.id === UPPER_ID)!),
    id: 15,
  })
  d.nodes.find((n) => n.id === LOWER_ID)!.pos = [...UPPER_POS]
  for (const [i, id] of sources.entries()) {
    if (i === 0) continue
    const sampler = structuredClone(record(11))
    sampler.id = id
    sampler.pos[1] += 500 * i
    for (const input of slots(sampler).inputs) input.link = null
    for (const output of slots(sampler).outputs) output.links = []
    d.nodes.push(sampler)
  }
  saved.last_node_id = d.state.lastNodeId = 31
  const minted = structuredClone(saved)
  const md = minted.definitions.subgraphs[0]
  md.nodes = md.nodes.filter((n) => n.type !== 'AgentLatentSink')
  let host = agentSubgraphHostDocFor(minted)
  for (const [i, id] of ids.entries()) {
    const node = structuredClone(d.nodes.find((n) => n.id === id)!)
    host.apply([
      {
        op: 'add_node',
        path: [HOST_ID],
        node_id: id,
        class_type: 'AgentLatentSink',
        pos: [node.pos[0], node.pos[1]],
        node,
      },
    ])
    host.apply([connectLatent(40 + i, sources[i], id)])
    wire(d, latentLink(40 + i, sources[i], id))
  }
  saved.last_link_id = d.state.lastLinkId = 42
  // Simulate lost order metadata only after all three wires are saved.
  const control = mode !== 'one stamp removed'
  if (mode === 'unstamped seeds') host = agentSubgraphHostDocFor(saved)
  const stamps = host['doc'].getMap('__stamps')
  const keys = ids.map((id) =>
    JSON.stringify(['interior_node_order', d.id, String(id)]),
  )
  const present = () => keys.map((k) => stamps.has(k))
  if (mode !== 'unstamped seeds') expect(present()).toEqual([true, true, true])
  for (const [i, k] of keys.entries()) if (control || i === 1) stamps.delete(k)
  expect(present()).toEqual([!control, false, !control])
  d.nodes.find((n) => n.id === LOWER_ID)!.id = 32
  d.links.find((l) => l.id === 41)!.target_id = 32
  saved.last_node_id = d.state.lastNodeId = 32
  const sinks = d.nodes.filter((n) => n.type === 'AgentLatentSink').reverse()
  expect(sinks.map((n) => n.id)).toEqual([15, 32, 13])
  d.nodes = [...d.nodes.filter((n) => n.type !== 'AgentLatentSink'), ...sinks]
  return { host, saved }
}

function connectLatent(linkId: number, from: number, to: number) {
  return {
    op: 'connect' as const,
    path: [HOST_ID],
    link_id: linkId,
    from_node: from,
    from_slot: 0,
    to_node: to,
    to_slot: 0,
    link_type: 'LATENT',
  }
}

/**
 * Each sink as [its y, its feeding sampler's y, its link id], sorted, plus how many sinks
 * and sink-bound links the open graph holds. Ids are not used: they differ
 * between the tabs and the document after renumbering.
 */
function sinkFeeds(page: Page) {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph!
    const sinks = graph.nodes.filter((n) => n.type === 'AgentLatentSink')
    const sinkIds = new Set(sinks.map((n) => n.id))
    const feeds = sinks
      .map((n) => {
        const link = n.inputs[0]?.link
        const origin = link == null ? undefined : graph.links.get(link)
        const from = origin ? graph.getNodeById(origin.origin_id) : undefined
        return [
          Math.round(n.pos[1]),
          from ? Math.round(from.pos[1]) : null,
          origin ? Number(origin.id) : null,
        ] as [number, number | null, number | null]
      })
      .sort(
        (a, b) =>
          a[0] - b[0] || (a[1] ?? 0) - (b[1] ?? 0) || (a[2] ?? 0) - (b[2] ?? 0),
      )
    const sinkLinks = [...graph.links.values()].filter((l) =>
      sinkIds.has(l.target_id),
    ).length
    return { sinks: sinks.length, sinkLinks, feeds }
  })
}

interface SeedShape {
  count: number
  unique: boolean
  collide: boolean
  reorder: boolean
  /** Whether sampler i feeds sink i. Defaults to true. */
  wired?: boolean
}

/**
 * `count` wired sinks minted as seeds, so the host stamps none of them. Sink i
 * is fed by sampler i through link 40 + i. `unique` spreads the sinks 220
 * apart; otherwise they share one position. `collide` keeps root nodes with
 * the sinks' ids, so loading renumbers every sink. `reorder` reverses the
 * saved sinks. `wired: false` leaves every sink unfed.
 */
function seedSinks({
  count,
  unique,
  collide,
  reorder,
  wired = true,
}: SeedShape) {
  const saved = structuredClone(seed)
  const d = saved.definitions.subgraphs[0]
  const sinkIds = Array.from({ length: count }, (_, i) => 13 + i)
  const samplerIds = [11, 30, 31].slice(0, Math.max(count, 2))
  const template = record(UPPER_ID)
  d.nodes = d.nodes.filter((n) => n.type !== 'AgentLatentSink')
  for (const [i, id] of samplerIds.entries()) {
    if (i === 0) continue
    const sampler = structuredClone(record(11))
    sampler.id = id
    sampler.pos[1] += 500 * i
    for (const input of slots(sampler).inputs) input.link = null
    for (const output of slots(sampler).outputs) output.links = []
    d.nodes.push(sampler)
  }
  for (const [i, id] of sinkIds.entries()) {
    const sink = structuredClone(template)
    sink.id = id
    sink.pos = [template.pos[0], template.pos[1] + (unique ? 220 * i : 0)]
    sink.order = d.nodes.length
    d.nodes.push(sink)
    if (wired) wire(d, latentLink(40 + i, samplerIds[i], id))
  }
  const root = saved.nodes.find((n) => n.id === UPPER_ID)!
  saved.nodes = saved.nodes.filter((n) => !sinkIds.includes(n.id))
  if (collide)
    for (const id of sinkIds) saved.nodes.push({ ...structuredClone(root), id })
  saved.last_node_id = d.state.lastNodeId = 31
  saved.last_link_id = d.state.lastLinkId = wired ? 40 + count - 1 : 39
  const host = agentSubgraphHostDocFor(saved)
  const stamps = host['doc'].getMap('__stamps')
  expect(
    sinkIds.map((id) =>
      stamps.has(JSON.stringify(['interior_node_order', d.id, String(id)])),
    ),
  ).toEqual(sinkIds.map(() => false))
  if (reorder) {
    const sinks = d.nodes.filter((n) => n.type === 'AgentLatentSink')
    d.nodes = [
      ...d.nodes.filter((n) => n.type !== 'AgentLatentSink'),
      ...sinks.reverse(),
    ]
  }
  return { host, saved, sinkIds, samplerIds }
}

/** Live sink ids, positions and link ids, for a failure message. */
function sinkDump(page: Page) {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph!
    return graph.nodes
      .filter((n) => n.type === 'AgentLatentSink')
      .map((n) => `${n.id}@${Math.round(n.pos[1])}<-${n.inputs[0]?.link}`)
      .join(' ')
  })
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

    test('a restored renumbered sink is not duplicated after the prompt and the colliding root node are deleted', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const RENUMBERED_ID = 15
      const PROMPT_ID = 10
      const saved = structuredClone(seed)
      saved.nodes = saved.nodes.filter((n) => n.id !== LOWER_ID)
      const definition = saved.definitions.subgraphs[0]
      const promptLinks = removeInterior(definition, PROMPT_ID)
      definition.nodes.find((n) => n.id === LOWER_ID)!.id = RENUMBERED_ID
      saved.last_node_id = RENUMBERED_ID
      definition.state.lastNodeId = RENUMBERED_ID
      const doc = hostWithRestoredSink(LOWER_ID)
      doc.apply([
        {
          op: 'delete_node',
          path: [HOST_ID],
          node_id: PROMPT_ID,
          removed_links: promptLinks,
        },
      ])
      doc.apply([{ op: 'delete_node', node_id: LOWER_ID, removed_links: [] }])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
      const sinks = (page: Page) =>
        page.evaluate((renumberedId) => {
          const graph = window.app!.canvas.graph!
          return graph.nodes
            .filter((n) => n.type === 'AgentLatentSink')
            .map((n) => ({
              pos: [Math.round(n.pos[0]), Math.round(n.pos[1])],
              restored: String(n.id) === String(renumberedId),
              fed: n.inputs[0]?.link != null,
            }))
            .sort((a, b) => a.pos[1] - b.pos[1])
        }, RENUMBERED_ID)
      const layout = (fed: boolean) => [
        { pos: round(UPPER_POS), restored: false, fed: false },
        { pos: round(LOWER_POS), restored: true, fed },
      ]
      const expectSinks = (value: unknown) =>
        Promise.all(
          fresh.tabs.map(({ page }) =>
            expect.poll(() => sinks(page), { timeout: 15_000 }).toEqual(value),
          ),
        )
      try {
        await expectSinks(layout(false))
        fresh.broadcast(feedSink(doc, LOWER_ID, 40))
        await expectSinks(layout(true))
      } finally {
        await fresh.close()
      }
    })

    for (const { latest, order } of [
      { latest: 'another definition', order: ['root', 'add', 'other'] },
      { latest: 'the root', order: ['other', 'add', 'root'] },
    ] as const)
      test(`a renumbered sink added between two removals of its id is not duplicated when ${latest} removes it last`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(90000)
        const RENUMBERED_ID = 15
        const PROMPT_ID = 10
        const OTHER_HOST_ID = 30
        const minted = structuredClone(seed)
        const hostDefinition = minted.definitions.subgraphs[0]
        const other: typeof hostDefinition = {
          ...structuredClone(hostDefinition),
          id: '5a7c1f42-9d3e-4b8a-a1c6-2e0f8b9d4c71',
          name: 'Other Subgraph',
          inputs: [],
          outputs: [],
          widgets: [],
          links: [],
          nodes: [structuredClone(record(LOWER_ID))],
        }
        minted.definitions.subgraphs.push(other)
        minted.nodes.push({
          ...structuredClone(minted.nodes[0]),
          id: OTHER_HOST_ID,
          type: other.id,
          pos: [400, 700],
          inputs: [],
          outputs: [],
          widgets_values: [],
        })
        minted.last_node_id = OTHER_HOST_ID
        hostDefinition.nodes = hostDefinition.nodes.filter(
          (n) => n.id !== LOWER_ID,
        )
        const saved = structuredClone(minted)
        saved.nodes = saved.nodes.filter((n) => n.id !== LOWER_ID)
        const savedHost = saved.definitions.subgraphs[0]
        const promptLinks = removeInterior(savedHost, PROMPT_ID)
        savedHost.nodes.push({
          ...structuredClone(record(LOWER_ID)),
          id: RENUMBERED_ID,
        })
        savedHost.state.lastNodeId = RENUMBERED_ID
        saved.definitions.subgraphs[1].nodes = []
        const doc = agentSubgraphHostDocFor(minted)
        const steps = {
          root: () =>
            doc.apply([
              { op: 'delete_node', node_id: LOWER_ID, removed_links: [] },
            ]),
          add: () => doc.apply([addSink(LOWER_ID)]),
          other: () =>
            doc.apply([
              {
                op: 'delete_node',
                path: [String(OTHER_HOST_ID)],
                node_id: LOWER_ID,
                removed_links: [],
              },
            ]),
        }
        runInOrder(steps, order)
        doc.apply([
          {
            op: 'delete_node',
            path: [HOST_ID],
            node_id: PROMPT_ID,
            removed_links: promptLinks,
          },
        ])
        const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
        const sinks = (page: Page) =>
          page.evaluate((renumberedId) => {
            const graph = window.app!.canvas.graph!
            return graph.nodes
              .filter((n) => n.type === 'AgentLatentSink')
              .map((n) => ({
                pos: [Math.round(n.pos[0]), Math.round(n.pos[1])],
                renumbered: String(n.id) === String(renumberedId),
                fed: n.inputs[0]?.link != null,
              }))
              .sort((a, b) => a.pos[1] - b.pos[1])
          }, RENUMBERED_ID)
        const layout = (fed: boolean) => [
          { pos: round(UPPER_POS), renumbered: false, fed: false },
          { pos: round(LOWER_POS), renumbered: true, fed },
        ]
        const expectSinks = (value: unknown) =>
          Promise.all(
            fresh.tabs.map(({ page }) =>
              expect
                .poll(() => sinks(page), { timeout: 15_000 })
                .toEqual(value),
            ),
          )
        try {
          await expectSinks(layout(false))
          fresh.broadcast(feedSink(doc, LOWER_ID, 40))
          await expectSinks(layout(true))
        } finally {
          await fresh.close()
        }
      })

    const rootRemoval = {
      op: 'delete_node' as const,
      node_id: 50,
      removed_links: [],
    }
    for (const { arm, readdedId, alone, withAddition, layout } of [
      {
        arm: 'an undo restores the deleted sink',
        readdedId: LOWER_ID,
        alone: [[rootRemoval]],
        withAddition: [],
        layout: (fed: boolean) => [
          { pos: round(UPPER_POS), stale: false, fed: false },
          { pos: round(LOWER_POS), stale: true, fed },
        ],
      },
      {
        arm: 'a peer adds a sink under a deleted root id at its position',
        readdedId: 50,
        alone: [[rootRemoval]],
        withAddition: [],
        layout: (fed: boolean) => [
          { pos: round(UPPER_POS), stale: false, fed: false },
          { pos: round(LOWER_POS), stale: false, fed },
          { pos: round(LOWER_POS), stale: true, fed: false },
        ],
      },
      {
        arm: 'a peer adds a sink at its position in the batch that deletes the root id',
        readdedId: 50,
        alone: [],
        withAddition: [rootRemoval],
        layout: (fed: boolean) => [
          { pos: round(UPPER_POS), stale: false, fed: false },
          { pos: round(LOWER_POS), stale: false, fed },
          { pos: round(LOWER_POS), stale: true, fed: false },
        ],
      },
    ])
      test(`a renumbered sink deleted with its colliding root node and the prompt is kept apart from a new sink when ${arm}`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(90000)
        const RENUMBERED_ID = 15
        const PROMPT_ID = 10
        const saved = structuredClone(seed)
        saved.nodes = saved.nodes.filter((n) => n.id !== LOWER_ID)
        const definition = saved.definitions.subgraphs[0]
        const promptLinks = removeInterior(definition, PROMPT_ID)
        definition.nodes.find((n) => n.id === LOWER_ID)!.id = RENUMBERED_ID
        saved.last_node_id = RENUMBERED_ID
        definition.state.lastNodeId = RENUMBERED_ID
        const doc = hostWithAddedSinks(LOWER_ID)
        const rootSink = structuredClone(record(LOWER_ID))
        Object.assign(rootSink, { id: 50, inputs: [], outputs: [] })
        doc.apply([
          {
            op: 'add_node',
            node_id: 50,
            class_type: 'AgentLatentSink',
            pos: [rootSink.pos[0], rootSink.pos[1]],
            node: rootSink,
          },
        ])
        applyFrames(doc, alone)
        doc.apply([
          {
            op: 'delete_node',
            path: [HOST_ID],
            node_id: PROMPT_ID,
            removed_links: promptLinks,
          },
        ])
        doc.apply([{ op: 'delete_node', node_id: LOWER_ID, removed_links: [] }])
        doc.apply([
          {
            op: 'delete_node',
            path: [HOST_ID],
            node_id: LOWER_ID,
            removed_links: [],
          },
        ])
        const readded = addSink(LOWER_ID)
        Object.assign(readded, { node_id: readdedId })
        Object.assign(readded.node, { id: readdedId })
        doc.apply([...withAddition, readded])
        const fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
        const sinks = (page: Page) =>
          page.evaluate((renumberedId) => {
            const graph = window.app!.canvas.graph!
            return graph.nodes
              .filter((n) => n.type === 'AgentLatentSink')
              .map((n) => ({
                pos: [Math.round(n.pos[0]), Math.round(n.pos[1])],
                stale: String(n.id) === String(renumberedId),
                fed: n.inputs[0]?.link != null,
              }))
              .sort(
                (a, b) =>
                  a.pos[1] - b.pos[1] || Number(a.stale) - Number(b.stale),
              )
          }, RENUMBERED_ID)
        const expectSinks = (value: unknown) =>
          Promise.all(
            fresh.tabs.map(({ page }) =>
              expect
                .poll(() => sinks(page), { timeout: 15_000 })
                .toEqual(value),
            ),
          )
        try {
          await expectSinks(layout(false))
          fresh.broadcast(feedSink(doc, readdedId, 40))
          await expectSinks(layout(true))
        } finally {
          await fresh.close()
        }
      })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26122#discussion_r5065264199
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26122#discussion_r5065264201
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26122#discussion_r5065264203
    type SinkFrames = Parameters<HostDoc['apply']>[0][]
    interface SinkSteps {
      rootBefore: SinkFrames
      add: SinkFrames
      remove: SinkFrames
      tail: SinkFrames
      dropDeleter: SinkFrames
      deleteTwice: (batch: FixedBatch) => SinkStep
      addTwice: (batch: FixedBatch) => SinkStep
      rootDeleteThenAddTwice: (batch: FixedBatch) => SinkStep
      rootAddAroundDelete: (batch: FixedBatch) => SinkStep
    }
    const paired = (fed: boolean) => [
      { pos: round(UPPER_POS), stale: false, fed: false },
      { pos: round(LOWER_POS), stale: true, fed },
    ]
    const keptApart = (fed: boolean) => [
      { pos: round(UPPER_POS), stale: false, fed: false },
      { pos: round(LOWER_POS), stale: false, fed },
      { pos: round(LOWER_POS), stale: true, fed: false },
    ]
    for (const { arm, steps, layout, savedFeed } of [
      {
        arm: 'last deleted it through a second instance',
        steps: (s: SinkSteps) => [...s.add, ...s.remove, ...s.tail],
        layout: paired,
        savedFeed: 'stale',
      },
      {
        arm: 'last deleted it after a root node with its id was deleted',
        steps: (s: SinkSteps) => [
          ...s.rootBefore,
          ...s.add,
          ...s.remove,
          ...s.tail,
        ],
        layout: paired,
        savedFeed: 'stale',
      },
      {
        arm: 'last deleted it through a second instance that is then deleted',
        steps: (s: SinkSteps) => [
          ...s.add,
          ...s.remove,
          ...s.tail,
          ...s.dropDeleter,
        ],
        layout: paired,
        savedFeed: 'stale',
      },
      {
        arm: 'deleted it in the batch that adds the sink',
        steps: (s: SinkSteps) => [[...s.remove[0], ...s.add[0]], ...s.tail],
        layout: keptApart,
        savedFeed: 'built',
      },
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26122#discussion_r5065264206
      // The batch repeats the deletion after the add. The repeat finds no node,
      // so it changes nothing but the deletion's stamp, and only when its op id
      // orders after the first deletion's.
      {
        arm: 'deleted it in the batch that adds the sink, then again with a later op id',
        steps: (s: SinkSteps) => [
          s.deleteTwice({
            ids: ['1'.repeat(32), '2'.repeat(32), '3'.repeat(32)],
            outcomes: ['applied', 'applied', 'no-op'],
            removalWrittenLast: true,
          }),
          ...s.tail,
        ],
        layout: keptApart,
        savedFeed: 'built',
      },
      {
        arm: 'deleted it in the batch that adds the sink, then again with an earlier op id',
        steps: (s: SinkSteps) => [
          s.deleteTwice({
            ids: ['2'.repeat(32), '3'.repeat(32), '1'.repeat(32)],
            outcomes: ['applied', 'applied', 'lww-dropped'],
            removalWrittenLast: false,
          }),
          ...s.tail,
        ],
        layout: keptApart,
        savedFeed: 'built',
      },
      // The batch adds the sink before the deletion and again after it. The
      // second add replaces a sink that is still there, and wins only when its
      // op id orders after the first add's.
      {
        arm: 'deleted it between two adds of the sink, the second with a later op id',
        steps: (s: SinkSteps) => [
          s.addTwice({
            ids: ['1'.repeat(32), '2'.repeat(32), '3'.repeat(32)],
            outcomes: ['applied', 'applied', 'applied'],
            removalWrittenLast: false,
          }),
          ...s.tail,
        ],
        layout: paired,
        savedFeed: 'stale',
      },
      {
        arm: 'deleted it between two adds of the sink, the second with an earlier op id',
        steps: (s: SinkSteps) => [
          s.addTwice({
            ids: ['3'.repeat(32), '2'.repeat(32), '1'.repeat(32)],
            outcomes: ['applied', 'applied', 'lww-dropped'],
            removalWrittenLast: true,
          }),
          ...s.tail,
        ],
        layout: paired,
        savedFeed: 'stale',
      },
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26122#discussion_r5065264206
      // A root node holds the id, and the batch deletes it and adds the sink,
      // in either order, then adds the sink again. The repeat replaces the sink
      // and rewrites its order stamp only when its op id orders after the first
      // add's. Only the add that made the sink present decides the pairing.
      {
        arm: 'deleted a root node with its id, then added the sink twice, the second with a later op id',
        steps: (s: SinkSteps) => [
          s.rootBefore[0],
          s.rootDeleteThenAddTwice({
            ids: ['1'.repeat(32), '2'.repeat(32), '3'.repeat(32)],
            outcomes: ['applied', 'applied', 'applied'],
            removalWrittenLast: false,
          }),
          ...s.tail,
        ],
        layout: keptApart,
        savedFeed: 'built',
      },
      {
        arm: 'deleted a root node with its id, then added the sink twice, the second with an earlier op id',
        steps: (s: SinkSteps) => [
          s.rootBefore[0],
          s.rootDeleteThenAddTwice({
            ids: ['2'.repeat(32), '3'.repeat(32), '1'.repeat(32)],
            outcomes: ['applied', 'applied', 'lww-dropped'],
            removalWrittenLast: false,
          }),
          ...s.tail,
        ],
        layout: keptApart,
        savedFeed: 'built',
      },
      {
        arm: 'deleted a root node with its id between two adds of the sink, the second with a later op id',
        steps: (s: SinkSteps) => [
          s.rootBefore[0],
          s.rootAddAroundDelete({
            ids: ['1'.repeat(32), '2'.repeat(32), '3'.repeat(32)],
            outcomes: ['applied', 'applied', 'applied'],
            removalWrittenLast: false,
          }),
          ...s.tail,
        ],
        layout: paired,
        savedFeed: 'stale',
      },
      {
        arm: 'deleted a root node with its id between two adds of the sink, the second with an earlier op id',
        steps: (s: SinkSteps) => [
          s.rootBefore[0],
          s.rootAddAroundDelete({
            ids: ['3'.repeat(32), '2'.repeat(32), '1'.repeat(32)],
            outcomes: ['applied', 'applied', 'lww-dropped'],
            removalWrittenLast: true,
          }),
          ...s.tail,
        ],
        layout: paired,
        savedFeed: 'stale',
      },
    ] as {
      arm: string
      steps: (s: SinkSteps) => SinkStep[]
      layout: typeof paired
      savedFeed: SavedFeed
    }[])
      test(`a renumbered sink is paired only when the other subgraph that held its id ${arm}`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(90000)
        const RENUMBERED_ID = 15
        const PROMPT_ID = 10
        const SINK_ID = 50
        const otherId = '7c1a5e2b-3d4f-4e6a-9b8c-0d1e2f3a4b5c'
        const instance = (workflow: typeof seed, id: number) =>
          ({
            ...structuredClone(workflow.nodes[0]),
            id,
            type: otherId,
            pos: [40, id * 40],
            inputs: [],
            outputs: [],
            widgets_values: [],
          }) as unknown as (typeof workflow.nodes)[number]
        const withOther = (workflow: typeof seed, instances: number[]) => {
          const other = structuredClone(workflow.definitions.subgraphs[0])
          Object.assign(other, {
            id: otherId,
            name: 'Other Subgraph',
            inputs: [],
            outputs: [],
            widgets: [],
            nodes: [],
            links: [],
            state: { ...other.state, lastNodeId: 0, lastLinkId: 0 },
          })
          workflow.definitions.subgraphs.push(other)
          for (const id of instances)
            workflow.nodes.push(instance(workflow, id))
          workflow.last_node_id = 61
          return workflow
        }
        const saved = withOther(structuredClone(seed), [60, 61])
        const UNRELATED = { note: 'kept across pairing and reopen' }
        Object.assign(saved.extra, { unrelatedMetadata: UNRELATED })
        const definition = saved.definitions.subgraphs[0]
        const promptLinks = removeInterior(definition, PROMPT_ID)
        // Without the prompt the host promotes only the seed, so a real save
        // keeps only the seed's value.
        saved.nodes.find(
          (n) => n.id === AGENT_SUBGRAPH_HOST_ID,
        )!.widgets_values = [AGENT_SUBGRAPH_INITIAL_SEED]
        definition.nodes.find((n) => n.id === LOWER_ID)!.id = RENUMBERED_ID
        definition.state.lastNodeId = RENUMBERED_ID
        const minted = withOther(structuredClone(seed), [60])
        minted.definitions.subgraphs[0].nodes =
          minted.definitions.subgraphs[0].nodes.filter((n) => n.id !== LOWER_ID)
        const doc = agentSubgraphHostDocFor(minted)
        const otherSink = (path: string) => {
          const add = addSink(LOWER_ID)
          Object.assign(add, { path: [path], node_id: SINK_ID })
          Object.assign(add.node, { id: SINK_ID, pos: [100, 100] })
          Object.assign(add, { pos: [100, 100] })
          return add
        }
        const removeOther = (path: string) => ({
          op: 'delete_node' as const,
          path: [path],
          node_id: SINK_ID,
          removed_links: [],
        })
        const addInstance = (id: number) => {
          const node = instance(minted, id)
          return {
            op: 'add_node' as const,
            node_id: id,
            class_type: otherId,
            pos: [node.pos[0], node.pos[1]],
            node,
          }
        }
        const removeInstance = (id: number) => ({
          op: 'delete_node' as const,
          node_id: id,
          removed_links: [],
        })
        const added = addSink(LOWER_ID)
        Object.assign(added, { node_id: SINK_ID })
        Object.assign(added.node, { id: SINK_ID })
        const frames = [
          [otherSink('60')],
          [removeInstance(60)],
          [addInstance(61)],
          [removeOther('61')],
          [otherSink('61')],
          [removeInstance(61)],
          [addInstance(60)],
          [
            {
              op: 'delete_node' as const,
              path: [HOST_ID],
              node_id: PROMPT_ID,
              removed_links: promptLinks,
            },
          ],
        ]
        const rootSink = structuredClone(record(LOWER_ID))
        Object.assign(rootSink, { id: SINK_ID, inputs: [], outputs: [] })
        const stampKeys = [
          JSON.stringify(['node', ['60'], String(SINK_ID)]),
          JSON.stringify([
            'interior_node_order',
            minted.definitions.subgraphs[0].id,
            String(SINK_ID),
          ]),
        ] as const
        const rootKeys = [
          JSON.stringify(['node', String(SINK_ID)]),
          stampKeys[1],
        ] as const
        const removeRoot = removeInstance(SINK_ID)
        const fixed: AppliedWireBatch[] = []
        applySteps(doc, [
          ...(frames as SinkFrames),
          ...steps({
            rootBefore: [
              [
                {
                  op: 'add_node',
                  node_id: SINK_ID,
                  class_type: 'AgentLatentSink',
                  pos: [rootSink.pos[0], rootSink.pos[1]],
                  node: rootSink,
                },
              ],
              [removeInstance(SINK_ID)],
            ],
            add: [[added]],
            remove: [[removeOther('60')]],
            tail: [[addInstance(61)]],
            dropDeleter: [[removeInstance(60)]],
            deleteTwice: (batch) => (host) => {
              fixed.push(
                applyFixedBatch(
                  host,
                  [removeOther('60'), added, removeOther('60')],
                  batch,
                  stampKeys,
                ),
              )
            },
            addTwice: (batch) => (host) => {
              fixed.push(
                applyFixedBatch(
                  host,
                  [added, removeOther('60'), structuredClone(added)],
                  batch,
                  stampKeys,
                ),
              )
            },
            rootDeleteThenAddTwice: (batch) => (host) => {
              fixed.push(
                applyFixedBatch(
                  host,
                  [removeRoot, added, structuredClone(added)],
                  batch,
                  rootKeys,
                ),
              )
            },
            rootAddAroundDelete: (batch) => (host) => {
              fixed.push(
                applyFixedBatch(
                  host,
                  [added, removeRoot, structuredClone(added)],
                  batch,
                  rootKeys,
                ),
              )
            },
          }),
        ])
        let fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
        const sinks = (page: Page) =>
          page.evaluate((renumberedId) => {
            const graph = window.app!.canvas.graph!
            return graph.nodes
              .filter((n) => n.type === 'AgentLatentSink')
              .map((n) => ({
                pos: [Math.round(n.pos[0]), Math.round(n.pos[1])],
                stale: String(n.id) === String(renumberedId),
                fed: n.inputs[0]?.link != null,
              }))
              .sort(
                (a, b) =>
                  a.pos[1] - b.pos[1] || Number(a.stale) - Number(b.stale),
              )
          }, RENUMBERED_ID)
        const expectSinks = (value: unknown) =>
          Promise.all(
            fresh.tabs.map(({ page }) =>
              expect
                .poll(() => sinks(page), { timeout: 15_000 })
                .toEqual(value),
            ),
          )
        try {
          await expectSinks(layout(false))
          // A fixed batch arrives again: the tabs get its frame a second time,
          // and the host re-applies its exact ops, which changes nothing.
          const settled = doc.fullUpdate()
          const replays = replayBatches(doc, fixed, fresh.broadcast)
          expect(replays).toEqual(
            fixed.map(({ ops }) => ops.map(() => 'no-op')),
          )
          expect(doc.fullUpdate()).toEqual(settled)
          await expectSinks(layout(false))
          // Reopening both tabs on the same saved workflow pairs the same way,
          // and a later host edit binds to the sink that pairing chose.
          await fresh.close()
          fresh = await openTwoTabs(browser, agentFlagEnabled, doc, saved)
          await expectSinks(layout(false))
          fresh.broadcast(feedSink(doc, SINK_ID, 40))
          await expectSinks(layout(true))
          fresh = await reopenFromSave(fresh, savedFeed, {
            open: (reopened) =>
              openTwoTabs(browser, agentFlagEnabled, doc, reopened),
            renumberedId: RENUMBERED_ID,
            sinks,
            layout: layout(true),
            unrelated: UNRELATED,
          })
        } finally {
          await fresh.close()
        }
      })

    for (const mode of [
      'one stamp removed',
      'all stamps removed',
      'unstamped seeds',
    ])
      test(`three sinks with ${mode} keep their wires after reorder`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120000)
        const { host, saved } = wiredTriple(mode)
        const fresh = await openTwoTabs(browser, agentFlagEnabled, host, saved)
        const a = Math.round(record(11).pos[1])
        const y = Math.round(UPPER_POS[1])
        const check = async (...pairs: number[][]) => {
          const feeds = pairs
            .map(([i, l]) => [y, a + i * 500, l])
            .sort((x, z) => x[1] - z[1] || x[2] - z[2])
          const expected = { sinks: 3, sinkLinks: 3, feeds }
          await expect
            .poll(() => Promise.all(fresh.tabs.map((t) => sinkFeeds(t.page))), {
              timeout: 15000,
            })
            .toEqual([expected, expected])
        }
        try {
          await check([0, 40], [1, 41], [2, 42])
          // Each replacement must retire only its own original link.
          fresh.broadcast(host.apply([connectLatent(43, 30, UPPER_ID)]))
          await check([1, 43], [1, 41], [2, 42])
          fresh.broadcast(host.apply([connectLatent(44, 31, LOWER_ID)]))
          await check([1, 43], [2, 44], [2, 42])
          fresh.broadcast(host.apply([connectLatent(45, 11, 15)]))
          await check([1, 43], [2, 44], [0, 45])
        } finally {
          await fresh.close()
        }
      })
    // Minimizes the unstamped-seed drop: the first host edit after reopen.
    for (const shape of [
      { count: 1, unique: false, collide: true, reorder: false },
      { count: 2, unique: false, collide: true, reorder: false },
      { count: 2, unique: true, collide: true, reorder: false },
      { count: 2, unique: false, collide: false, reorder: false },
      { count: 2, unique: true, collide: true, reorder: true },
      { count: 3, unique: false, collide: true, reorder: false },
      { count: 3, unique: true, collide: true, reorder: false },
      { count: 3, unique: false, collide: true, reorder: true },
      { count: 3, unique: true, collide: true, reorder: true },
    ])
      test(`seed sinks ${JSON.stringify(shape)} take the first rewire`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120000)
        const { host, saved, sinkIds, samplerIds } = seedSinks(shape)
        const fresh = await openTwoTabs(browser, agentFlagEnabled, host, saved)
        const a = Math.round(record(11).pos[1])
        const y = Math.round(UPPER_POS[1])
        const feeds = (links: number[], from: number[]) =>
          links
            .map((l, i) => [
              y + (shape.unique ? 220 * i : 0),
              a + from[i] * 500,
              l,
            ])
            .sort((p, q) => p[0] - q[0] || p[1] - q[1] || p[2] - q[2])
        const check = async (links: number[], from: number[]) => {
          const n = sinkIds.length
          const want = { sinks: n, sinkLinks: n, feeds: feeds(links, from) }
          try {
            await expect
              .poll(
                () => Promise.all(fresh.tabs.map((t) => sinkFeeds(t.page))),
                {
                  timeout: 15000,
                },
              )
              .toEqual([want, want])
          } catch (error) {
            const dumps = await Promise.all(
              fresh.tabs.map((t) => sinkDump(t.page)),
            )
            const held = fresh.sockets.map((k) =>
              k.heldClientOps().map((o) => JSON.stringify(o)),
            )
            throw new Error(
              `${dumps.join(' | ')}\nheld=${JSON.stringify(held)}\nlogs=${fresh.reports.join('\n')}\n${String(error)}`,
              { cause: error },
            )
          }
        }
        const initialLinks = sinkIds.map((_, i) => 40 + i)
        const initialFrom = sinkIds.map((_, i) => i)
        try {
          await check(initialLinks, initialFrom)
          // Rewire the first sink to the last sampler (or detach-and-rewire
          // to the same sampler when there is only one).
          const to = samplerIds.length - 1
          fresh.broadcast(
            host.apply([connectLatent(50, samplerIds[to], sinkIds[0])]),
          )
          await check(
            [50, ...initialLinks.slice(1)],
            [to, ...initialFrom.slice(1)],
          )
        } finally {
          await fresh.close()
        }
      })

    // Two unfed seed sinks at one position, both renumbered on load: nothing
    // tells them apart, so the rewire must not pick one.
    test('indistinguishable seed sinks leave the first rewire unresolved', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const { host, saved, sinkIds, samplerIds } = seedSinks({
        count: 2,
        unique: false,
        collide: true,
        reorder: false,
        wired: false,
      })
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host, saved)
      const y = Math.round(UPPER_POS[1])
      const unfed = {
        sinks: 2,
        sinkLinks: 0,
        feeds: [
          [y, null, null],
          [y, null, null],
        ],
      }
      const poll = () => Promise.all(fresh.tabs.map((t) => sinkFeeds(t.page)))
      try {
        await expect.poll(poll, { timeout: 15000 }).toEqual([unfed, unfed])
        fresh.broadcast(
          host.apply([connectLatent(50, samplerIds[1], sinkIds[0])]),
        )
        await expect
          .poll(
            () =>
              [0, 1].map((tab) =>
                fresh.reports.some(
                  (r) =>
                    r.startsWith(`tab${tab}:`) &&
                    r.includes('agent_graph_link_unresolved') &&
                    r.includes('link 50'),
                ),
              ),
            { timeout: 15000 },
          )
          .toEqual([true, true])
        expect(await poll()).toEqual([unfed, unfed])
      } finally {
        await fresh.close()
      }
    })
  },
)
