import { readFile, writeFile } from 'node:fs/promises'

import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5026302160
// A reopened tab pairs document interiors with its live nodes. Matching
// counts and array position must not decide which node an edit lands on.
import type { HostDoc, HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_TWIN_TEXT,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
  agentSubgraphTwinPromptsWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { TestIds } from '@e2e/fixtures/selectors'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import enMessages from '@/locales/en/main.json' with { type: 'json' }
import { WAITING_EDIT_THRESHOLD_MS } from '@/workbench/extensions/agent/crdt/waitingEditTracker'
import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const seed = agentSubgraphTwinPromptsWorkflow()
const definition = seed.definitions.subgraphs[0]
const record = (id: number) => {
  const node = definition.nodes.find((n) => n.id === id)
  if (!node) throw new Error(`Missing interior ${id}`)
  return node
}
const FIRST_POS = record(10).pos
const SECOND_POS = record(12).pos
const REPLACEMENT_POS: [number, number] = [1300, 900]

interface Prompt {
  pos: [number, number]
  text: unknown
  feedsPositive: boolean
}

/** Every CLIPTextEncode in the open subgraph, by position. */
function prompts(page: Page): Promise<Prompt[]> {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph!
    const sampler = graph.nodes.find((n) => n.type === 'KSampler')
    const positive = sampler?.inputs.find((i) => i.name === 'positive')?.link
    const source =
      positive == null ? undefined : graph.links.get(positive)?.origin_id
    return graph.nodes
      .filter((n) => n.type === 'CLIPTextEncode')
      .map((n) => ({
        pos: [Math.round(n.pos[0]), Math.round(n.pos[1])] as [number, number],
        text: n.widgets?.find((w) => w.name === 'text')?.value,
        feedsPositive: source === n.id,
      }))
      .sort((a, b) => a.pos[1] - b.pos[1])
  })
}

/** The CLIPTextEncode texts in a workflow JSON's first definition, sorted. */
function promptTexts(json: unknown): string[] {
  const workflow = json as {
    definitions?: {
      subgraphs?: { nodes: { type?: string; widgets_values?: unknown }[] }[]
    }
  }
  const nodes = workflow.definitions?.subgraphs?.[0]?.nodes ?? []
  return nodes
    .filter((node) => node.type === 'CLIPTextEncode')
    .map((node) => String((node.widgets_values as unknown[] | undefined)?.[0]))
    .sort((a, b) => a.localeCompare(b))
}

/** Whether the canvas shows a subgraph rather than the root graph. */
function openGraphIsSubgraph(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const graph = window.app?.canvas.graph
    return !!graph && graph !== graph.rootGraph
  })
}

/** The CLIPTextEncode texts of every workflow draft payload in IndexedDB. */
async function draftPromptTexts(page: Page): Promise<unknown[][]> {
  const payloads = await page.evaluate(
    () =>
      new Promise<string[]>((resolve, reject) => {
        const request = indexedDB.open('comfy-workflow-drafts')
        request.onerror = () => reject(request.error)
        request.onsuccess = () => {
          const db = request.result
          if (!db.objectStoreNames.contains('payloads')) {
            db.close()
            resolve([])
            return
          }
          const all = db
            .transaction('payloads', 'readonly')
            .objectStore('payloads')
            .getAll()
          all.onerror = () => reject(all.error)
          all.onsuccess = () => {
            db.close()
            resolve(
              (all.result as { data?: unknown }[])
                .map((payload) => payload.data)
                .filter((data): data is string => typeof data === 'string'),
            )
          }
        }
      }),
  )
  return payloads.map((data) => promptTexts(JSON.parse(data)))
}

function at(pos: readonly number[], text: unknown, feedsPositive = false) {
  return {
    pos: [Math.round(pos[0]), Math.round(pos[1])],
    text,
    feedsPositive,
  }
}

function expectEveryTab(tabs: Tab[], expected: unknown): Promise<unknown> {
  return Promise.all(
    tabs.map(({ page }) =>
      expect.poll(() => prompts(page), { timeout: 15_000 }).toEqual(expected),
    ),
  )
}

interface Tab {
  page: Page
  nodes: VueNodeHelpers
}

async function openTwoTabs(
  /** Opens each tab's context under the test's network policy. */
  newContext: () => Promise<BrowserContext>,
  agentFlagEnabled: boolean,
  host: HostDoc,
  /** One workflow for both tabs, or each tab's own saved workflow. */
  saved: typeof seed | readonly [typeof seed, typeof seed] = seed,
  objectInfo = agentSubgraphNodeDefs,
  enterHost = true,
) {
  const perTab = Array.isArray(saved) ? saved : [saved, saved]
  const contexts = [await newContext(), await newContext()]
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
      objectInfo,
      beforeNavigate: async (page) => {
        await mockAgentTurnApi(page, {
          message_id: `25905557-0000-4000-8000-00000000000${index}`,
          thread_id: `25905557-0000-4000-8000-00000000001${index}`,
          workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
        })
        await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
      },
    })
    await loadSeedIntoActiveTab(page, perTab[index])
    const agentPanel = new AgentPanel(page)
    await agentPanel.open()
    await agentPanel.sendMessage('Edit inside the subgraph')
    await socket.waitForSubscribe()
    const nodes = new VueNodeHelpers(page)
    await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
    if (enterHost) await nodes.enterSubgraph(HOST_ID)
    tabs.push({ page, nodes })
  }
  return {
    tabs,
    sockets,
    broadcast,
    close: async () => {
      for (const context of contexts) await context.close()
    },
  }
}

function setText(host: HostDoc, nodeId: number, value: string): HostFrame {
  return host.apply([
    {
      op: 'set_widget',
      node_id: nodeId,
      widget: 'text',
      value,
      path: [HOST_ID, String(nodeId)],
      inner_widget: 'text',
    },
  ])
}

function addPrompt(id: number, pos: readonly number[], text: string) {
  const node = structuredClone(record(10))
  return {
    op: 'add_node' as const,
    path: [HOST_ID],
    node_id: id,
    class_type: 'CLIPTextEncode',
    pos: [pos[0], pos[1]],
    node: {
      ...node,
      id,
      pos: [pos[0], pos[1]],
      inputs: node.inputs.map((input) => ({ ...input, link: null })),
      outputs: node.outputs.map((output) => ({ ...output, links: [] })),
      widgets_values: [text],
    },
  }
}

/** The undo also reached the host, which stamps the restored prompt. */
function restoreFirstPrompt(host: HostDoc): void {
  host.apply([
    {
      op: 'delete_node',
      path: [HOST_ID],
      node_id: 10,
      removed_links: [10, 11],
    },
  ])
  host.apply([addPrompt(10, FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT)])
}

const PEER_LINK_ID = 30

/**
 * The seed with a boundary input or the second prompt feeding the sampler's positive input over
 * interior link 30, and a root link that also holds id 30, so LiteGraph
 * renumbers the interior link on load.
 */
interface MutableNode {
  id: number
  inputs: { name: string; link: number | null }[]
  outputs: { name?: string; type?: string; links: number[] | null }[]
}

interface MutableDefinition {
  outputs: MutableOutputSlot[]
  inputs: { name: string; linkIds: number[] }[]
  links: { id: number }[]
  nodes: MutableNode[]
  state: { lastLinkId: number }
}

interface MutableWorkflow {
  nodes: MutableNode[]
  links: unknown[]
  last_link_id: number
  definitions: { subgraphs: MutableDefinition[] }
}

function seedWithCollidingLinkId(boundary = false): typeof seed {
  const saved = structuredClone(seed)
  const workflow = saved as unknown as MutableWorkflow
  const inner = workflow.definitions.subgraphs[0]
  const byId = (nodes: MutableNode[], id: number) => {
    const node = nodes.find((n) => n.id === id)
    if (!node) throw new Error(`Missing node ${id}`)
    return node
  }
  const input = (node: MutableNode, name: string) => {
    const slot = node.inputs.find((i) => i.name === name)
    if (!slot) throw new Error(`Missing input ${name}`)
    return slot
  }
  const positive = inner.inputs.find((i) => i.name === 'positive')
  if (!positive) throw new Error('Missing positive subgraph input')
  if (boundary) {
    const link = inner.links.find((candidate) => candidate.id === 13)
    if (!link) throw new Error('Missing positive boundary link')
    link.id = PEER_LINK_ID
    positive.linkIds = [PEER_LINK_ID]
  } else {
    positive.linkIds = []
    inner.links = inner.links.filter((link) => link.id !== 13)
    inner.links.push({
      id: PEER_LINK_ID,
      origin_id: 12,
      origin_slot: 0,
      target_id: 11,
      target_slot: 1,
      type: 'CONDITIONING',
    } as { id: number })
    byId(inner.nodes, 12).outputs[0].links = [PEER_LINK_ID]
  }
  input(byId(inner.nodes, 11), 'positive').link = PEER_LINK_ID
  inner.state.lastLinkId = PEER_LINK_ID
  byId(workflow.nodes, 10).outputs[0].links = [PEER_LINK_ID]
  input(byId(workflow.nodes, AGENT_SUBGRAPH_HOST_ID), 'clip').link =
    PEER_LINK_ID
  workflow.links.push([PEER_LINK_ID, 10, 0, AGENT_SUBGRAPH_HOST_ID, 0, 'CLIP'])
  workflow.last_link_id = PEER_LINK_ID
  return saved
}

/**
 * In every tab, whether the sampler's positive input is fed under a live
 * link id other than 30, and whether the root still feeds the host's CLIP.
 */
function expectEveryTabLinks(
  tabs: Tab[],
  expected: { renumbered: boolean; rootClipLinked: boolean },
): Promise<unknown> {
  return Promise.all(
    tabs.map(({ page }) =>
      expect
        .poll(
          async () => {
            const id = await positiveLinkId(page)
            return {
              renumbered: id !== null && id !== PEER_LINK_ID,
              rootClipLinked: await rootClipLinked(page),
            }
          },
          { timeout: 15_000 },
        )
        .toEqual(expected),
    ),
  )
}

/**
 * The definition of `saved` after a peer removed interior link 30, as a
 * whole-definition replacement delivers it.
 */
function withoutPeerLink(saved: typeof seed): ExportedSubgraph {
  const replaced = structuredClone(saved.definitions.subgraphs[0])
  const inner = replaced as unknown as MutableDefinition
  for (const input of [...inner.inputs, ...inner.outputs])
    input.linkIds = input.linkIds.filter((id) => id !== PEER_LINK_ID)
  inner.links = inner.links.filter((link) => link.id !== PEER_LINK_ID)
  for (const node of inner.nodes) {
    for (const input of node.inputs)
      if (input.link === PEER_LINK_ID) input.link = null
    for (const output of node.outputs)
      output.links = output.links?.filter((id) => id !== PEER_LINK_ID) ?? null
  }
  return replaced as unknown as ExportedSubgraph
}

/**
 * The seed's definition after a peer deleted unlinked interior `id`, as a
 * whole-definition replacement delivers it.
 */
function withoutInterior(id: number): ExportedSubgraph {
  const replaced = structuredClone(definition)
  replaced.nodes = replaced.nodes.filter((node) => node.id !== id)
  return replaced as unknown as ExportedSubgraph
}

/**
 * The seed's definition after a peer added unlinked prompt `id` at `pos`, as a
 * whole-definition replacement delivers it: a fresh mint with no order stamps.
 */
function withAddedPrompt(
  id: number,
  pos: readonly number[],
  text: string,
): ExportedSubgraph {
  const replaced = structuredClone(definition)
  const second = replaced.nodes.find((node) => node.id === 12)
  if (!second) throw new Error('Missing interior 12')
  replaced.nodes.push({
    ...structuredClone(second),
    id,
    pos: [pos[0], pos[1]],
    widgets_values: [text],
  })
  return replaced as unknown as ExportedSubgraph
}

/** The seed's definition after a peer moved interior `id` to `pos`. */
function withMovedInterior(
  id: number,
  pos: readonly number[],
): ExportedSubgraph {
  const replaced = structuredClone(definition)
  const node = replaced.nodes.find((n) => n.id === id)
  if (!node) throw new Error(`Missing interior ${id}`)
  node.pos = [pos[0], pos[1]]
  return replaced as unknown as ExportedSubgraph
}

/** The live id of the subgraph link feeding the sampler's positive input. */
function positiveLinkId(page: Page): Promise<number | null> {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph!
    const sampler = graph.nodes.find((n) => n.type === 'KSampler')
    const id = sampler?.inputs.find((i) => i.name === 'positive')?.link
    return id == null ? null : Number(id)
  })
}

/** Whether the root graph still feeds the subgraph host's CLIP input. */
function rootClipLinked(page: Page): Promise<boolean> {
  return page.evaluate((hostId) => {
    const root = window.app!.canvas.graph!.rootGraph
    const link = root.nodes
      .find((n) => String(n.id) === String(hostId))
      ?.inputs.find((i) => i.name === 'clip')?.link
    return link != null && root.links.get(link) !== undefined
  }, AGENT_SUBGRAPH_HOST_ID)
}

interface MutableOutputSlot {
  id: string
  name: string
  type: string
  linkIds: number[]
  pos: [number, number]
}

function seedWithCollidingOutputLinkId(): typeof seed {
  const saved = structuredClone(seed)
  const workflow = saved as unknown as MutableWorkflow
  const inner = workflow.definitions.subgraphs[0]
  const byId = (nodes: MutableNode[], id: number) => {
    const node = nodes.find((n) => n.id === id)
    if (!node) throw new Error(`Missing node ${id}`)
    return node
  }
  inner.outputs = [
    {
      id: '9bd488b9-e907-4c95-a7a4-85c5597a8790',
      name: 'LATENT',
      type: 'LATENT',
      linkIds: [PEER_LINK_ID],
      pos: [1141, 389],
    },
  ]
  inner.links.push({
    id: PEER_LINK_ID,
    origin_id: 11,
    origin_slot: 0,
    target_id: -20,
    target_slot: 0,
    type: 'LATENT',
  } as { id: number })
  byId(inner.nodes, 11).outputs[0].links = [PEER_LINK_ID]
  inner.state.lastLinkId = PEER_LINK_ID
  const hostNode = byId(workflow.nodes, AGENT_SUBGRAPH_HOST_ID)
  hostNode.outputs = [{ name: 'LATENT', type: 'LATENT', links: null }]
  byId(workflow.nodes, 10).outputs[0].links = [PEER_LINK_ID]
  const clip = hostNode.inputs.find((i) => i.name === 'clip')
  if (!clip) throw new Error('Missing host clip input')
  clip.link = PEER_LINK_ID
  workflow.links.push([PEER_LINK_ID, 10, 0, AGENT_SUBGRAPH_HOST_ID, 0, 'CLIP'])
  workflow.last_link_id = PEER_LINK_ID
  return saved
}

const SUBGRAPH_OUTPUT_NODE_ID = -20

interface OutputWires {
  source: number[]
  boundary: number[]
  wires: number[]
  rootClip: number | null
}

function outputWires(page: Page, slot = 0): Promise<OutputWires> {
  return page.evaluate(
    ({ hostId, outputNodeId, slot }) => {
      const graph = window.app!.canvas.graph! as Subgraph
      const sampler = graph.nodes.find((n) => n.type === 'KSampler')!
      const root = graph.rootGraph
      const host = root.nodes.find((n) => String(n.id) === String(hostId))
      const clipId = host?.inputs.find((i) => i.name === 'clip')?.link
      const clip = clipId == null ? undefined : root.links.get(clipId)
      const feedsHostClip =
        clip !== undefined &&
        String(clip.origin_id) === '10' &&
        clip.origin_slot === 0 &&
        String(clip.target_id) === String(hostId) &&
        clip.target_slot === 0
      return {
        source: (sampler.outputs[0].links ?? []).map(Number),
        boundary: graph.outputs[slot].linkIds.map(Number),
        wires: [...graph.links.values()]
          .filter(
            (link) =>
              String(link.origin_id) === String(sampler.id) &&
              link.origin_slot === 0 &&
              String(link.target_id) === String(outputNodeId) &&
              link.target_slot === slot,
          )
          .map((link) => Number(link.id)),
        rootClip: feedsHostClip ? Number(clip.id) : null,
      }
    },
    {
      hostId: AGENT_SUBGRAPH_HOST_ID,
      outputNodeId: SUBGRAPH_OUTPUT_NODE_ID,
      slot,
    },
  )
}

const BOUNDARY_OUTPUT_CONNECTED = {
  wireCount: 1,
  sourceMatches: true,
  boundaryMatches: true,
  avoidsRootLinkId: true,
  rootClip: PEER_LINK_ID,
}

async function boundaryOutputConnection(page: Page, slot = 0) {
  const { source, boundary, wires, rootClip } = await outputWires(page, slot)
  const sameIds = (ids: number[]) => ids.join() === wires.join()
  return {
    wireCount: wires.length,
    sourceMatches: sameIds(source),
    boundaryMatches: sameIds(boundary),
    avoidsRootLinkId: wires.length === 1 && wires[0] !== PEER_LINK_ID,
    rootClip,
  }
}

function expectBoundaryOutputConnected(tabs: Tab[]): Promise<unknown> {
  return Promise.all(
    tabs.map(({ page }) =>
      expect
        .poll(() => boundaryOutputConnection(page), { timeout: 15_000 })
        .toEqual(BOUNDARY_OUTPUT_CONNECTED),
    ),
  )
}

function connectBoundaryOutput(page: Page): Promise<void> {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph! as Subgraph
    const sampler = graph.nodes.find((n) => n.type === 'KSampler')!
    graph.outputs[0].connect(sampler.outputs[0], sampler)
  })
}

function nextRenderedFrame(page: Page): Promise<void> {
  return page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
}

// Two boundary outputs fed by one sampler fan-out. Output `first` uses the
// colliding id 30 and is the one a peer deletes; output `second` is retained
// and feeds two root samplers. Source: #26043 head f9e3d165fe.
const RETAINED_LINK_ID = 31
const ROOT_FANOUT_IDS = [40, 41]
const FIRST_OUTPUT_ID = '9bd488b9-e907-4c95-a7a4-85c5597a8791'
const SECOND_OUTPUT_ID = '9bd488b9-e907-4c95-a7a4-85c5597a8792'

interface SlotState {
  /** Live boundary output linkIds, by output id, so slot order is free. */
  outputLinkIds: Record<string, number[]>
  /** linkIds on either boundary that name no live interior link. */
  dangling: number[]
  /** Output ids the interior sampler's LATENT feeds. */
  samplerTargets: string[]
  /** Root consumers of the host's `second` output, by node id. */
  rootFanOut: number[]
  rootClip: boolean
}

function seedWithTwoOutputsAndFanOut(): typeof seed {
  const saved = structuredClone(seed)
  const workflow = saved as unknown as MutableWorkflow & {
    nodes: (MutableNode & Record<string, unknown>)[]
  }
  const inner = workflow.definitions.subgraphs[0] as MutableDefinition & {
    outputs: MutableOutputSlot[]
  }
  const byId = <T extends MutableNode>(nodes: T[], id: number) => {
    const node = nodes.find((n) => n.id === id)
    if (!node) throw new Error(`Missing node ${id}`)
    return node
  }
  inner.outputs = [
    {
      id: FIRST_OUTPUT_ID,
      name: 'first',
      type: 'LATENT',
      linkIds: [PEER_LINK_ID],
      pos: [1141, 389],
    },
    {
      id: SECOND_OUTPUT_ID,
      name: 'second',
      type: 'LATENT',
      linkIds: [RETAINED_LINK_ID],
      pos: [1141, 409],
    },
  ]
  for (const [id, slot] of [
    [PEER_LINK_ID, 0],
    [RETAINED_LINK_ID, 1],
  ])
    inner.links.push({
      id,
      origin_id: 11,
      origin_slot: 0,
      target_id: -20,
      target_slot: slot,
      type: 'LATENT',
    } as { id: number })
  const interiorSampler = byId(inner.nodes, 11)
  interiorSampler.outputs[0].links = [PEER_LINK_ID, RETAINED_LINK_ID]
  inner.state.lastLinkId = RETAINED_LINK_ID
  const hostNode = byId(workflow.nodes, AGENT_SUBGRAPH_HOST_ID)
  hostNode.outputs = [
    { name: 'first', type: 'LATENT', links: null },
    { name: 'second', type: 'LATENT', links: [...ROOT_FANOUT_IDS] },
  ] as never
  for (const [index, linkId] of ROOT_FANOUT_IDS.entries()) {
    const id = 20 + index
    const node = structuredClone(interiorSampler) as unknown as MutableNode &
      Record<string, unknown>
    node.id = id
    node.pos = [900, 100 + index * 300]
    node.inputs = node.inputs.map((i) => ({
      ...i,
      link: i.name === 'latent_image' ? linkId : null,
    }))
    node.outputs = node.outputs.map((o) => ({ ...o, links: [] }))
    workflow.nodes.push(node)
    workflow.links.push([linkId, AGENT_SUBGRAPH_HOST_ID, 1, id, 3, 'LATENT'])
  }
  byId(workflow.nodes, 10).outputs[0].links = [PEER_LINK_ID]
  const clip = hostNode.inputs.find((i) => i.name === 'clip')
  if (!clip) throw new Error('Missing host clip input')
  clip.link = PEER_LINK_ID
  workflow.links.push([PEER_LINK_ID, 10, 0, AGENT_SUBGRAPH_HOST_ID, 0, 'CLIP'])
  workflow.last_link_id = Math.max(...ROOT_FANOUT_IDS)
  ;(workflow as unknown as { last_node_id: number }).last_node_id = 21
  return saved
}

/** The fields of a replacement definition a peer reshapes. */
interface ReshapedDefinition {
  outputs: { name: string }[]
  links: { id: number; target_slot: number }[]
}

/** Make the sampler's connection callback throw, as a faulty extension would. */
function breakSamplerConnectionsChange(): void {
  const subgraph = [...window.app!.rootGraph.subgraphs.values()][0]
  const sampler = subgraph.nodes.find((n) => n.type === 'KSampler')!
  sampler.onConnectionsChange = () => {
    throw new Error('extension connection callback failed')
  }
}

function slotState(page: Page): Promise<SlotState> {
  return page.evaluate((hostId) => {
    const root = window.app!.rootGraph
    const host = root.nodes.find((n) => String(n.id) === String(hostId))!
    const subgraph = [...root.subgraphs.values()][0]
    const sampler = subgraph.nodes.find((n) => n.type === 'KSampler')!
    const boundaryIds = [
      ...subgraph.inputs.flatMap((s) => s.linkIds),
      ...subgraph.outputs.flatMap((s) => s.linkIds),
    ]
    const second = host.outputs[1]?.links ?? []
    const clip = host.inputs.find((i) => i.name === 'clip')?.link
    return {
      outputLinkIds: Object.fromEntries(
        subgraph.outputs.map((s) => [s.id, s.linkIds.map(Number)]),
      ),
      dangling: boundaryIds.filter((id) => !subgraph.links.get(id)).map(Number),
      samplerTargets: [...subgraph.links.values()]
        .filter((l) => l.origin_id === sampler.id && l.origin_slot === 0)
        .map((l) =>
          String(l.target_id) === '-20'
            ? subgraph.outputs[l.target_slot].id
            : `${l.target_id}:${l.target_slot}`,
        )
        .sort((a, b) => a.localeCompare(b)),
      rootFanOut: second
        .map((id) => root.links.get(id))
        .filter((l) => l !== undefined && l.origin_slot === 1)
        .map((l) => Number(l!.target_id))
        .sort((a, b) => a - b),
      rootClip: clip != null && root.links.get(clip) !== undefined,
    }
  }, AGENT_SUBGRAPH_HOST_ID)
}

interface OutputDefinition {
  outputs: MutableOutputSlot[]
  links: {
    id: number
    origin_id: number
    target_id: number
    target_slot: number
  }[]
  nodes: MutableNode[]
}

/**
 * The definition after a peer dropped output link 30 and then reused key 30
 * for the sampler's link into `second`, in place of link 31.
 */
function withReusedKeyOnSecond(saved: typeof seed): ExportedSubgraph {
  const next = structuredClone(
    withoutPeerLink(saved),
  ) as unknown as OutputDefinition
  const retained = next.links.find((l) => l.id === RETAINED_LINK_ID)
  const sampler = next.nodes.find((n) => n.id === 11)
  if (!retained || !sampler) throw new Error('Missing retained output link')
  retained.id = PEER_LINK_ID
  next.outputs[1].linkIds = [PEER_LINK_ID]
  sampler.outputs[0].links = [PEER_LINK_ID]
  return next as unknown as ExportedSubgraph
}

/** `definition` with no link into the boundary outputs. */
function withoutOutputLinks(definition: ExportedSubgraph): ExportedSubgraph {
  const next = structuredClone(definition) as unknown as OutputDefinition
  next.links = next.links.filter((l) => l.target_id !== -20)
  for (const output of next.outputs) output.linkIds = []
  const sampler = next.nodes.find((n) => n.id === 11)
  if (!sampler) throw new Error('Missing interior sampler')
  sampler.outputs[0].links = []
  return next as unknown as ExportedSubgraph
}

/** Saves the active workflow in `page` and returns the JSON it posted. */
async function saveAndCapture(page: Page, name: string): Promise<typeof seed> {
  const request = page.waitForRequest(
    (r) =>
      r.method() === 'POST' &&
      decodeURIComponent(r.url()).includes('/userdata/workflows/'),
  )
  await new Topbar(page).saveWorkflow(name)
  return (await request).postDataJSON() as typeof seed
}

/** Each persisted boundary output's interior sources, by output name. */
function persistedSinks(workflow: typeof seed) {
  const def = workflow.definitions.subgraphs.find(
    (d) => d.id === definition.id,
  ) as unknown as OutputDefinition
  const byId = new Map(def.links.map((l) => [l.id, l]))
  // Load renumbers interior node ids, so name each source by its type.
  const types = new Map(
    def.nodes.map((n) => [n.id, (n as unknown as { type: string }).type]),
  )
  return {
    outputs: Object.fromEntries(
      def.outputs.map((o) => [
        o.name,
        o.linkIds.map((id) => {
          const link = byId.get(id)
          return link && [types.get(link.origin_id), link.target_slot]
        }),
      ]),
    ),
    boundaryLinks: def.links.filter((l) => l.target_id === -20).length,
  }
}

// One interior origin with two distinct output slots: pair slot 0 feeds
// boundary output `first` over colliding link 30, pair slot 1 feeds `second`
// over link 31.
const PAIR_TYPE = 'AgentLatentPair'
const PAIR_ID = 13
const pairNodeDefs: typeof agentSubgraphNodeDefs = {
  ...agentSubgraphNodeDefs,
  [PAIR_TYPE]: {
    name: PAIR_TYPE,
    display_name: 'Agent Latent Pair',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: false,
    input: { required: {} },
    output: ['LATENT', 'LATENT'],
    output_is_list: [false, false],
    output_name: ['a', 'b'],
  },
}

function seedWithPairOrigin(): typeof seed {
  const saved = seedWithTwoOutputsAndFanOut()
  const inner = saved.definitions
    .subgraphs[0] as unknown as MutableDefinition & {
    nodes: (MutableNode & Record<string, unknown>)[]
    state: { lastNodeId: number }
  }
  const sampler = inner.nodes.find((n) => n.id === 11)
  if (!sampler) throw new Error('Missing interior sampler')
  sampler.outputs[0].links = []
  const pair = structuredClone(sampler)
  Object.assign(pair, {
    id: PAIR_ID,
    type: PAIR_TYPE,
    pos: [600, 700],
    inputs: [],
    outputs: [
      { name: 'a', type: 'LATENT', links: [PEER_LINK_ID] },
      { name: 'b', type: 'LATENT', links: [RETAINED_LINK_ID] },
    ],
    widgets_values: [],
  })
  inner.nodes.push(pair)
  for (const link of inner.links as {
    id: number
    origin_id: number
    origin_slot: number
  }[]) {
    if (link.id === PEER_LINK_ID)
      Object.assign(link, { origin_id: PAIR_ID, origin_slot: 0 })
    if (link.id === RETAINED_LINK_ID)
      Object.assign(link, { origin_id: PAIR_ID, origin_slot: 1 })
  }
  inner.state.lastNodeId = Math.max(inner.state.lastNodeId, PAIR_ID)
  return saved
}

interface PairState {
  outputLinkIds: Record<string, number[]>
  dangling: number[]
  /** Boundary output ids each pair slot feeds, keyed by origin slot. */
  pairTargets: Record<string, string[]>
  rootFanOut: number[]
  rootClip: boolean
}

function pairState(page: Page): Promise<PairState> {
  return page.evaluate(
    ({ hostId, pairType }) => {
      const root = window.app!.rootGraph
      const host = root.nodes.find((n) => String(n.id) === String(hostId))!
      const subgraph = [...root.subgraphs.values()][0]
      const pair = subgraph.nodes.find((n) => n.type === pairType)!
      const boundaryIds = [
        ...subgraph.inputs.flatMap((s) => s.linkIds),
        ...subgraph.outputs.flatMap((s) => s.linkIds),
      ]
      const pairTargets: Record<string, string[]> = { 0: [], 1: [] }
      for (const link of subgraph.links.values()) {
        if (String(link.origin_id) !== String(pair.id)) continue
        if (!(link.origin_slot in pairTargets))
          pairTargets[link.origin_slot] = []
        pairTargets[link.origin_slot].push(
          String(link.target_id) === '-20'
            ? subgraph.outputs[link.target_slot].id
            : `${link.target_id}:${link.target_slot}`,
        )
      }
      for (const ids of Object.values(pairTargets)) ids.sort()
      const clip = host.inputs.find((i) => i.name === 'clip')?.link
      return {
        outputLinkIds: Object.fromEntries(
          subgraph.outputs.map((s) => [s.id, s.linkIds.map(Number)]),
        ),
        dangling: boundaryIds
          .filter((id) => !subgraph.links.get(id))
          .map(Number),
        pairTargets,
        rootFanOut: (host.outputs[1]?.links ?? [])
          .map((id) => root.links.get(id))
          .filter((l) => l !== undefined && l.origin_slot === 1)
          .map((l) => Number(l!.target_id))
          .sort((a, b) => a - b),
        rootClip: clip != null && root.links.get(clip) !== undefined,
      }
    },
    { hostId: AGENT_SUBGRAPH_HOST_ID, pairType: PAIR_TYPE },
  )
}

/** A saved definition's boundary output wires, named by output and origin. */
function persistedPairWires(workflow: typeof seed) {
  const def = workflow.definitions.subgraphs[0] as unknown as {
    outputs: MutableOutputSlot[]
    inputs: { linkIds: number[] }[]
    nodes: { id: number; type: string }[]
    links: {
      id: number
      origin_id: number
      origin_slot: number
      target_id: number
      target_slot: number
    }[]
  }
  const ids = def.links.map((l) => l.id)
  const types = new Map(def.nodes.map((n) => [n.id, n.type]))
  return {
    outputLinkIds: Object.fromEntries(
      def.outputs.map((o) => [o.id, o.linkIds]),
    ),
    wires: def.links
      .filter((l) => l.target_id === SUBGRAPH_OUTPUT_NODE_ID)
      .map((l) => ({
        id: l.id,
        output: def.outputs[l.target_slot]?.id,
        origin: types.get(l.origin_id),
        originSlot: l.origin_slot,
      }))
      .sort((a, b) => a.output.localeCompare(b.output)),
    dangling: [...def.inputs, ...def.outputs]
      .flatMap((s) => s.linkIds)
      .filter((id) => !ids.includes(id)),
    duplicateIds: ids.filter((id, i) => ids.indexOf(id) !== i),
  }
}

test.describe(
  'Agent subgraph interior identity across reopened tabs',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
    // Document IDs do not advance lastNodeId. The saved counter cannot
    // tell a held local deletion from an addition missed while offline.
    const olderId = 2 ** 41 + 50
    const laterId = 2 ** 41 + 51
    function addOlderAndRestoreSeed(host: HostDoc) {
      host.apply([addPrompt(olderId, REPLACEMENT_POS, 'older peer')])
      // The restored seed is newer than the older addition, but loading
      // the workflow remaps its ID because the root also owns ID 12.
      host.apply([
        { op: 'delete_node', path: [HOST_ID], node_id: 12, removed_links: [] },
      ])
      host.apply([addPrompt(12, SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT)])
    }

    test('reopening a renumbered canvas adds both unseen peer prompts once', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDocFor(seed)
      const original = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
      ]
      const live = await openTwoTabs(createContext, agentFlagEnabled, host)
      let saved: typeof seed
      try {
        await expectEveryTab(live.tabs, original)
        saved = await live.tabs[0].page.evaluate(
          ([seed]) => window.app!.graph.serialize() as unknown as typeof seed,
          [seed],
        )
      } finally {
        await live.close()
      }

      addOlderAndRestoreSeed(host)
      const later = [1300, 1300]
      host.apply([addPrompt(laterId, later, 'later peer')])
      const reopened = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        await expectEveryTab(reopened.tabs, [
          ...original,
          at(REPLACEMENT_POS, 'older peer'),
          at(later, 'later peer'),
        ])
      } finally {
        await reopened.close()
      }
    })

    // Save before delivery so both reopen paths use the offline snapshot.
    async function deliverDeletion(
      live: Awaited<ReturnType<typeof openTwoTabs>>,
      host: HostDoc,
      saved: typeof seed,
      original: ReturnType<typeof at>[],
    ) {
      const [socket] = live.sockets
      await expect
        .poll(() => socket.heldClientOps().map((op) => op.op))
        .toContain('delete_node')
      socket.releaseEveryHeldClientOp()
      await expectEveryTab(live.tabs, original)
      expect(promptTexts(host.projection())).toEqual(promptTexts(saved))
    }

    test('reopening a renumbered canvas keeps an acknowledged deletion and adds the later peer prompt once', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDocFor(seed)
      addOlderAndRestoreSeed(host)
      const original = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
      ]
      const before = [...original, at(REPLACEMENT_POS, 'older peer')]
      const live = await openTwoTabs(createContext, agentFlagEnabled, host)
      let saved: typeof seed
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        // The socket holds local operations, so the peer still has this prompt.
        await local.nodes.deleteNode(String(olderId))
        await expectEveryTab([local], original)
        await expectEveryTab([peer], before)
        saved = await local.page.evaluate(
          ([seed]) => window.app!.graph.serialize() as unknown as typeof seed,
          [seed],
        )

        await deliverDeletion(live, host, saved, original)
      } finally {
        await live.close()
      }

      const later = [1300, 1300]
      host.apply([addPrompt(laterId, later, 'later peer')])
      const reopened = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        await expectEveryTab(reopened.tabs, [
          ...original,
          at(later, 'later peer'),
        ])
      } finally {
        await reopened.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
    test('an export captured before acknowledgement keeps the deletion on import and reopen', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const host = agentSubgraphHostDocFor(seed)
      addOlderAndRestoreSeed(host)
      const original = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
      ]
      const before = [...original, at(REPLACEMENT_POS, 'older peer')]
      const texts = [AGENT_SUBGRAPH_INITIAL_TEXT, AGENT_SUBGRAPH_TWIN_TEXT]
      const live = await openTwoTabs(createContext, agentFlagEnabled, host)
      let saved: typeof seed
      let exported: typeof seed
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        await local.nodes.deleteNode(String(olderId))
        await expectEveryTab([local], original)
        await expectEveryTab([peer], before)
        saved = await local.page.evaluate(
          ([seed]) => window.app!.graph.serialize() as unknown as typeof seed,
          [seed],
        )
        exported = await local.page.evaluate(
          async ([seed]) =>
            (await window.app!.graphToPrompt())
              .workflow as unknown as typeof seed,
          [seed],
        )

        await deliverDeletion(live, host, saved, original)
      } finally {
        await live.close()
      }

      expect(promptTexts(saved)).toEqual(texts)
      expect(promptTexts(exported)).toEqual(texts)

      // Each host adds a distinct prompt absent from the file, so neither
      // canvas check can pass before that host's catch-up arrives.
      const later = [1300, 1300]
      const independent = agentSubgraphHostDocFor(exported)
      independent.apply([addPrompt(laterId, later, 'import peer')])
      const imported = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        independent,
        exported,
      )
      try {
        await expectEveryTab(imported.tabs, [
          ...original,
          at(later, 'import peer'),
        ])
      } finally {
        await imported.close()
      }

      host.apply([addPrompt(laterId, later, 'reopen peer')])
      const reopened = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        exported,
      )
      try {
        await expectEveryTab(reopened.tabs, [
          ...original,
          at(later, 'reopen peer'),
        ])
      } finally {
        await reopened.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
    // A deletion the host never received, then a reload of the same tab.
    // Offline the IndexedDB draft decides the canvas; once the tab reattaches
    // it must resend the deletion rather than accept the host's catch-up.
    test('a reloaded tab resends a held deletion when it reattaches', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const host = agentSubgraphHostDocFor(seed)
      addOlderAndRestoreSeed(host)
      const original = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
      ]
      const before = [...original, at(REPLACEMENT_POS, 'older peer')]
      const texts = [AGENT_SUBGRAPH_INITIAL_TEXT, AGENT_SUBGRAPH_TWIN_TEXT]
      const live = await openTwoTabs(createContext, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        await local.nodes.deleteNode(String(olderId))
        await expectEveryTab([local], original)
        await expectEveryTab([peer], before)
        await expect
          .poll(() => draftPromptTexts(local.page), { timeout: 15_000 })
          .toContainEqual(texts)
        const [held] = socket.heldClientOps()
        expect(held).toMatchObject({ op: 'delete_node' })
        const subscribesBefore = socket.subscribeCount()

        // Offline reload: the batch the socket held never reached the host.
        await socket.beginAgentOutage()
        socket.dropHeldClientOps()
        await local.page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(local.page)
        await expect
          .poll(() => openGraphIsSubgraph(local.page), { timeout: 30_000 })
          .toBe(true)
        await expectEveryTab([local], original)

        const connectionsBefore = socket.connectionCount()
        socket.endAgentOutage()
        await expect
          .poll(() => socket.connectionCount(), { timeout: 60_000 })
          .toBeGreaterThan(connectionsBefore)
        const panel = new AgentPanel(local.page)
        await panel.open()
        const composer = local.page.getByRole('textbox', {
          name: 'Describe what you want to create',
        })
        const send = local.page.getByRole('button', { name: 'Send' })
        // The pre-reload thread stays in restoration under this harness, so
        // a new chat follows the visible workflow instead.
        await local.page.getByRole('button', { name: 'New chat' }).click()
        await expect(async () => {
          await composer.fill('Edit inside the subgraph again')
          await expect(send).toBeEnabled({ timeout: 2_000 })
        }).toPass({ timeout: 30_000 })
        await send.click()
        await expect
          .poll(() => socket.subscribeCount(), { timeout: 30_000 })
          .toBeGreaterThan(subscribesBefore)

        // The reattached tab resends the deletion under its original op_id.
        await expect
          .poll(() => socket.heldClientOps().map((op) => op.op_id), {
            timeout: 30_000,
          })
          .toContain(held.op_id)
        socket.releaseEveryHeldClientOp()
        await expectEveryTab([local, peer], original)
        expect(promptTexts(host.projection())).toEqual(texts)
        await expect
          .poll(async () => (await draftPromptTexts(local.page)).flat(), {
            timeout: 15_000,
          })
          .not.toContain('older peer')
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062429273
    // The reloaded page finds its held deletion stored without a stamp. It
    // must refuse that entry instead of throwing while it confirms the
    // subscription, and the next edit still reaches the host and the peer.
    test('a reloaded tab with a stamp-less held deletion still sends its next edit', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const host = agentSubgraphHostDocFor(seed)
      addOlderAndRestoreSeed(host)
      const original = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
      ]
      const before = [...original, at(REPLACEMENT_POS, 'older peer')]
      const live = await openTwoTabs(createContext, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        await local.nodes.deleteNode(String(olderId))
        await expectEveryTab([local], original)
        const [held] = socket.heldClientOps()
        expect(held).toMatchObject({ op: 'delete_node' })
        const subscribesBefore = socket.subscribeCount()

        // Synthetic corruption: whatever the last page stored loses its stamps.
        await local.page.context().addInitScript(() => {
          const key = 'Comfy.Agent.HeldHumanOps'
          const stored = JSON.parse(sessionStorage.getItem(key) ?? '{}')
          for (const entries of Object.values<
            {
              ops: Record<string, unknown>[]
            }[]
          >(stored))
            for (const entry of entries)
              for (const op of entry.ops) delete op.stamp
          sessionStorage.setItem(key, JSON.stringify(stored))
        })
        const pageErrors: string[] = []
        local.page.on('pageerror', (error) => pageErrors.push(error.message))
        await socket.beginAgentOutage()
        socket.dropHeldClientOps()
        await local.page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(local.page)
        await expect
          .poll(() => openGraphIsSubgraph(local.page), { timeout: 30_000 })
          .toBe(true)

        const connectionsBefore = socket.connectionCount()
        socket.endAgentOutage()
        await expect
          .poll(() => socket.connectionCount(), { timeout: 60_000 })
          .toBeGreaterThan(connectionsBefore)
        const panel = new AgentPanel(local.page)
        await panel.open()
        const composer = local.page.getByRole('textbox', {
          name: 'Describe what you want to create',
        })
        const send = local.page.getByRole('button', { name: 'Send' })
        await local.page.getByRole('button', { name: 'New chat' }).click()
        await expect(async () => {
          await composer.fill('Edit inside the subgraph again')
          await expect(send).toBeEnabled({ timeout: 2_000 })
        }).toPass({ timeout: 30_000 })
        await send.click()
        await expect
          .poll(() => socket.subscribeCount(), { timeout: 30_000 })
          .toBeGreaterThan(subscribesBefore)

        // The refused entry is not resent; the host's catch-up decides.
        await expectEveryTab([local], before)
        expect(pageErrors).toEqual([])
        expect(socket.heldClientOps().map((op) => op.op_id)).not.toContain(
          held.op_id,
        )
        await panel.close()
        await local.nodes.deleteNode(String(olderId))
        await expect
          .poll(() => socket.heldClientOps().map((op) => op.op), {
            timeout: 30_000,
          })
          .toContain('delete_node')
        socket.releaseEveryHeldClientOp()
        await expectEveryTab([local, peer], original)
        expect(promptTexts(host.projection())).toEqual([
          AGENT_SUBGRAPH_INITIAL_TEXT,
          AGENT_SUBGRAPH_TWIN_TEXT,
        ])
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261798
    test('dropping a nested definition preserves its sibling and local additions', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const saved = structuredClone(seed)
      const sibling = {
        ...structuredClone(definition),
        id: '53000000-0000-4000-8000-000000000002',
      }
      saved.definitions.subgraphs.push(sibling)
      const outer = {
        ...structuredClone(definition),
        id: '53000000-0000-4000-8000-000000000003',
        nodes: [],
        links: [],
      }
      const nested = (children: (typeof definition)[]) => ({
        ...outer,
        definitions: { subgraphs: children },
      })
      const host = agentSubgraphHostDocFor({
        ...seed,
        definitions: { subgraphs: [nested([definition, sibling])] },
      })
      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        await Promise.all(
          fresh.tabs.map(({ page }) =>
            page.evaluate(() => {
              const graph = window.app!.canvas.graph!
              const local = graph.nodes
                .find((n) => n.type === 'CLIPTextEncode')!
                .clone()!
              local.title = 'Local prompt'
              graph.add(local)
            }),
          ),
        )
        const contents = (page: Page) =>
          page.evaluate((id) => {
            const graph = window.app!.canvas.graph!
            const other = graph.rootGraph.subgraphs.get(id)!
            return {
              active: graph.nodes.map((n) => n.title),
              links: graph.links.size,
              sibling: other.nodes.map((n) => n.type).sort(),
              siblingLinks: other.links.size,
            }
          }, sibling.id)
        const before = await Promise.all(
          fresh.tabs.map(({ page }) => contents(page)),
        )
        const types = definition.nodes.map((n) => n.type).sort()
        expect(before.map((state) => state.sibling)).toEqual([types, types])
        expect(before.map((state) => state.active.length)).toEqual([
          definition.nodes.length + 1,
          definition.nodes.length + 1,
        ])
        expect(
          Math.min(...before.map((state) => state.siblingLinks)),
        ).toBeGreaterThan(0)
        fresh.broadcast(
          host.seedDefinition(nested([sibling]) as unknown as ExportedSubgraph),
        )
        await Promise.all(
          fresh.tabs.map(({ page }, index) =>
            expect
              .poll(() => contents(page), { timeout: 15000 })
              .toEqual({
                ...before[index],
                active: ['Local prompt'],
                links: 0,
              }),
          ),
        )
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261764
    test('remapped prompts retain their edits with identical text', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const saved = structuredClone(seed)
      const second = saved.definitions.subgraphs[0].nodes.find(
        (n) => n.id === 12,
      )!
      second.widgets_values = structuredClone(record(10).widgets_values)
      const host = agentSubgraphHostDocFor(saved)
      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        fresh.broadcast(setText(host, 12, 'edited second'))
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, 'edited second'),
        ])
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261771
    test('remapped prompts retain their edits with a peer ID collision', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = agentSubgraphHostDocFor(seed)
      // Load remaps sampler 11 to 13 and the first prompt 10 to 14.
      host.apply([addPrompt(14, REPLACEMENT_POS, 'peer')])
      const fresh = await openTwoTabs(createContext, agentFlagEnabled, host)
      try {
        fresh.broadcast(setText(host, 12, 'edited second'))
        fresh.broadcast(setText(host, 14, 'edited peer'))
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, 'edited second'),
          at(REPLACEMENT_POS, 'edited peer'),
        ])
      } finally {
        await fresh.close()
      }
    })

    for (const { label, prepare } of [
      { label: '', prepare: (_host: HostDoc) => {} },
      { label: ' when the document restored it', prepare: restoreFirstPrompt },
    ])
      test(`an undo that re-appends one of two same-type prompts keeps later edits on the intended prompt${label}`, async ({
        createContext,
        agentFlagEnabled,
      }) => {
        test.setTimeout(90000)
        const host = agentSubgraphHostDocFor(seed)
        prepare(host)
        // An undo re-appends the restored prompt at the end of the live node
        // list, and autosave keeps that order. The document order is unchanged.
        const saved = structuredClone(seed)
        const nodes = saved.definitions.subgraphs[0].nodes
        nodes.push(...nodes.splice(1, 1))
        expect(nodes.map((n) => n.id)).toEqual([11, 12, 10])
        const fresh = await openTwoTabs(
          createContext,
          agentFlagEnabled,
          host,
          saved,
        )
        try {
          fresh.broadcast(setText(host, 12, 'edited second prompt'))
          await expectEveryTab(fresh.tabs, [
            at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
            at(SECOND_POS, 'edited second prompt'),
          ])
        } finally {
          await fresh.close()
        }
      })

    /** A peer added a same-type prompt fed into the sampler and deleted the second prompt. */
    function hostWithPeerReplacement(): HostDoc {
      const host = agentSubgraphHostDocFor(seed)
      host.apply([
        addPrompt(50, REPLACEMENT_POS, 'replacement prompt'),
        {
          op: 'connect',
          path: [HOST_ID],
          link_id: 30,
          from_node: 50,
          from_slot: 0,
          to_node: 11,
          to_slot: 1,
          link_type: 'CONDITIONING',
        },
        { op: 'delete_node', path: [HOST_ID], node_id: 12, removed_links: [] },
      ])
      return host
    }

    test('a peer replacement of the same type keeps its own links and widget values', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = hostWithPeerReplacement()
      const fresh = await openTwoTabs(createContext, agentFlagEnabled, host)
      try {
        // Whether the deleted second prompt is gone is the separate known gap below.
        const expected = (text: string) =>
          expect.arrayContaining([
            at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
            at(REPLACEMENT_POS, text, true),
          ])
        await expectEveryTab(fresh.tabs, expected('replacement prompt'))
        fresh.broadcast(setText(host, 50, 'edited replacement'))
        await expectEveryTab(fresh.tabs, expected('edited replacement'))
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261817
    // Known gap: a saved canvas still holds the prompt the peer deleted before
    // the reopen. Removing a node absent from the document needs a durable
    // seed mapping. When this starts passing, drop `test.fail`.
    test('a reopened tab drops the prompt a peer deleted before the reopen', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.fail()
      test.setTimeout(60000)
      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        hostWithPeerReplacement(),
      )
      try {
        await Promise.all(
          fresh.tabs.map(({ page }) =>
            expect
              .poll(() => prompts(page), { timeout: 5_000 })
              .toEqual([
                at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
                at(REPLACEMENT_POS, 'replacement prompt', true),
              ]),
          ),
        )
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261785
    // Root nodes hold ids 10 and 12, so load renumbers both prompts. The
    // replacement names the dropped prompt by its document id only.
    test('a peer replacement that drops a renumbered prompt removes it from every reopened tab', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = agentSubgraphHostDocFor(seed)
      const fresh = await openTwoTabs(createContext, agentFlagEnabled, host)
      try {
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        ])
        fresh.broadcast(host.seedDefinition(withoutInterior(12)))
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        ])
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261795
    // A same-key replacement is a fresh unstamped mint (comfy-multi-player
    // `applyDefineSubgraph` when a higher digest wins). A prompt it adds must
    // be built even though it carries no order stamp.
    test('a peer replacement that adds a prompt builds it in every reopened tab', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = agentSubgraphHostDocFor(seed)
      const fresh = await openTwoTabs(createContext, agentFlagEnabled, host)
      try {
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        ])
        fresh.broadcast(
          host.seedDefinition(
            withAddedPrompt(13, REPLACEMENT_POS, 'replacement prompt'),
          ),
        )
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
          at(REPLACEMENT_POS, 'replacement prompt'),
        ])
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261795
    // Known gap: a key present before and after a replacement keeps its old
    // position. No path moves an existing interior node, so this is tracked as
    // a follow-up. When this starts passing, drop `test.fail`.
    test('a peer replacement that moves a prompt moves it in every reopened tab', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.fail()
      test.setTimeout(90000)
      const host = agentSubgraphHostDocFor(seed)
      const fresh = await openTwoTabs(createContext, agentFlagEnabled, host)
      try {
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        ])
        fresh.broadcast(
          host.seedDefinition(withMovedInterior(12, REPLACEMENT_POS)),
        )
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(REPLACEMENT_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        ])
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261785
    test('a peer removes a renumbered boundary input in both tabs', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const saved = seedWithCollidingLinkId(true)
      const host = agentSubgraphHostDocFor(saved)
      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        await expectEveryTabLinks(fresh.tabs, {
          renumbered: true,
          rootClipLinked: true,
        })
        fresh.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await Promise.all(
          fresh.tabs.map(async ({ page }) => {
            await expect
              .poll(() => positiveLinkId(page), { timeout: 15000 })
              .toBeNull()
            expect(await rootClipLinked(page)).toBe(true)
          }),
        )
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261785
    test('a peer link deletion removes the intended link after load renumbers it', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const saved = seedWithCollidingLinkId()
      const host = agentSubgraphHostDocFor(saved)
      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT, true),
        ])
        // The root link kept id 30, so load renumbered the interior link.
        await expectEveryTabLinks(fresh.tabs, {
          renumbered: true,
          rootClipLinked: true,
        })
        fresh.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await expectEveryTab(fresh.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        ])
        await expectEveryTabLinks(fresh.tabs, {
          renumbered: false,
          rootClipLinked: true,
        })
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261785
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26045#pullrequestreview-6506101676
    test('a peer removes a renumbered boundary output in both tabs', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const saved = seedWithCollidingOutputLinkId()
      const host = agentSubgraphHostDocFor(saved)
      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        await expectBoundaryOutputConnected(fresh.tabs)
        fresh.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await Promise.all(
          fresh.tabs.map(({ page }) =>
            expect
              .poll(() => outputWires(page), { timeout: 15_000 })
              .toEqual({
                source: [],
                boundary: [],
                wires: [],
                rootClip: PEER_LINK_ID,
              }),
          ),
        )
        await Promise.all(
          fresh.tabs.map(async ({ page }) => {
            await connectBoundaryOutput(page)
            await nextRenderedFrame(page)
          }),
        )
        await expectBoundaryOutputConnected(fresh.tabs)
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053518707
    test('reconnected boundary output survives two saves without stale IDs', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150000)
      const saved = seedWithTwoOutputsAndFanOut()
      const host = agentSubgraphHostDocFor(saved)
      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        const page = fresh.tabs[0].page
        const targets = [FIRST_OUTPUT_ID, SECOND_OUTPUT_ID]
        await Promise.all(
          fresh.tabs.map((tab) =>
            expect
              .poll(async () => (await slotState(tab.page)).samplerTargets)
              .toEqual(targets),
          ),
        )
        const before = await slotState(page)
        const [deleted] = before.outputLinkIds[FIRST_OUTPUT_ID]
        expect(deleted).toBeDefined()
        expect(deleted).not.toBe(PEER_LINK_ID)
        fresh.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await Promise.all(
          fresh.tabs.map((tab) =>
            expect
              .poll(() => slotState(tab.page))
              .toEqual({
                ...before,
                samplerTargets: [SECOND_OUTPUT_ID],
                outputLinkIds: {
                  [FIRST_OUTPUT_ID]: [],
                  [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
                },
                dangling: [],
                rootClip: true,
                rootFanOut: [20, 21],
              }),
          ),
        )
        const connectedId = await page.evaluate(() => {
          const graph = [...window.app!.rootGraph.subgraphs.values()][0]
          const sampler = graph.nodes.find((n) => n.type === 'KSampler')!
          return graph.outputs[0].connect(sampler.outputs[0], sampler)?.id
        })
        expect(connectedId).toEqual(expect.any(Number))
        const topbar = new Topbar(page)
        const checkSave = async (name: string) => {
          const request = page.waitForRequest(
            (r) =>
              r.method() === 'POST' &&
              decodeURIComponent(r.url()).includes(
                '/userdata/workflows/' + name + '.json',
              ),
          )
          await topbar.saveWorkflowAs(name)
          const workflow = (await request).postDataJSON() as typeof seed
          const def = workflow.definitions.subgraphs[0]
          const sampler = def.nodes.find((n) => n.type === 'KSampler')!
          const wires = def.links.filter(
            (l) =>
              l.origin_id === sampler.id &&
              l.origin_slot === 0 &&
              l.target_id === -20,
          )
          const id = wires.find((l) => l.target_slot === 0)?.id
          expect(id).toEqual(expect.any(Number))
          expect(id).toBe(connectedId)
          expect([deleted, PEER_LINK_ID, RETAINED_LINK_ID]).not.toContain(id)
          expect(def.links.filter((link) => link.id === id)).toHaveLength(1)
          expect(workflow.links.map((link) => link[0])).not.toContain(id)
          expect(wires).toHaveLength(2)
          expect(wires.map((l) => [l.target_slot, l.id])).toEqual(
            expect.arrayContaining([
              [0, id],
              [1, RETAINED_LINK_ID],
            ]),
          )
          expect(def.outputs.map((o: MutableOutputSlot) => o.linkIds)).toEqual([
            [id],
            [RETAINED_LINK_ID],
          ])
          expect(workflow.links).toEqual(expect.arrayContaining(saved.links))
          await expect
            .poll(() => slotState(page))
            .toEqual({
              ...before,
              outputLinkIds: {
                [FIRST_OUTPUT_ID]: [connectedId],
                [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
              },
            })
        }
        await checkSave('first-save')
        await checkSave('second-save')
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043 (oploop1591-slot-1)
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053765437
    const reshapes: {
      mode: string
      reshape: (next: ReshapedDefinition) => void
      prepare?: (page: Page) => Promise<void>
    }[] = [
      { mode: 'unchanged', reshape: () => {} },
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5062429289
      {
        mode: 'a throwing origin callback',
        reshape: () => {},
        prepare: (page) => page.evaluate(breakSamplerConnectionsChange),
      },
      {
        mode: 'rename',
        reshape: (next) => {
          next.outputs[0].name = 'renamed'
        },
      },
      {
        mode: 'reorder',
        reshape: (next) => {
          next.outputs.reverse()
          next.links.find((l) => l.id === RETAINED_LINK_ID)!.target_slot = 0
        },
      },
    ]
    for (const { mode, reshape, prepare = async () => {} } of reshapes) {
      test(`boundary delete with ${mode} after save and reopen`, async ({
        createContext,
        agentFlagEnabled,
      }) => {
        test.setTimeout(150000)
        const saved = seedWithTwoOutputsAndFanOut()
        const host = agentSubgraphHostDocFor(saved)
        const fresh = await openTwoTabs(
          createContext,
          agentFlagEnabled,
          host,
          saved,
        )
        const retained: SlotState = {
          outputLinkIds: {
            [FIRST_OUTPUT_ID]: [],
            [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
          },
          samplerTargets: [SECOND_OUTPUT_ID],
          rootFanOut: [20, 21],
          rootClip: true,
          dangling: [],
        }
        let savedJson: unknown
        try {
          const before = await Promise.all(
            fresh.tabs.map(async ({ page }) => {
              await expect
                .poll(async () => (await slotState(page)).samplerTargets, {
                  timeout: 15_000,
                })
                .toEqual([FIRST_OUTPUT_ID, SECOND_OUTPUT_ID])
              return slotState(page)
            }),
          )
          // Root CLIP kept 30, so load renumbered the deleted output's link.
          expect(
            before.map((state) => ({
              first: state.outputLinkIds[FIRST_OUTPUT_ID].map(
                (id) => id !== PEER_LINK_ID,
              ),
              second: state.outputLinkIds[SECOND_OUTPUT_ID],
              rootFanOut: state.rootFanOut,
            })),
          ).toEqual(
            fresh.tabs.map(() => ({
              first: [true],
              second: [RETAINED_LINK_ID],
              rootFanOut: [20, 21],
            })),
          )
          // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053518707
          // Loading normalizes duplicate IDs. Reproduce a repeated live reference in one tab.
          await fresh.tabs[0].page.evaluate(() => {
            const graph = [...window.app!.rootGraph.subgraphs.values()][0]
            const ids = graph.outputs[0].linkIds
            ids.push(ids[0])
          })
          await Promise.all(fresh.tabs.map(({ page }) => prepare(page)))
          const replacement = withoutPeerLink(saved)
          reshape(replacement as unknown as ReshapedDefinition)
          fresh.broadcast(host.seedDefinition(replacement))
          await Promise.all(
            fresh.tabs.map(({ page }) =>
              expect
                .poll(() => slotState(page), { timeout: 5000 })
                .toEqual(retained),
            ),
          )
          const page = fresh.tabs[0].page
          const request = page.waitForRequest(
            (r) =>
              r.method() === 'POST' &&
              decodeURIComponent(r.url()).includes('/userdata/workflows/'),
          )
          await new Topbar(page).saveWorkflow('slot-reopen')
          savedJson = (await request).postDataJSON()
        } finally {
          await fresh.close()
        }

        const persisted = savedJson as {
          definitions: {
            subgraphs: {
              outputs: { id: string; linkIds: number[] }[]
              inputs: { linkIds: number[] }[]
              links: { id: number }[]
            }[]
          }
        }
        const def = persisted.definitions.subgraphs[0]
        const persistedIds = new Set(def.links.map((l) => l.id))
        expect(
          Object.fromEntries(def.outputs.map((o) => [o.id, o.linkIds])),
        ).toEqual(retained.outputLinkIds)
        expect(
          [...def.inputs, ...def.outputs]
            .flatMap((s) => s.linkIds)
            .filter((id) => !persistedIds.has(id)),
        ).toEqual([])

        const context = await createContext()
        try {
          const page = await context.newPage()
          await page.setViewportSize({ width: 1920, height: 1280 })
          await bootAgentApp(page, agentFlagEnabled, {
            onboardingCompleted: true,
            settings: { 'Comfy.VueNodes.Enabled': true },
            objectInfo: agentSubgraphNodeDefs,
          })
          await loadSeedIntoActiveTab(page, savedJson as typeof seed)
          await new VueNodeHelpers(page).enterSubgraph(HOST_ID)
          expect(await slotState(page)).toEqual(retained)
        } finally {
          await context.close()
        }
      })
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053518707
    // oploop1633-output-1: save after the peer deletion, reopen both tabs on
    // the same host, reconnect the output, then save again from each tab.
    test('a deleted renumbered output stays deleted after reopen and reconnect', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const saved = seedWithTwoOutputsAndFanOut()
      const host = agentSubgraphHostDocFor(saved)
      const retained: SlotState = {
        outputLinkIds: {
          [FIRST_OUTPUT_ID]: [],
          [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
        },
        samplerTargets: [SECOND_OUTPUT_ID],
        rootFanOut: [20, 21],
        rootClip: true,
        dangling: [],
      }
      const saveFrom = async (page: Page, name: string) => {
        const request = page.waitForRequest(
          (r) =>
            r.method() === 'POST' &&
            decodeURIComponent(r.url()).includes(
              '/userdata/workflows/' + name + '.json',
            ),
        )
        await new Topbar(page).saveWorkflowAs(name)
        return (await request).postDataJSON() as typeof seed
      }
      const persisted = (workflow: typeof seed) => {
        const def = workflow.definitions.subgraphs[0] as unknown as {
          outputs: MutableOutputSlot[]
          inputs: { linkIds: number[] }[]
          links: {
            id: number
            origin_id: number
            origin_slot: number
            target_id: number
            target_slot: number
          }[]
        }
        const ids = def.links.map((l) => l.id)
        return {
          outputLinkIds: Object.fromEntries(
            def.outputs.map((o) => [o.id, o.linkIds]),
          ),
          wiresToFirst: def.links
            .filter(
              (l) =>
                l.target_id === SUBGRAPH_OUTPUT_NODE_ID && l.target_slot === 0,
            )
            .map((l) => l.id),
          dangling: [...def.inputs, ...def.outputs]
            .flatMap((s) => s.linkIds)
            .filter((id) => !ids.includes(id)),
          duplicateIds: ids.filter((id, i) => ids.indexOf(id) !== i),
        }
      }

      const live = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      let deleted: number
      let afterDelete: typeof seed
      try {
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(async () => (await slotState(page)).samplerTargets, {
                timeout: 15_000,
              })
              .toEqual([FIRST_OUTPUT_ID, SECOND_OUTPUT_ID]),
          ),
        )
        const before = await slotState(live.tabs[0].page)
        deleted = before.outputLinkIds[FIRST_OUTPUT_ID][0]
        // Root CLIP kept 30, so load renumbered the first output's link.
        expect(deleted).toEqual(expect.any(Number))
        expect(deleted).not.toBe(PEER_LINK_ID)
        live.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(() => slotState(page), { timeout: 15_000 })
              .toEqual(retained),
          ),
        )
        afterDelete = await saveFrom(live.tabs[0].page, 'output-deleted')
      } finally {
        await live.close()
      }
      expect(persisted(afterDelete)).toEqual({
        outputLinkIds: retained.outputLinkIds,
        wiresToFirst: [],
        dangling: [],
        duplicateIds: [],
      })

      const reopened = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        afterDelete,
      )
      try {
        // The host's catch-up must not bring the deleted cable back.
        await Promise.all(
          reopened.tabs.map(({ page }) =>
            expect
              .poll(() => slotState(page), { timeout: 15_000 })
              .toEqual(retained),
          ),
        )
        const [local, peer] = reopened.tabs
        const connectedId = await local.page.evaluate(() => {
          const graph = [...window.app!.rootGraph.subgraphs.values()][0]
          const sampler = graph.nodes.find((n) => n.type === 'KSampler')!
          return Number(
            graph.outputs[0].connect(sampler.outputs[0], sampler)?.id,
          )
        })
        expect(connectedId).toEqual(expect.any(Number))
        expect([PEER_LINK_ID, RETAINED_LINK_ID]).not.toContain(connectedId)
        reopened.sockets[0].releaseEveryHeldClientOp()
        const reconnected: SlotState = {
          ...retained,
          samplerTargets: [FIRST_OUTPUT_ID, SECOND_OUTPUT_ID],
          outputLinkIds: {
            [FIRST_OUTPUT_ID]: [connectedId],
            [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
          },
        }
        await expect
          .poll(() => slotState(local.page), { timeout: 15_000 })
          .toEqual(reconnected)
        const fromLocal = persisted(await saveFrom(local.page, 'reconnected'))
        expect(fromLocal).toEqual({
          outputLinkIds: reconnected.outputLinkIds,
          wiresToFirst: [connectedId],
          dangling: [],
          duplicateIds: [],
        })
        // The peer either received the reconnect or still shows the deletion;
        // in neither case may its save carry a stale or doubled output cable.
        await expect
          .poll(async () => (await slotState(peer.page)).dangling, {
            timeout: 15_000,
          })
          .toEqual([])
        const fromPeer = persisted(
          await saveFrom(peer.page, 'peer-reconnected'),
        )
        expect(fromPeer.dangling).toEqual([])
        expect(fromPeer.duplicateIds).toEqual([])
        expect(fromPeer.wiresToFirst.length).toBeLessThanOrEqual(1)
        expect(fromPeer.outputLinkIds[FIRST_OUTPUT_ID]).toEqual(
          fromPeer.wiresToFirst,
        )
        test.info().annotations.push({
          type: 'peer-after-reconnect',
          description: JSON.stringify({ deleted, connectedId, fromPeer }),
        })
      } finally {
        await reopened.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26045
    // Repeat the delete, reopen and reconnect with a single origin. Both
    // boundary outputs come from two distinct output slots of one origin.
    // Only `first` is reconnected; each wire must keep its own origin slot
    // in both tabs, in both saves and in a reopen of each save.
    test('reconnecting one of two output slots on one origin keeps each wire on its slot in both tabs', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(300000)
      const saved = seedWithPairOrigin()
      const host = agentSubgraphHostDocFor(saved)
      const both: PairState = {
        outputLinkIds: {
          [FIRST_OUTPUT_ID]: [PEER_LINK_ID],
          [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
        },
        pairTargets: { 0: [FIRST_OUTPUT_ID], 1: [SECOND_OUTPUT_ID] },
        rootFanOut: [20, 21],
        rootClip: true,
        dangling: [],
      }
      const retained: PairState = {
        ...both,
        outputLinkIds: {
          [FIRST_OUTPUT_ID]: [],
          [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
        },
        pairTargets: { 0: [], 1: [SECOND_OUTPUT_ID] },
      }
      const withFirst = (id: number): PairState => ({
        ...both,
        outputLinkIds: { ...both.outputLinkIds, [FIRST_OUTPUT_ID]: [id] },
      })
      const savedWires = (firstId: number) => ({
        outputLinkIds: {
          [FIRST_OUTPUT_ID]: [firstId],
          [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
        },
        wires: [
          {
            id: firstId,
            output: FIRST_OUTPUT_ID,
            origin: PAIR_TYPE,
            originSlot: 0,
          },
          {
            id: RETAINED_LINK_ID,
            output: SECOND_OUTPUT_ID,
            origin: PAIR_TYPE,
            originSlot: 1,
          },
        ],
        dangling: [],
        duplicateIds: [],
      })
      const saveFrom = async (page: Page, name: string) => {
        const request = page.waitForRequest(
          (r) =>
            r.method() === 'POST' &&
            decodeURIComponent(r.url()).includes(
              '/userdata/workflows/' + name + '.json',
            ),
        )
        await new Topbar(page).saveWorkflowAs(name)
        return (await request).postDataJSON() as typeof seed
      }
      // Load a save into a fresh tab with no host connection at all.
      const reopenAlone = async (workflow: typeof seed) => {
        const context = await createContext()
        try {
          const page = await context.newPage()
          await page.setViewportSize({ width: 1920, height: 1280 })
          await bootAgentApp(page, agentFlagEnabled, {
            onboardingCompleted: true,
            settings: { 'Comfy.VueNodes.Enabled': true },
            objectInfo: pairNodeDefs,
          })
          await loadSeedIntoActiveTab(page, workflow)
          await new VueNodeHelpers(page).enterSubgraph(HOST_ID)
          return await pairState(page)
        } finally {
          await context.close()
        }
      }

      const live = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
        pairNodeDefs,
      )
      let afterDelete: typeof seed
      try {
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(async () => (await pairState(page)).pairTargets, {
                timeout: 15_000,
              })
              .toEqual(both.pairTargets),
          ),
        )
        live.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(() => pairState(page), { timeout: 15_000 })
              .toEqual(retained),
          ),
        )
        afterDelete = await saveFrom(live.tabs[0].page, 'pair-deleted')
      } finally {
        await live.close()
      }
      const deletedSave = persistedPairWires(afterDelete)
      expect(deletedSave.wires).toEqual([savedWires(0).wires[1]])
      expect(deletedSave.dangling).toEqual([])
      expect(deletedSave.duplicateIds).toEqual([])

      const reopened = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        afterDelete,
        pairNodeDefs,
      )
      try {
        await Promise.all(
          reopened.tabs.map(({ page }) =>
            expect
              .poll(() => pairState(page), { timeout: 15_000 })
              .toEqual(retained),
          ),
        )
        const [local, peer] = reopened.tabs
        // Reconnect only `first`, from pair slot 0.
        const connectedId = await local.page.evaluate((pairType) => {
          const graph = [...window.app!.rootGraph.subgraphs.values()][0]
          const pair = graph.nodes.find((n) => n.type === pairType)!
          return Number(graph.outputs[0].connect(pair.outputs[0], pair)?.id)
        }, PAIR_TYPE)
        expect(connectedId).toEqual(expect.any(Number))
        expect([PEER_LINK_ID, RETAINED_LINK_ID]).not.toContain(connectedId)
        reopened.sockets[0].releaseEveryHeldClientOp()
        await expect
          .poll(() => pairState(local.page), { timeout: 15_000 })
          .toEqual(withFirst(connectedId))
        const localSave = await saveFrom(local.page, 'pair-reconnected')
        expect(persistedPairWires(localSave)).toEqual(savedWires(connectedId))

        // The host confirms the reconnect; a later visible edit proves each
        // tab processed the host stream past it.
        const confirmed = structuredClone(
          saved.definitions.subgraphs[0],
        ) as unknown as OutputDefinition
        confirmed.links.find((l) => l.id === PEER_LINK_ID)!.id = connectedId
        confirmed.outputs[0].linkIds = [connectedId]
        confirmed.nodes.find((n) => n.id === PAIR_ID)!.outputs[0].links = [
          connectedId,
        ]
        reopened.broadcast(
          host.seedDefinition(confirmed as unknown as ExportedSubgraph),
        )
        reopened.broadcast(setText(host, 12, 'after pair reconnect'))
        await expectEveryTab(reopened.tabs, [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, 'after pair reconnect'),
        ])
        expect(
          persistedPairWires(host.projection() as unknown as typeof seed),
        ).toEqual(savedWires(connectedId))
        expect(await pairState(local.page)).toEqual(withFirst(connectedId))

        // The peer may mint its own ID for the wire; follow it.
        const beforeSave = await pairState(peer.page)
        const [peerId] = beforeSave.outputLinkIds[FIRST_OUTPUT_ID]
        expect(peerId).toEqual(expect.any(Number))
        expect([PEER_LINK_ID, RETAINED_LINK_ID]).not.toContain(peerId)
        expect(beforeSave).toEqual(withFirst(peerId))
        const peerSave = await saveFrom(peer.page, 'peer-pair-reconnected')
        expect(persistedPairWires(peerSave)).toEqual(savedWires(peerId))

        // Reopen each tab's save with no host catch-up.
        expect(await reopenAlone(localSave)).toEqual(withFirst(connectedId))
        expect(await reopenAlone(peerSave)).toEqual(withFirst(peerId))
      } finally {
        await reopened.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26045
    test('each retained consumer disconnects and reconnects independently', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150000)
      const saved = seedWithTwoOutputsAndFanOut()
      const host = agentSubgraphHostDocFor(saved)
      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        const page = fresh.tabs[0].page
        await expect
          .poll(async () => (await slotState(page)).samplerTargets)
          .toEqual([FIRST_OUTPUT_ID, SECOND_OUTPUT_ID])
        fresh.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await expect
          .poll(async () => (await slotState(page)).samplerTargets)
          .toEqual([SECOND_OUTPUT_ID])
        const disconnect = (target: number) =>
          page.evaluate((id) => {
            window.app!.rootGraph.getNodeById(id)!.disconnectInput(3)
          }, toNodeId(target))
        const reconnect = async (target: number) => {
          const id = await page.evaluate(
            ({ target, source }) => {
              const root = window.app!.rootGraph
              return root
                .getNodeById(source)!
                .connect(1, root.getNodeById(target), 3)?.id
            },
            {
              target: toNodeId(target),
              source: toNodeId(AGENT_SUBGRAPH_HOST_ID),
            },
          )
          expect(id).toEqual(expect.any(Number))
          expect(id).not.toBe(PEER_LINK_ID)
          return Number(id)
        }
        const checkSave = async (name: string, active: (number | null)[]) => {
          const request = page.waitForRequest(
            (r) =>
              r.method() === 'POST' &&
              decodeURIComponent(r.url()).includes(
                '/userdata/workflows/' + name + '.json',
              ),
          )
          await new Topbar(page).saveWorkflowAs(name)
          const workflow = (await request).postDataJSON() as {
            nodes: MutableNode[]
            links: [number, number, number, number, number, string][]
          }
          expect(workflow.links.filter((l) => l[0] === PEER_LINK_ID)).toEqual([
            [PEER_LINK_ID, 10, 0, AGENT_SUBGRAPH_HOST_ID, 0, 'CLIP'],
          ])
          const node = (id: number) => workflow.nodes.find((n) => n.id === id)!
          expect(
            [20, 21].map(
              (id) =>
                node(id).inputs.find((i) => i.name === 'latent_image')?.link,
            ),
          ).toEqual(active)
          expect(
            node(AGENT_SUBGRAPH_HOST_ID).outputs[1].links?.toSorted(
              (a, b) => a - b,
            ),
          ).toEqual(
            active.filter((id) => id !== null).toSorted((a, b) => a - b),
          )
          expect(
            workflow.links
              .filter((l) => l[1] === AGENT_SUBGRAPH_HOST_ID)
              .sort((a, b) => a[3] - b[3])
              .map((l) => l.slice(0, 5)),
          ).toEqual(
            active.flatMap((id, i) =>
              id === null ? [] : [[id, AGENT_SUBGRAPH_HOST_ID, 1, 20 + i, 3]],
            ),
          )
        }
        await disconnect(20)
        // The CLIP wire already owns 30. A rejected reconnect must leave
        // consumer 20 detached and consumer 21 on its original wire.
        await page.evaluate(
          ({ source, requestedId }) => {
            const root = window.app!.rootGraph
            root
              .getNodeById(source)!
              .connect(1, 20, 3, undefined, { requestedId })
          },
          {
            source: toNodeId(AGENT_SUBGRAPH_HOST_ID),
            requestedId: toLinkId(PEER_LINK_ID),
          },
        )
        await checkSave('detached-20', [null, ROOT_FANOUT_IDS[1]])
        const first = await reconnect(20)
        await checkSave('connected-20', [first, ROOT_FANOUT_IDS[1]])
        await disconnect(21)
        await checkSave('detached-21', [first, null])
        const second = await reconnect(21)
        expect(second).not.toBe(first)
        await checkSave('connected-21', [first, second])
      } finally {
        await fresh.close()
      }
    })

    // The peer changes only the first output and one downstream sampler.
    const editedSteps = 37
    const feeds = ROOT_FANOUT_IDS.map((id, index) => ({
      id: 20 + index,
      feed: [AGENT_SUBGRAPH_HOST_ID, 1, id, 20 + index, 3],
      steps: 20,
    }))
    for (const order of ['disconnect-first', 'edit-first'] as const) {
      test(`fanout survives adjacent disconnect with consumer edit (${order})`, async ({
        createContext,
        agentFlagEnabled,
      }) => {
        test.setTimeout(150000)
        const saved = seedWithTwoOutputsAndFanOut()
        const host = agentSubgraphHostDocFor(saved)
        const fresh = await openTwoTabs(
          createContext,
          agentFlagEnabled,
          host,
          saved,
        )
        const consumers = (page: Page) =>
          page.evaluate(() => {
            const root = window.app!.rootGraph
            return [20, 21].map((id) => {
              const node = root.nodes.find((n) => String(n.id) === String(id))!
              const latent = node.inputs.find(
                (i) => i.name === 'latent_image',
              )?.link
              const link = latent == null ? undefined : root.links.get(latent)
              return {
                id,
                feed: link && [
                  Number(link.origin_id),
                  link.origin_slot,
                  link.id,
                  Number(link.target_id),
                  link.target_slot,
                ],
                steps: node.widgets?.find((w) => w.name === 'steps')?.value,
              }
            })
          })
        let savedJson: unknown
        try {
          await Promise.all(
            fresh.tabs.map(async ({ page }) => {
              await expect
                .poll(async () => (await slotState(page)).samplerTargets, {
                  timeout: 15_000,
                })
                .toEqual([FIRST_OUTPUT_ID, SECOND_OUTPUT_ID])
              await expect
                .poll(() => consumers(page), { timeout: 15_000 })
                .toEqual(feeds)
            }),
          )
          const disconnect = () =>
            fresh.broadcast(host.seedDefinition(withoutPeerLink(saved)))
          const edit = () =>
            fresh.broadcast(
              host.apply([
                {
                  op: 'set_widget',
                  node_id: 21,
                  widget: 'steps',
                  value: editedSteps,
                },
              ]),
            )
          const [first, second] = {
            'disconnect-first': [disconnect, edit],
            'edit-first': [edit, disconnect],
          }[order]
          first()
          second()
          const expected = [feeds[0], { ...feeds[1], steps: editedSteps }]
          await Promise.all(
            fresh.tabs.map(async ({ page }) => {
              await expect
                .poll(
                  async () => ({
                    slots: await slotState(page),
                    consumers: await consumers(page),
                  }),
                  { timeout: 15_000 },
                )
                .toEqual({
                  slots: {
                    outputLinkIds: {
                      [FIRST_OUTPUT_ID]: [],
                      [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
                    },
                    samplerTargets: [SECOND_OUTPUT_ID],
                    rootFanOut: [20, 21],
                    rootClip: true,
                    dangling: [],
                  },
                  consumers: expected,
                })
            }),
          )
          const page = fresh.tabs[0].page
          const request = page.waitForRequest(
            (r) =>
              r.method() === 'POST' &&
              decodeURIComponent(r.url()).includes('/userdata/workflows/'),
          )
          await new Topbar(page).saveWorkflow('retained-consumers')
          savedJson = (await request).postDataJSON()
        } finally {
          await fresh.close()
        }
        const persisted = savedJson as {
          nodes: {
            id: number
            widgets_values?: unknown[]
            widgets_values_named?: Record<string, unknown>
            inputs?: { name: string; link: number | null }[]
            outputs?: { name: string; links: number[] | null }[]
          }[]
          links: unknown[][]
          definitions: {
            subgraphs: {
              outputs: { id: string; linkIds: number[] }[]
            }[]
          }
        }
        const node = (id: number) => persisted.nodes.find((n) => n.id === id)!
        const summary = {
          hostOutputs: node(AGENT_SUBGRAPH_HOST_ID).outputs?.map((o) => ({
            name: o.name,
            links: o.links ?? [],
          })),
          fanOutLinks: persisted.links
            .filter((l) => ROOT_FANOUT_IDS.includes(Number(l[0])))
            .map((l) => l.slice(0, 5)),
          consumerFeeds: [20, 21].map(
            (id) =>
              node(id).inputs?.find((i) => i.name === 'latent_image')?.link,
          ),
          // Named and positional values come from one pass over the widgets,
          // so the named key order gives the positional slot. A fixed index
          // read cfg once the seed control widget moved.
          consumerSteps: [20, 21].map((id) => {
            const { widgets_values, widgets_values_named } = node(id)
            const index = Object.keys(widgets_values_named ?? {}).indexOf(
              'steps',
            )
            return [widgets_values_named?.steps, widgets_values?.[index]]
          }),
          defOutputs: Object.fromEntries(
            persisted.definitions.subgraphs[0].outputs.map((o) => [
              o.id,
              o.linkIds,
            ]),
          ),
        }
        expect(summary).toEqual({
          hostOutputs: [
            { name: 'first', links: [] },
            { name: 'second', links: ROOT_FANOUT_IDS },
          ],
          fanOutLinks: ROOT_FANOUT_IDS.map((id, i) => [
            id,
            AGENT_SUBGRAPH_HOST_ID,
            1,
            20 + i,
            3,
          ]),
          consumerFeeds: ROOT_FANOUT_IDS,
          consumerSteps: [
            [20, 20],
            [editedSteps, editedSteps],
          ],
          defOutputs: {
            [FIRST_OUTPUT_ID]: [],
            [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
          },
        })
      })
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5063236101
    // Each frame reaches the canvas on its own here: a bound tab with a graph
    // takes every frame, so several snapshots never wait for one take().
    test('a reused boundary link key reaches the new sink after both tabs save and reopen', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const saved = seedWithTwoOutputsAndFanOut()
      Object.assign(saved.definitions.subgraphs[0].outputs[1], {
        label: 'Peer result',
      })
      const host = agentSubgraphHostDocFor(saved)
      const onSecond: SlotState = {
        outputLinkIds: {
          [FIRST_OUTPUT_ID]: [],
          [SECOND_OUTPUT_ID]: [expect.any(Number) as unknown as number],
        },
        samplerTargets: [SECOND_OUTPUT_ID],
        rootFanOut: [20, 21],
        rootClip: true,
        dangling: [],
      }
      const expectEvery = (tabs: Tab[], expected: SlotState) =>
        Promise.all(
          tabs.map(({ page }) =>
            expect
              .poll(() => slotState(page), { timeout: 15_000 })
              .toEqual(expected),
          ),
        )
      const reusedSinks = {
        outputs: { first: [], second: [['KSampler', 1]] },
        boundaryLinks: 1,
      }

      const fresh = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      let persisted: [typeof seed, typeof seed]
      try {
        await expectEvery(fresh.tabs, {
          ...onSecond,
          outputLinkIds: {
            [FIRST_OUTPUT_ID]: [expect.any(Number) as unknown as number],
            [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
          },
          samplerTargets: [FIRST_OUTPUT_ID, SECOND_OUTPUT_ID],
        })
        fresh.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await expectEvery(fresh.tabs, {
          ...onSecond,
          outputLinkIds: {
            [FIRST_OUTPUT_ID]: [],
            [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
          },
        })
        fresh.broadcast(host.seedDefinition(withReusedKeyOnSecond(saved)))
        await expectEvery(fresh.tabs, onSecond)
        persisted = [
          await saveAndCapture(fresh.tabs[0].page, 'reused-key-a'),
          await saveAndCapture(fresh.tabs[1].page, 'reused-key-b'),
        ]
      } finally {
        await fresh.close()
      }
      expect(persisted.map(persistedSinks)).toEqual([reusedSinks, reusedSinks])

      // Each tab reopens its own saved workflow against the current document.
      const reopened = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        persisted,
      )
      try {
        await expectEvery(reopened.tabs, onSecond)
        await Promise.all(
          reopened.tabs.map(async ({ page }) => {
            const panel = page.getByTestId(TestIds.subgraphIo.outputPanel)
            await expect
              .poll(() => boundaryOutputConnection(page, 1))
              .toEqual(BOUNDARY_OUTPUT_CONNECTED)
            await expect(
              panel
                .locator('[data-subgraph-port="0"]')
                .getByText('first', { exact: true }),
            ).toBeVisible()
            await expect(
              panel
                .locator('[data-subgraph-port="1"]')
                .getByText('Peer result', { exact: true }),
            ).toBeVisible()
          }),
        )
        // The peer now drops the reused key: the reopened cable into `second` goes.
        reopened.broadcast(
          host.seedDefinition(withoutOutputLinks(withReusedKeyOnSecond(saved))),
        )
        const unlinked: SlotState = {
          ...onSecond,
          outputLinkIds: { [FIRST_OUTPUT_ID]: [], [SECOND_OUTPUT_ID]: [] },
          samplerTargets: [],
        }
        await expectEvery(reopened.tabs, unlinked)
        const final = [
          await saveAndCapture(reopened.tabs[0].page, 'reused-key-a'),
          await saveAndCapture(reopened.tabs[1].page, 'reused-key-b'),
        ]
        expect(final.map(persistedSinks)).toEqual(
          final.map(() => ({
            outputs: { first: [], second: [] },
            boundaryLinks: 0,
          })),
        )
      } finally {
        await reopened.close()
      }
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043 (oploop1637-wire-1)
// The live applier skipped every document link ending at a definition's
// output node, so a wire the host added from an interior node into a boundary
// output never reached an open tab while the host held it.
test.describe(
  'Agent subgraph boundary output wire added by the host',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    const both = [FIRST_OUTPUT_ID, SECOND_OUTPUT_ID]
    const retained: SlotState = {
      outputLinkIds: {
        [FIRST_OUTPUT_ID]: [],
        [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
      },
      samplerTargets: [SECOND_OUTPUT_ID],
      rootFanOut: [20, 21],
      rootClip: true,
      dangling: [],
    }
    /** The tab mark that says "The Agent hasn't confirmed your edit". */
    const unconfirmedEditMark = (page: Page) =>
      page
        .getByTestId(TestIds.topbar.workflowTabStatus)
        .and(page.getByLabel(enMessages.g.agentEditNotSent, { exact: true }))
    /** The host document's wires into the definition's output node, by slot. */
    const hostBoundaryOutputSlots = (host: HostDoc) => {
      const def = host.projection().definitions!.subgraphs![0] as {
        links: { target_id: number; target_slot: number }[]
      }
      return def.links
        .filter((l) => l.target_id === -20)
        .map((l) => l.target_slot)
        .sort((a, b) => a - b)
    }
    /** `saved` without output `first`'s wire, then rewired under `key`. */
    const withHostRewiredFirst = (saved: typeof seed, key: number) => {
      const next = structuredClone(
        withoutPeerLink(saved),
      ) as unknown as OutputDefinition
      next.links.push({
        id: key,
        origin_id: 11,
        origin_slot: 0,
        target_id: -20,
        target_slot: 0,
        type: 'LATENT',
      } as OutputDefinition['links'][number])
      next.outputs[0].linkIds = [key]
      const sampler = next.nodes.find((n) => n.id === 11)
      if (!sampler) throw new Error('Missing interior sampler')
      sampler.outputs[0].links = [key, RETAINED_LINK_ID]
      return next as unknown as ExportedSubgraph
    }

    test('reaches every open tab without an echo or an unconfirmed-edit mark', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const saved = seedWithTwoOutputsAndFanOut()
      const host = agentSubgraphHostDocFor(saved)
      const live = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      const everyTab = (
        state: (page: Page) => Promise<unknown>,
        want: unknown,
      ) =>
        Promise.all(
          live.tabs.map(({ page }) =>
            expect.poll(() => state(page), { timeout: 15_000 }).toEqual(want),
          ),
        )
      const samplerTargets = async (page: Page) =>
        (await slotState(page)).samplerTargets
      try {
        await everyTab(samplerTargets, both)
        live.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await everyTab(slotState, retained)

        const sent = live.sockets.map((s) => s.clientDocFrames().length)
        live.broadcast(host.seedDefinition(withHostRewiredFirst(saved, 50)))
        expect(hostBoundaryOutputSlots(host)).toEqual([0, 1])
        await everyTab(samplerTargets, both)
        await everyTab(
          async (page) => {
            const { dangling, rootFanOut } = await slotState(page)
            return { dangling, rootFanOut }
          },
          { dangling: [], rootFanOut: [20, 21] },
        )
        // Projecting the host's wire is not a local edit: nothing is sent
        // back and no tab says it holds an unconfirmed edit.
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect(unconfirmedEditMark(page)).toHaveCount(0),
          ),
        )
        expect(
          live.sockets.map((s, i) => s.clientDocFrames().slice(sent[i])),
        ).toEqual([[], []])

        // The projected wire is the host's link: removing it removes it.
        live.broadcast(host.seedDefinition(withoutPeerLink(saved)))
        await everyTab(slotState, retained)
      } finally {
        await live.close()
      }
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043
test.describe(
  'Agent subgraph boundary output reconnect reaches peers or is flagged',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    const notSentMark = (page: Page) => new Topbar(page).agentEditNotSentMark()
    const retained: SlotState = {
      outputLinkIds: {
        [FIRST_OUTPUT_ID]: [],
        [SECOND_OUTPUT_ID]: [RETAINED_LINK_ID],
      },
      samplerTargets: [SECOND_OUTPUT_ID],
      rootFanOut: [20, 21],
      rootClip: true,
      dangling: [],
    }
    const both = [FIRST_OUTPUT_ID, SECOND_OUTPUT_ID]
    const withoutPeerOutputWire = (saved: typeof seed): ExportedSubgraph => {
      const replaced = structuredClone(withoutPeerLink(saved)) as unknown as {
        outputs: MutableOutputSlot[]
      }
      for (const output of replaced.outputs)
        output.linkIds = output.linkIds.filter((id) => id !== PEER_LINK_ID)
      return replaced as unknown as ExportedSubgraph
    }
    const reconnectFirstOutput = (page: Page) =>
      page.evaluate(() => {
        const graph = [...window.app!.rootGraph.subgraphs.values()][0]
        const sampler = graph.nodes.find((n) => n.type === 'KSampler')!
        return Number(graph.outputs[0].connect(sampler.outputs[0], sampler)?.id)
      })
    const hostOutputWires = (host: HostDoc) => {
      const def = host
        .projection()
        .definitions!.subgraphs!.find(
          (d) =>
            typeof d === 'object' &&
            d !== null &&
            'id' in d &&
            d.id === definition.id,
        ) as {
        links: { target_id: number; target_slot: number }[]
      }
      return def.links
        .filter((l) => l.target_id === -20)
        .map((l) => l.target_slot)
        .sort((a, b) => a - b)
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26045
    test('peer saves the renamed survivor and reopens before local reconnect', async ({
      createContext,
      agentFlagEnabled,
    }, info) => {
      test.setTimeout(240000)
      const saved = seedWithTwoOutputsAndFanOut()
      const host = agentSubgraphHostDocFor(saved)
      const live = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      const path = info.outputPath('peer.json')
      const checkPeer = (file: typeof seed) => {
        expect(persistedSinks(file)).toEqual({
          outputs: { first: [], second: [['KSampler', 1]] },
          boundaryLinks: 1,
        })
        const def = file.definitions.subgraphs.find(
          (d) => d.id === definition.id,
        ) as unknown as OutputDefinition | undefined
        expect(def?.outputs[1]).toMatchObject({
          id: SECOND_OUTPUT_ID,
          label: 'survivor',
          linkIds: [RETAINED_LINK_ID],
        })
      }
      try {
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(async () => (await slotState(page)).samplerTargets)
              .toEqual(both),
          ),
        )
        const next = withoutPeerOutputWire(saved)
        live.broadcast(host.seedDefinition(next))
        const peer = live.tabs[1].page
        await expect.poll(() => slotState(peer)).toEqual(retained)
        const panel = peer.getByTestId(TestIds.subgraphIo.outputPanel)
        await panel
          .getByTestId(TestIds.node.slotConnectionDot)
          .nth(1)
          .dblclick()
        const prompt = peer.getByRole('dialog').getByRole('textbox')
        await prompt.fill('survivor')
        await peer.keyboard.press('Enter')
        await expect(prompt).toBeHidden()
        const file = await saveAndCapture(peer, 'peer-survivor')
        await writeFile(path, JSON.stringify(file))
        checkPeer(file)
      } finally {
        await live.close()
      }
      const disk = JSON.parse(await readFile(path, 'utf8')) as typeof seed
      // The tab mark waits out a fixed threshold, so its clock is the test's.
      const clockedContext = async () => {
        const context = await createContext()
        await context.clock.install()
        return context
      }
      const reopened = await openTwoTabs(
        clockedContext,
        agentFlagEnabled,
        host,
        disk,
      )
      try {
        const [local, peer] = reopened.tabs
        await Promise.all(
          reopened.tabs.map(({ page }) =>
            expect.poll(() => slotState(page)).toEqual(retained),
          ),
        )
        checkPeer(await saveAndCapture(peer.page, 'before-reconnect'))
        // Every host frame has reached the reopened tab, and nothing it holds
        // is waiting, before the edit.
        await reopened.sockets[0].waitForDelivery()
        await local.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
        await expect(notSentMark(local.page)).toHaveCount(0)
        const sent = reopened.sockets[0].clientDocFrames().length

        await reconnectFirstOutput(local.page)
        await expect
          .poll(async () => (await slotState(local.page)).samplerTargets)
          .toEqual(both)
        await local.page.clock.fastForward(WAITING_EDIT_THRESHOLD_MS + 1)
        await expect(notSentMark(local.page)).toBeVisible()

        // The warning is earned: the edit never left the tab, so neither the
        // host nor the peer settled it.
        expect(reopened.sockets[0].clientDocFrames().slice(sent)).toEqual([])
        expect(reopened.sockets[0].heldClientOps()).toEqual([])
        expect(hostOutputWires(host)).toEqual([1])
        expect(await slotState(peer.page)).toEqual(retained)
        await expect(notSentMark(peer.page)).toHaveCount(0)
      } finally {
        await reopened.close()
      }
    })

    test('an unsendable boundary output reconnect is flagged on the tab and never reaches the peer', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const saved = seedWithTwoOutputsAndFanOut()
      const host = agentSubgraphHostDocFor(saved)
      const live = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        const [local, peer] = live.tabs
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(async () => (await slotState(page)).samplerTargets, {
                timeout: 15_000,
              })
              .toEqual(both),
          ),
        )
        live.broadcast(host.seedDefinition(withoutPeerOutputWire(saved)))
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(() => slotState(page), { timeout: 15_000 })
              .toEqual(retained),
          ),
        )
        await expect(notSentMark(local.page)).toHaveCount(0)
        const docFrames = live.sockets[0].clientDocFrames().length

        const connectedId = await reconnectFirstOutput(local.page)
        expect(connectedId).toEqual(expect.any(Number))
        await expect
          .poll(async () => (await slotState(local.page)).samplerTargets)
          .toEqual(both)

        await expect(notSentMark(local.page)).toBeVisible({ timeout: 15_000 })
        expect(live.sockets[0].clientDocFrames().slice(docFrames)).toEqual([])
        expect(live.sockets[0].heldClientOps()).toEqual([])
        expect(hostOutputWires(host)).toEqual([1])
        await expect
          .poll(() => slotState(peer.page), { timeout: 5_000 })
          .toEqual(retained)
        const subscribes = live.sockets[1].subscribeCount()
        await live.sockets[1].disconnect()
        await expect
          .poll(() => live.sockets[1].subscribeCount(), { timeout: 30_000 })
          .toBeGreaterThan(subscribes)
        await live.sockets[1].waitForDelivery()
        await expect
          .poll(() => slotState(peer.page), { timeout: 5_000 })
          .toEqual(retained)
        await expect(notSentMark(peer.page)).toHaveCount(0)
      } finally {
        await live.close()
      }
    })

    test('a cold reopen after the boundary reconnect shows each tab its own file', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(300000)
      const saved = seedWithTwoOutputsAndFanOut()
      const host = agentSubgraphHostDocFor(saved)
      const live = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
      )
      let files: [typeof seed, typeof seed]
      try {
        const [local, peer] = live.tabs
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(async () => (await slotState(page)).samplerTargets, {
                timeout: 15_000,
              })
              .toEqual(both),
          ),
        )
        live.broadcast(host.seedDefinition(withoutPeerOutputWire(saved)))
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(() => slotState(page), { timeout: 15_000 })
              .toEqual(retained),
          ),
        )
        await reconnectFirstOutput(local.page)
        await expect
          .poll(async () => (await slotState(local.page)).samplerTargets)
          .toEqual(both)
        files = [
          await saveAndCapture(local.page, 'boundary-local'),
          await saveAndCapture(peer.page, 'boundary-peer'),
        ]
      } finally {
        await live.close()
      }
      expect(hostOutputWires(host)).toEqual([1])
      expect(files.map(persistedSinks)).toEqual([
        {
          outputs: { first: [['KSampler', 0]], second: [['KSampler', 1]] },
          boundaryLinks: 2,
        },
        {
          outputs: { first: [], second: [['KSampler', 1]] },
          boundaryLinks: 1,
        },
      ])

      const reopened = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        files,
      )
      try {
        const states = await Promise.all(
          reopened.tabs.map(async ({ page }) => {
            await expect
              .poll(async () => (await slotState(page)).dangling, {
                timeout: 15_000,
              })
              .toEqual([])
            return (await slotState(page)).samplerTargets
          }),
        )
        expect(states).toEqual([both, [SECOND_OUTPUT_ID]])
        expect(hostOutputWires(host)).toEqual([1])
      } finally {
        await reopened.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26045
    test('after nested duplicate and Undo, only the reconnecting tab flags and saves the deleted wire', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(300000)
      const saved = seedWithTwoOutputsAndFanOut()
      const child = {
        ...structuredClone(definition),
        id: '53000000-0000-4000-8000-000000000041',
      }
      saved.definitions.subgraphs.push(child)
      const instance = structuredClone(
        saved.nodes.find((n) => n.id === AGENT_SUBGRAPH_HOST_ID)!,
      )
      Object.assign(instance, {
        id: 41,
        type: child.id,
        pos: [600, 800],
        inputs: [],
        outputs: [],
      })
      saved.definitions.subgraphs[0].nodes.push(
        instance as unknown as (typeof definition.nodes)[number],
      )
      const host = agentSubgraphHostDocFor(saved)
      const live = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        saved,
        agentSubgraphNodeDefs,
        false,
      )
      let files: [typeof seed, typeof seed]
      try {
        const [local, peer] = live.tabs
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(async () => (await slotState(page)).samplerTargets, {
                timeout: 15_000,
              })
              .toEqual(both),
          ),
        )
        const nestedHosts = () =>
          local.page.evaluate(() =>
            window
              .app!.rootGraph.nodes.filter((n) => n.isSubgraphNode())
              .map((n) => String(n.id)),
          )
        await local.nodes.selectNode(HOST_ID)
        await local.page.keyboard.press('ControlOrMeta+c')
        await local.page.mouse.move(1200, 700)
        await local.page.keyboard.press('ControlOrMeta+v')
        await expect.poll(nestedHosts).toHaveLength(2)
        await expect
          .poll(() => live.sockets[0].heldClientOps().length)
          .toBeGreaterThan(0)
        live.sockets[0].releaseEveryHeldClientOp()
        await local.nodes.selectNode(HOST_ID)
        await local.page.keyboard.press('ControlOrMeta+z')
        await expect.poll(nestedHosts).toEqual([HOST_ID])
        await expect
          .poll(() => live.sockets[0].heldClientOps().length)
          .toBeGreaterThan(0)
        live.sockets[0].releaseEveryHeldClientOp()
        await Promise.all(
          live.tabs.map(({ nodes }) => nodes.enterSubgraph(HOST_ID)),
        )
        await expect(notSentMark(local.page)).toHaveCount(0)
        live.broadcast(host.seedDefinition(withoutPeerOutputWire(saved)))
        await Promise.all(
          live.tabs.map(({ page }) =>
            expect
              .poll(() => slotState(page), { timeout: 15_000 })
              .toEqual(retained),
          ),
        )
        await reconnectFirstOutput(local.page)
        await expect
          .poll(async () => (await slotState(local.page)).samplerTargets)
          .toEqual(both)
        await expect(notSentMark(local.page)).toBeVisible({ timeout: 15_000 })
        await expect(notSentMark(peer.page)).toHaveCount(0)
        expect(await slotState(peer.page)).toEqual(retained)
        files = [
          await saveAndCapture(local.page, 'boundary-local'),
          await saveAndCapture(peer.page, 'boundary-peer'),
        ]
      } finally {
        await live.close()
      }
      expect(hostOutputWires(host)).toEqual([1])
      expect(files.map(persistedSinks)).toEqual([
        {
          outputs: { first: [['KSampler', 0]], second: [['KSampler', 1]] },
          boundaryLinks: 2,
        },
        {
          outputs: { first: [], second: [['KSampler', 1]] },
          boundaryLinks: 1,
        },
      ])

      const reopened = await openTwoTabs(
        createContext,
        agentFlagEnabled,
        host,
        files,
      )
      try {
        const states = await Promise.all(
          reopened.tabs.map(async ({ page }) => {
            await expect
              .poll(async () => (await slotState(page)).dangling, {
                timeout: 15_000,
              })
              .toEqual([])
            return (await slotState(page)).samplerTargets
          }),
        )
        expect(states).toEqual([both, [SECOND_OUTPUT_ID]])
        expect(hostOutputWires(host)).toEqual([1])
      } finally {
        await reopened.close()
      }
    })
  },
)
