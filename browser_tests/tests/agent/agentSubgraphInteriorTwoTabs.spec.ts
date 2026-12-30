import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import type { HostDoc, HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import type { WireOpEnvelope } from '@e2e/fixtures/agentWireFrame'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import {
  definitionNameOf,
  savedCanvas,
} from '@e2e/fixtures/utils/agentSubgraphWorkflow'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Browser, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import { DOC_PROTOCOL_VERSION } from '@/workbench/extensions/agent/crdt/docFrameClient'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)
const SEED_INTERIOR_IDS = subgraphWorkflow.definitions.subgraphs[0].nodes.map(
  (node) => String(node.id),
)

interface InteriorShape {
  nodes: string[]
  links: string[]
}

function isIoNode(id: string | number): boolean {
  return Number(id) < 0
}

function nodeLabel(id: string, type: string): string {
  return SEED_INTERIOR_IDS.includes(id) ? type : `new ${type}`
}

function documentShape(host: HostDoc): InteriorShape {
  const definition = zComfyWorkflow.parse(host.projection()).definitions
    ?.subgraphs[0]
  if (!definition) throw new Error('Missing subgraph definition')
  const labelOf = new Map(
    definition.nodes.map((node) => [
      String(node.id),
      nodeLabel(String(node.id), node.type),
    ]),
  )
  return {
    nodes: [...labelOf.values()].sort((a, b) => a.localeCompare(b)),
    links: (definition.links ?? [])
      .filter((link) => !isIoNode(link.origin_id) && !isIoNode(link.target_id))
      .map(
        (link) =>
          `${labelOf.get(String(link.origin_id))}:${link.origin_slot}->${labelOf.get(String(link.target_id))}:${link.target_slot}`,
      )
      .sort(),
  }
}

function canvasShape(page: Page, seedIds: string[]): Promise<InteriorShape> {
  return page.evaluate((seedIds) => {
    const graph = window.app!.canvas.graph!
    const labelOf = new Map<string, string>(
      graph.nodes.map((node) => [
        String(node.id),
        seedIds.includes(String(node.id)) ? node.type : `new ${node.type}`,
      ]),
    )
    return {
      nodes: [...labelOf.values()].sort((a, b) => a.localeCompare(b)),
      links: [...graph.links.values()]
        .filter(
          (link) => Number(link.origin_id) >= 0 && Number(link.target_id) >= 0,
        )
        .map(
          (link) =>
            `${labelOf.get(String(link.origin_id))}:${link.origin_slot}->${labelOf.get(String(link.target_id))}:${link.target_slot}`,
        )
        .sort(),
    }
  }, seedIds)
}

function rejectedHumanOps(tab: Tab) {
  return tab.socket
    .humanOpOutcomes()
    .filter(({ outcome }) => outcome === 'rejected')
}

function humanAdd(
  page: Page,
  type: string,
  pos: [number, number],
): Promise<string> {
  return page.evaluate(
    ({ type, pos }) => {
      const node = window.LiteGraph!.createNode(type)!
      node.pos = pos
      window.app!.canvas.graph!.add(node)
      return String(node.id)
    },
    { type, pos },
  )
}

function humanConnect(
  page: Page,
  from: string,
  to: string,
  toSlot: number,
): Promise<void> {
  return page.evaluate(
    ({ from, to, toSlot }) => {
      const graph = window.app!.canvas.graph!
      graph.getNodeById(from)!.connect(0, graph.getNodeById(to), toSlot)
    },
    { from: toNodeId(from), to: toNodeId(to), toSlot },
  )
}

interface Tab {
  page: Page
  socket: AgentFollowerHostSocket
  nodes: VueNodeHelpers
  seedIds: string[]
}

async function openTab(
  browser: Browser,
  agentFlagEnabled: boolean,
  host: HostDoc,
  sockets: AgentFollowerHostSocket[],
  seed: WorkflowJSON = subgraphWorkflow,
  shownInteriorId = INTERIOR_ID,
  workflowId = AGENT_SUBGRAPH_WORKFLOW_ID,
): Promise<{ tab: Tab; close: () => Promise<void> }> {
  const index = sockets.length
  const context = await browser.newContext()
  const page = await context.newPage()
  const socket = new AgentFollowerHostSocket(
    page,
    workflowId,
    host,
    'hold',
    (frame) => {
      for (const peer of sockets) peer.send(frame)
    },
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
        message_id: `25406300-0000-4000-8000-00000000000${index}`,
        thread_id: `25406300-0000-4000-8000-00000000001${index}`,
        workflow_id: workflowId,
      })
      await mockWorkflowPersistence(page, workflowId)
    },
  })
  await loadSeedIntoActiveTab(page, seed)
  const seedIds = await page.evaluate(
    (id) =>
      window
        .app!.canvas.graph!.rootGraph.subgraphs.get(id)!
        .nodes.map((node) => String(node.id)),
    subgraphWorkflow.definitions.subgraphs[0].id,
  )
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('Edit inside the subgraph')
  await socket.waitForSubscribe()
  const nodes = new VueNodeHelpers(page)
  await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
  await nodes.enterSubgraph(HOST_ID)
  await expect(nodes.getNodeLocator(shownInteriorId)).toBeVisible()
  return { tab: { page, socket, nodes, seedIds }, close: () => context.close() }
}

async function openTwoTabs(
  browser: Browser,
  agentFlagEnabled: boolean,
  host: HostDoc,
  seed: WorkflowJSON = subgraphWorkflow,
): Promise<{ tabs: [Tab, Tab]; close: () => Promise<void> }> {
  const sockets: AgentFollowerHostSocket[] = []
  const first = await openTab(browser, agentFlagEnabled, host, sockets, seed)
  const second = await openTab(browser, agentFlagEnabled, host, sockets, seed)
  return {
    tabs: [first.tab, second.tab],
    close: async () => {
      await first.close()
      await second.close()
    },
  }
}

function pendingEditWorkflow(samplerId: string) {
  const seed = structuredClone(subgraphWorkflow)
  const definition = seed.definitions.subgraphs[0]
  const renumber = (id: number) => (id === 11 ? Number(samplerId) : id)
  definition.nodes = definition.nodes.map((node) => ({
    ...node,
    id: renumber(node.id),
  }))
  definition.links = definition.links.map((link) => ({
    ...link,
    target_id: renumber(link.target_id),
  }))
  definition.state.lastNodeId = Number(samplerId)
  return seed
}

const SAMPLER_SLOTS = { steps: 2, cfg: 3 } as const
type SamplerWidget = keyof typeof SAMPLER_SLOTS

function pendingInterior(host: HostDoc, samplerId: string) {
  const definitions = () =>
    zComfyWorkflow.parse(host.projection()).definitions!.subgraphs
  const definitionId = definitions()[0].id
  const definitionOf = () => {
    const definition = definitions().find(({ id }) => id === definitionId)
    assert(definition)
    return definition
  }
  const docSampler = () => {
    const sampler = definitionOf().nodes.find((n) => String(n.id) === samplerId)
    assert(Array.isArray(sampler?.widgets_values))
    return { sampler, values: sampler.widgets_values }
  }
  const live = (tab: Tab, widget: SamplerWidget) =>
    tab.page.evaluate(
      ({ definitionId, widget }) =>
        window
          .app!.canvas.graph!.rootGraph.subgraphs.get(definitionId)
          ?.nodes.find((node) => node.type === 'KSampler')
          ?.widgets?.find((w) => w.name === widget)?.value,
      { definitionId: definitionOf().id, widget },
    )
  return {
    live,
    doc: (widget: SamplerWidget) => docSampler().values[SAMPLER_SLOTS[widget]],
    async type(tab: Tab, widget: SamplerWidget, value: number) {
      const box = tab.nodes
        .getNodeLocator(samplerId)
        .getByRole('spinbutton', { name: widget })
      await box.fill(String(value))
      await box.press('Enter')
      await expect.poll(() => tab.socket.heldClientOps().length).toBe(1)
    },
    async expect(tabs: Tab[], widget: SamplerWidget, values: number[]) {
      await expect
        .poll(() => Promise.all(tabs.map((tab) => live(tab, widget))), {
          timeout: 15_000,
        })
        .toEqual(values)
    },
    redefine(changes: Partial<Record<SamplerWidget, number>>) {
      const definition = structuredClone(definitionOf())
      const sampler = definition.nodes.find((n) => String(n.id) === samplerId)
      assert(Array.isArray(sampler?.widgets_values))
      for (const [widget, value] of Object.entries(changes))
        sampler.widgets_values[SAMPLER_SLOTS[widget as SamplerWidget]] = value
      for (let attempt = 0; attempt < 4096; attempt++) {
        const frame = host.applyIfAccepted([
          {
            op: 'define_subgraph',
            subgraph_id: definition.id,
            subgraph_definition: {
              ...definition,
              name: `${definition.name} ${attempt}`,
            },
          },
        ])
        if (frame) return frame
      }
      throw new Error('No replacement ordered after the stored definition')
    },
  }
}

function applyOrdered(
  host: HostDoc,
  operations: Parameters<HostDoc['applyIfAccepted']>[0],
): HostFrame {
  for (let attempt = 0; attempt < 4096; attempt++) {
    const frame = host.applyIfAccepted(operations)
    if (frame) return frame
  }
  throw new Error('No mint of these ops applied in full')
}

function hostIds(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    window
      .app!.canvas.graph!.rootGraph.nodes.filter((node) =>
        node.isSubgraphNode(),
      )
      .map((node) => String(node.id)),
  )
}

async function redraw(page: Page): Promise<void> {
  await page.evaluate(() => window.app!.canvas.setDirty(true, true))
  await nextFrame(page)
}

function drain(tab: Tab): WireOpEnvelope[] {
  const judged: WireOpEnvelope[] = []
  while (tab.socket.heldClientOps().length > 0)
    judged.push(...tab.socket.releaseHeldClientOps())
  return judged
}

async function deliverPeerLink(from: Tab, to: Tab, y: number): Promise<void> {
  const prompt = await humanAdd(from.page, 'CLIPTextEncode', [100, y])
  const sampler = await humanAdd(from.page, 'KSampler', [500, y])
  await humanConnect(from.page, prompt, sampler, 1)
  await expect
    .poll(async () => {
      drain(from)
      return (await canvasShape(to.page, to.seedIds)).links
    })
    .toHaveLength(1)
}

function liveIdOfType(page: Page, type: string): Promise<string> {
  return page.evaluate(
    (type) =>
      String(
        window.app!.canvas.graph!.nodes.find((node) => node.type === type)!.id,
      ),
    type,
  )
}

function interiorTypes(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    window
      .app!.canvas.graph!.nodes.map((node) => node.type)
      .sort((a, b) => a.localeCompare(b)),
  )
}

function heldDeletes(tab: Tab): { node_id: string; path: unknown }[] {
  return tab.socket
    .heldClientOps()
    .filter(({ op }) => op === 'delete_node')
    .map((op) => ({
      node_id: 'node_id' in op ? String(op.node_id) : '',
      path: 'path' in op ? op.path : undefined,
    }))
}

async function expectHostSurvives(host: HostDoc, tabs: Tab[]): Promise<void> {
  expect(host.projection().nodes.map((node) => String(node.id))).toContain(
    HOST_ID,
  )
  for (const { page } of tabs)
    expect(
      await page.evaluate(
        (id) =>
          window
            .app!.canvas.graph!.rootGraph.getNodeById(id)
            ?.isSubgraphNode() ?? false,
        toNodeId(HOST_ID),
      ),
    ).toBe(true)
}

function ambiguousSamplerWorkflow(): typeof subgraphWorkflow {
  type LooseNode = { id: number; pos: number[] } & Record<string, unknown>
  const workflow = structuredClone(subgraphWorkflow) as unknown as {
    nodes: LooseNode[]
    last_node_id: number
    definitions: {
      subgraphs: { nodes: LooseNode[]; state: Record<string, unknown> }[]
    }
  }
  const definition = workflow.definitions.subgraphs[0]
  const sampler = definition.nodes.find((node) => node.type === 'KSampler')!
  const unlinked = (slots: unknown, key: 'link' | 'links') =>
    (slots as Record<string, unknown>[]).map((slot) => ({
      ...slot,
      [key]: key === 'link' ? null : [],
    }))
  const twin: LooseNode = {
    ...structuredClone(sampler),
    id: 12,
    pos: [sampler.pos[0], sampler.pos[1] + 400],
    inputs: unlinked(sampler.inputs, 'link'),
    outputs: unlinked(sampler.outputs, 'links'),
  }
  definition.nodes.push(twin)
  workflow.nodes.push({ ...structuredClone(twin), pos: [0, 600] })
  workflow.last_node_id = 12
  definition.state = { ...definition.state, lastNodeId: 12 }
  return workflow as unknown as typeof subgraphWorkflow
}

const CONTENT_TWIN_DOC_ID = 20
const CONTENT_TWIN_LIVE_ID = 42

/**
 * The document holds an unlinked prompt 20 that no root node collides with.
 * The canvas the tab opens holds the user's own prompt 42 in its place, with
 * the same position and text: content matches, but nothing says LiteGraph
 * renumbered 20 to 42.
 */
function contentTwinWorkflows(): {
  doc: typeof subgraphWorkflow
  canvas: typeof subgraphWorkflow
} {
  type LooseNode = {
    id: number
    pos: number[]
    inputs: Record<string, unknown>[]
    outputs: Record<string, unknown>[]
  } & Record<string, unknown>
  const withPrompt = (id: number) => {
    const workflow = structuredClone(subgraphWorkflow) as unknown as {
      definitions: {
        subgraphs: { nodes: LooseNode[]; state: Record<string, unknown> }[]
      }
    }
    const definition = workflow.definitions.subgraphs[0]
    const prompt = definition.nodes.find((node) => node.id === 10)
    assert(prompt, 'Subgraph asset is missing prompt 10')
    definition.nodes.push({
      ...structuredClone(prompt),
      id,
      pos: [prompt.pos[0], prompt.pos[1] + 640],
      widgets_values: ['the user placed this prompt'],
      inputs: prompt.inputs.map((input) => ({ ...input, link: null })),
      outputs: prompt.outputs.map((output) => ({ ...output, links: [] })),
    })
    definition.state = { ...definition.state, lastNodeId: id }
    return workflow as unknown as typeof subgraphWorkflow
  }
  return {
    doc: withPrompt(CONTENT_TWIN_DOC_ID),
    canvas: withPrompt(CONTENT_TWIN_LIVE_ID),
  }
}

async function expectConverged(host: HostDoc, tabs: Tab[]): Promise<void> {
  await expect
    .poll(
      async () => {
        for (const tab of tabs) drain(tab)
        const doc = documentShape(host)
        const expected = JSON.stringify(doc)
        const canvases = await Promise.all(
          tabs.map(({ page, seedIds }) => canvasShape(page, seedIds)),
        )
        return canvases.every((canvas) => JSON.stringify(canvas) === expected)
          ? 'converged'
          : { doc, canvases }
      },
      { timeout: 15_000 },
    )
    .toBe('converged')
}

const SECOND_DEFINITION_ID = '7d1c2f0e-5a4b-4c3d-9e8f-26026a698000'
const SECOND_HOST_ID = 12

function withSecondDefinition(): WorkflowJSON {
  const seed = structuredClone(subgraphWorkflow)
  const [definition] = seed.definitions.subgraphs
  const [instance] = seed.nodes
  seed.definitions.subgraphs.push({
    ...structuredClone(definition),
    id: SECOND_DEFINITION_ID,
    name: 'Second Subgraph',
    inputs: [],
    outputs: [],
    widgets: [],
    nodes: [],
    links: [],
  })
  seed.nodes.push({
    ...structuredClone(instance),
    id: SECOND_HOST_ID,
    type: SECOND_DEFINITION_ID,
    pos: [400, 900],
    inputs: [],
    widgets_values: [],
  })
  seed.last_node_id = SECOND_HOST_ID
  return seed
}

const REPLACEMENT_ENCODER_ID = 50

function encoderAdd(
  host: HostDoc,
  id: number,
  pos: [number, number],
  inSubgraph: boolean,
): Parameters<HostDoc['apply']>[0][number] {
  const encoder = zComfyWorkflow
    .parse(host.projection())
    .definitions?.subgraphs[0].nodes.find(
      (node) => String(node.id) === INTERIOR_ID,
    )
  if (!encoder) throw new Error('Missing seed encoder')
  return {
    op: 'add_node',
    ...(inSubgraph ? { path: [HOST_ID] } : {}),
    node_id: id,
    class_type: encoder.type,
    pos,
    node: {
      ...encoder,
      id,
      pos,
      inputs: encoder.inputs?.map((input) => ({ ...input, link: null })),
      outputs: encoder.outputs?.map((output) => ({ ...output, links: [] })),
    },
  }
}

function interiorTypeCounts(page: Page): Promise<Record<string, number>> {
  return page.evaluate(() => {
    const counts: Record<string, number> = {}
    for (const node of window.app!.canvas.graph!.nodes)
      counts[node.type] = (counts[node.type] ?? 0) + 1
    return counts
  })
}

interface SeedDefinition {
  id: string
  name: string
  nodes: { id: string | number }[]
  links?: { origin_id: string | number; target_id: string | number }[]
}

function withoutInterior(nodeId: number) {
  return (definition: SeedDefinition): SeedDefinition => ({
    ...definition,
    nodes: definition.nodes.filter(
      (node) => String(node.id) !== String(nodeId),
    ),
    links: definition.links?.filter(
      (link) =>
        String(link.origin_id) !== String(nodeId) &&
        String(link.target_id) !== String(nodeId),
    ),
  })
}

function documentInputWires(host: HostDoc): string[] {
  const definition = zComfyWorkflow.parse(host.projection()).definitions
    ?.subgraphs[0]
  if (!definition) throw new Error('Missing subgraph definition')
  return (definition.links ?? [])
    .filter((link) => Number(link.origin_id) === -10)
    .map((link) => {
      const target = definition.nodes.find(
        (node) => String(node.id) === String(link.target_id),
      )
      return `${definition.inputs?.[link.origin_slot]?.name}->${target?.type}:${target?.inputs?.[link.target_slot]?.name}`
    })
    .sort()
}

function canvasInputWires(page: Page) {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph!
    if (!('inputs' in graph)) throw new Error('Canvas is not in a subgraph')
    const subgraph = graph as typeof graph & {
      inputs: { name: string; linkIds: number[] }[]
      asSerialisable(): {
        links?: { id: number; origin_id: number }[]
      }
    }
    const wires = [...subgraph.links.values()].filter(
      (link) => Number(link.origin_id) === -10,
    )
    const label = (link: (typeof wires)[number]) => {
      const target = subgraph.getNodeById(link.target_id)
      return `${subgraph.inputs[link.origin_slot]?.name}->${target?.type}:${target?.inputs[link.target_slot]?.name}`
    }
    const saved = new Set(
      (subgraph.asSerialisable().links ?? [])
        .filter((link) => Number(link.origin_id) === -10)
        .map((link) => link.id),
    )
    return {
      live: wires.map(label).sort(),
      saved: wires
        .filter((link) => saved.has(link.id))
        .map(label)
        .sort(),
      listed: subgraph.inputs.map(
        ({ name, linkIds }) => `${name}:${linkIds.length}`,
      ),
    }
  })
}

function replaceSeedDefinition(
  host: HostDoc,
  edit: (definition: SeedDefinition) => SeedDefinition = (d) => d,
): Parameters<HostDoc['apply']>[0][number] {
  const definition = edit(
    JSON.parse(
      JSON.stringify(
        zComfyWorkflow.parse(host.projection()).definitions?.subgraphs[0],
      ),
    ) as SeedDefinition,
  )
  for (let attempt = 0; attempt < 4096; attempt++) {
    const define = {
      op: 'define_subgraph',
      subgraph_id: definition.id,
      subgraph_definition: { ...definition, name: `replacement ${attempt}` },
    } as Parameters<HostDoc['apply']>[0][number]
    if (host.wouldApply([define])) return define
  }
  throw new Error('No replacement digest ordered after the stored one')
}

function interiorSeedCopyAdd(
  host: HostDoc,
  type: string,
  id: number,
  pos: [number, number],
): Parameters<HostDoc['apply']>[0][number] {
  const seed = zComfyWorkflow
    .parse(host.projection())
    .definitions?.subgraphs[0].nodes.find(
      (node) =>
        node.type === type && SEED_INTERIOR_IDS.includes(String(node.id)),
    )
  if (!seed) throw new Error(`Missing seed ${type}`)
  return {
    op: 'add_node',
    path: [HOST_ID],
    node_id: id,
    class_type: seed.type,
    pos,
    node: {
      ...seed,
      id,
      pos,
      inputs: seed.inputs?.map((input) => ({ ...input, link: null })),
      outputs: seed.outputs?.map((output) => ({ ...output, links: [] })),
    },
  }
}

async function expectInteriorTypes(
  tabs: Tab[],
  visibleId: string,
  counts: Record<string, number>,
): Promise<void> {
  await Promise.all(
    tabs.map(({ nodes }) =>
      expect(nodes.getNodeLocator(visibleId)).toBeVisible(),
    ),
  )
  await Promise.all(
    tabs.map(({ page }) =>
      expect.poll(() => interiorTypeCounts(page)).toEqual(counts),
    ),
  )
}

function replaceSeedEncoder(host: HostDoc): void {
  const definition = zComfyWorkflow.parse(host.projection()).definitions
    ?.subgraphs[0]
  const encoder = definition?.nodes.find(
    (node) => String(node.id) === INTERIOR_ID,
  )
  const sampler = definition?.nodes.find((node) => node.type === 'KSampler')
  if (!definition || !encoder || !sampler)
    throw new Error('Missing seed encoder or sampler')
  const id = REPLACEMENT_ENCODER_ID
  host.apply([
    {
      op: 'delete_node',
      path: [HOST_ID],
      node_id: INTERIOR_ID,
      removed_links: (definition.links ?? [])
        .filter(
          (link) =>
            String(link.origin_id) === INTERIOR_ID ||
            String(link.target_id) === INTERIOR_ID,
        )
        .map((link) => link.id),
    },
    {
      op: 'add_node',
      path: [HOST_ID],
      node_id: id,
      class_type: encoder.type,
      pos: [100, 900],
      node: {
        ...encoder,
        id,
        pos: [100, 900],
        inputs: encoder.inputs?.map((input) => ({ ...input, link: null })),
        outputs: encoder.outputs?.map((output) => ({ ...output, links: [] })),
      },
    },
    {
      op: 'connect',
      path: [HOST_ID],
      link_id: 60,
      from_node: id,
      from_slot: 0,
      to_node: Number(sampler.id),
      to_slot: 1,
      link_type: 'CONDITIONING',
    },
  ])
}

function seedWithInstanceTitle(
  title: string | undefined,
): typeof subgraphWorkflow {
  const seed = structuredClone(subgraphWorkflow)
  const id = subgraphWorkflow.definitions.subgraphs[0].id
  return {
    ...seed,
    nodes: seed.nodes.map((node) =>
      title !== undefined && node.type === id ? { ...node, title } : node,
    ),
  }
}

function savedNameAndTitle(page: Page, definitionId: string) {
  return page.evaluate((id) => {
    const root = window.app!.canvas.graph!.rootGraph
    const out = root.serialize() as {
      definitions?: { subgraphs: { id: string; name: string }[] }
    }
    return {
      name: out.definitions?.subgraphs.find((d) => d.id === id)?.name,
      title: root.nodes.find((n) => n.type === id)?.title,
    }
  }, definitionId)
}

/** The host's seed definition with its sampler and text encoder. */
function seedNodes(host: HostDoc) {
  const definition = zComfyWorkflow.parse(host.projection()).definitions
    ?.subgraphs[0]
  const sampler = definition?.nodes.find((node) => node.type === 'KSampler')
  const encoder = definition?.nodes.find(
    (node) => String(node.id) === INTERIOR_ID,
  )
  if (!definition || !sampler || !encoder)
    throw new Error('Missing seed sampler or encoder')
  return { definition, sampler, encoder }
}

function sendToAll(tabs: readonly Tab[], frame: HostFrame): void {
  for (const { socket } of tabs) socket.send(frame)
}

/** The source and route of the one interior connect in `ops`. */
function connectRoute(ops: readonly WireOpEnvelope[]) {
  const op: Record<string, unknown> = {
    ...ops.find(({ op }) => op === 'connect'),
  }
  return { from_node: String(op.from_node), path: op.path }
}

function outboundSeed(collision: boolean) {
  const seed = structuredClone(subgraphWorkflow)
  const def = seed.definitions.subgraphs[0]
  const sampler = def.nodes.find((n) => n.type === 'KSampler')!
  if (!collision) {
    for (const link of def.links)
      if (link.target_id === sampler.id) link.target_id = 9
    sampler.id = 9
  }
  return { seed, sampler }
}

const ROOT_COLLIDER_ID = 30

/**
 * The asset with the seed sampler under document id 30 and a root prompt
 * 30 the user can delete, so loading renumbers the sampler and the
 * collision that explains it can go away. `samplerLinks: false` drops the
 * sampler's links from the definition; `extraLink` adds a link from the
 * encoder to the sampler's positive input under that id.
 */
function collidingRootSamplerWorkflow({
  samplerLinks = true,
  extraLink,
}: { samplerLinks?: boolean; extraLink?: number } = {}): WorkflowJSON {
  type LooseNode = {
    id: number
    inputs?: Record<string, unknown>[]
    outputs?: Record<string, unknown>[]
  } & Record<string, unknown>
  type LooseLink = {
    id: number
    origin_id: number
    origin_slot: number
    target_id: number
    target_slot: number
    type: string
  }
  const workflow = structuredClone(subgraphWorkflow) as unknown as {
    nodes: LooseNode[]
    last_node_id: number
    definitions: {
      subgraphs: {
        nodes: LooseNode[]
        links: LooseLink[]
        inputs: { linkIds?: number[] }[]
        state: Record<string, unknown>
      }[]
    }
  }
  const definition = workflow.definitions.subgraphs[0]
  const sampler = definition.nodes.find((node) => node.type === 'KSampler')
  const encoder = definition.nodes.find(
    (node) => String(node.id) === INTERIOR_ID,
  )
  assert(sampler && encoder, 'Subgraph asset is missing its sampler or encoder')
  const oldId = sampler.id
  sampler.id = ROOT_COLLIDER_ID
  for (const link of definition.links)
    if (link.target_id === oldId) link.target_id = ROOT_COLLIDER_ID
  function removeSamplerLinks(target: LooseNode) {
    const dropped = new Set(
      definition.links
        .filter((link) => link.target_id === ROOT_COLLIDER_ID)
        .map((link) => link.id),
    )
    definition.links = definition.links.filter((link) => !dropped.has(link.id))
    for (const input of definition.inputs)
      input.linkIds = (input.linkIds ?? []).filter((id) => !dropped.has(id))
    for (const input of target.inputs ?? []) input.link = null
  }
  function addSamplerLink(
    source: LooseNode,
    target: LooseNode,
    extraLink: number,
  ) {
    definition.links.push({
      id: extraLink,
      origin_id: source.id,
      origin_slot: 0,
      target_id: ROOT_COLLIDER_ID,
      target_slot: 1,
      type: 'CONDITIONING',
    })
    const output = source.outputs?.[0]
    if (output)
      output.links = [...((output.links as number[] | null) ?? []), extraLink]
    const input = target.inputs?.[1]
    if (input) input.link = extraLink
    definition.state = { ...definition.state, lastLinkId: extraLink }
  }
  if (!samplerLinks) removeSamplerLinks(sampler)
  if (extraLink !== undefined) addSamplerLink(encoder, sampler, extraLink)
  const root = workflow.nodes[0]
  workflow.nodes.push({
    ...structuredClone(encoder),
    id: ROOT_COLLIDER_ID,
    pos: [0, 900],
    inputs: (encoder.inputs ?? []).map((slot) => ({ ...slot, link: null })),
    outputs: (encoder.outputs ?? []).map((slot) => ({ ...slot, links: [] })),
  })
  assert(root, 'Subgraph asset is missing its host')
  workflow.last_node_id = ROOT_COLLIDER_ID
  definition.state = { ...definition.state, lastNodeId: ROOT_COLLIDER_ID }
  return workflow as unknown as WorkflowJSON
}

/** Deletes root node `id` from the tab's root graph, as the user would. */
async function removeRootNode(page: Page, id: number): Promise<void> {
  await page.evaluate((id) => {
    const root = window.app!.canvas.graph!.rootGraph
    root.remove(root.getNodeById(id)!)
  }, toNodeId(id))
}

/**
 * Restarts the lineage on `tab` from `host`, then waits until the tab shows
 * an edit the new lineage makes after its first frame, so that frame has
 * been applied.
 */
async function resetLineage(
  tab: Tab,
  host: HostDoc,
  lineageSeq = 2,
): Promise<void> {
  const subscribes = tab.socket.subscribeCount()
  tab.socket.addWorkflow(AGENT_SUBGRAPH_WORKFLOW_ID, host)
  tab.socket.send({
    type: 'doc_reset',
    data: {
      v: DOC_PROTOCOL_VERSION,
      workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      seq: 1,
      lineage_seq: lineageSeq,
      actor: 'system:test-reset',
    },
  })
  await expect
    .poll(() => tab.socket.subscribeCount())
    .toBeGreaterThan(subscribes)
  await deliverMarked(
    tab,
    host,
    [],
    lineageSeq === 2
      ? 'the new lineage edited this prompt'
      : `lineage ${lineageSeq} edited this prompt`,
  )
}

/**
 * Resets `tab` to `build(seq)` for each lineage in `lineageSeqs`, in order,
 * and returns the last host, or `current` when there is none.
 */
async function resetLineages(
  tab: Tab,
  current: HostDoc,
  lineageSeqs: readonly number[],
  build: (lineageSeq: number) => HostDoc,
): Promise<HostDoc> {
  let host = current
  for (const lineageSeq of lineageSeqs) {
    host = build(lineageSeq)
    await resetLineage(tab, host, lineageSeq)
  }
  return host
}

/**
 * Sends `operations` from `host` in one frame with an edit of the encoder's
 * text, and waits until the tab shows that text, so the frame was applied.
 */
async function deliverMarked(
  tab: Tab,
  host: HostDoc,
  operations: Parameters<HostDoc['apply']>[0],
  text: string,
): Promise<void> {
  tab.socket.send(
    host.apply([
      ...operations,
      {
        op: 'set_widget',
        node_id: Number(INTERIOR_ID),
        widget: 'text',
        inner_widget: 'text',
        value: text,
        path: [HOST_ID, INTERIOR_ID],
      },
    ]),
  )
  await expect
    .poll(() =>
      tab.page.evaluate(
        (id) => window.app!.canvas.graph!.getNodeById(id)?.widgets?.[0]?.value,
        toNodeId(INTERIOR_ID),
      ),
    )
    .toBe(text)
}

test.describe(
  'Agent subgraph-interior creates and links across two tabs',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050: a connect
    // from the seed sampler LiteGraph renumbered (doc 11 -> live 12, because
    // the root host is 11) is minted under its document id; the control keeps
    // its id.
    ;[true, false].forEach((collision) => {
      test(`outbound LATENT from the ${collision ? 'renumbered' : 'unrenumbered'} seed sampler survives late join and reload`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(180000)
        const { seed, sampler } = outboundSeed(collision)
        const host = agentSubgraphHostDoc(seed)
        const sockets: AgentFollowerHostSocket[] = []
        const first = await openTab(
          browser,
          agentFlagEnabled,
          host,
          sockets,
          seed,
        )
        const closes = [first.close]
        try {
          const a = first.tab
          const source = await liveIdOfType(a.page, 'KSampler')
          expect(source !== String(sampler.id)).toBe(collision)
          const consumer = await humanAdd(a.page, 'KSampler', [850, 600])
          await expect
            .poll(() => {
              drain(a)
              return documentShape(host).nodes.length
            })
            .toBe(3)
          const cable = async (tab: Tab) => {
            await expect(tab.nodes.getNodeLocator(consumer)).toBeVisible()
            return tab.page.evaluate((id) => {
              const graph = window.app!.canvas.graph!
              const target = graph.getNodeById(id)!
              const origin = graph.nodes.find(
                (n) => n.type === 'KSampler' && n !== target,
              )!
              const link = target.getInputLink(3)
              return (
                !!link && link.origin_id === origin.id && link.origin_slot === 0
              )
            }, toNodeId(consumer))
          }
          await humanConnect(a.page, source, consumer, 3)
          await expect.poll(() => cable(a)).toBe(true)
          const ops: WireOpEnvelope[] = []
          const flush = () => {
            ops.push(...drain(a))
            return documentShape(host).links.length
          }
          await expect
            .configure({ soft: true })
            .poll(flush, { timeout: 3000 })
            .toBe(1)
          await redraw(a.page)
          flush()
          const late = await openTab(
            browser,
            agentFlagEnabled,
            host,
            sockets,
            seed,
          )
          closes.push(late.close)
          const lateCable = await cable(late.tab)
          flush()
          const reload = await openTab(
            browser,
            agentFlagEnabled,
            host,
            sockets,
            host.projection(),
          )
          closes.push(reload.close)
          const result = {
            editor: await cable(a),
            host: flush(),
            late: await cable(late.tab),
            reload: await cable(reload.tab),
          }
          expect(lateCable).toBe(true)
          expect(rejectedHumanOps(a)).toEqual([])
          expect(connectRoute(ops)).toEqual({
            from_node: String(sampler.id),
            path: [HOST_ID],
          })
          expect(result).toEqual({
            editor: true,
            host: 1,
            late: true,
            reload: true,
          })
        } finally {
          await Promise.all(closes.map((close) => close()))
        }
      })
    })

    const seedId = subgraphWorkflow.definitions.subgraphs[0].inputs[6].id
    for (const { change, expected } of [
      { change: 'removed', expected: null },
      {
        change: 'reordered',
        expected: [-10, 7, 'seed', 'INT', 'INT'],
      },
      {
        change: 'duplicated',
        expected: [-10, 7, 'seed', 'INT', 'INT'],
      },
      { change: 'retyped', expected: null },
    ])
      test(
        'FRONT-5428 restores only the original seed after refusal when the input is ' +
          change,
        async ({ browser, agentFlagEnabled }) => {
          test.setTimeout(120000)
          const host = agentSubgraphHostDoc()
          const { tabs, close } = await openTwoTabs(
            browser,
            agentFlagEnabled,
            host,
          )
          const [a, b] = tabs
          async function source({ page, seedIds }: Tab) {
            return page.evaluate((seedIds) => {
              const graph = window.app!.canvas.graph!
              const g = graph.rootGraph.subgraphs.get(graph.id)!
              const sink = g.nodes.find(
                (n) => n.type === 'KSampler' && seedIds.includes(String(n.id)),
              )!
              const input = sink.inputs.find((i) => i.name === 'seed')!
              const link =
                input.link == null ? undefined : g.links.get(input.link)
              return link
                ? [
                    Number(link.origin_id),
                    link.origin_slot,
                    g.inputs[link.origin_slot]?.name,
                    g.inputs[link.origin_slot]?.type,
                    input.type,
                  ]
                : null
            }, seedIds)
          }
          try {
            expect(await source(a)).toEqual([-10, 6, 'seed', 'INT', 'INT'])

            const refused =
              await test.step('the first tab stages a refused add', async () => {
                a.socket.rejectHumanBatches(1, { held: true })
                const id = await humanAdd(a.page, 'CLIPTextEncode', [100, 600])
                await expect(a.nodes.getNodeLocator(id)).toBeVisible()
                await expect.poll(() => a.socket.heldRejectionCount()).toBe(1)
                return id
              })

            await test.step(`the first tab's seed input is ${change}`, async () => {
              await a.page.evaluate((change) => {
                const graph = window.app!.canvas.graph!
                const g = graph.rootGraph.subgraphs.get(graph.id)!
                if (change === 'duplicated') {
                  const original = g.inputs.find((i) => i.name === 'seed')!
                  g.addInput('seed', 'INT')
                  original.disconnect()
                  return
                }
                g.addInput('other', 'STRING')
                g.removeInput(g.inputs.find((i) => i.name === 'seed')!)
                if (change === 'reordered') g.addInput('seed', 'INT')
                if (change === 'retyped') g.addInput('seed', 'STRING')
              }, change)
              expect(await source(a)).toBeNull()
            })

            await test.step('an edit from the second tab reaches the first tab', () =>
              deliverPeerLink(b, a, 900))

            await test.step('the refusal is released and only the original seed is restored', async () => {
              a.socket.releaseRejections()
              await expect(a.nodes.getNodeLocator(refused)).toHaveCount(0)
              await expectConverged(host, tabs)
              expect(await Promise.all(tabs.map(source))).toEqual([
                expected,
                [-10, 6, 'seed', 'INT', 'INT'],
              ])
              const connectedId = await a.page.evaluate(() => {
                const graph = window.app!.canvas.graph!
                return graph.rootGraph.subgraphs.get(graph.id)!.inputs[7]?.id
              })
              expect(connectedId === seedId).toBe(change === 'duplicated')
            })
          } finally {
            await close()
          }

          await test.step('two fresh tabs subscribing from the original workflow show the accepted additions', async () => {
            const accepted = documentShape(host)
            expect(accepted.links).toEqual([
              'new CLIPTextEncode:0->new KSampler:1',
            ])
            const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
            try {
              await expect
                .poll(
                  () =>
                    Promise.all(
                      fresh.tabs.map(({ page, seedIds }) =>
                        canvasShape(page, seedIds),
                      ),
                    ),
                  { timeout: 15_000 },
                )
                .toEqual([accepted, accepted])
              expect(await Promise.all(fresh.tabs.map(source))).toEqual([
                [-10, 6, 'seed', 'INT', 'INT'],
                [-10, 6, 'seed', 'INT', 'INT'],
              ])
            } finally {
              await fresh.close()
            }
          })
        },
      )

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5025242943
    test('fresh tabs retain a peer replacement', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = agentSubgraphHostDoc()
      host.apply([
        {
          op: 'connect',
          path: ['11'],
          link_id: 30,
          from_node: 10,
          from_slot: 0,
          to_node: 11,
          to_slot: 1,
          link_type: 'CONDITIONING',
        },
      ])
      expect(documentShape(host).links).toEqual([
        'CLIPTextEncode:0->KSampler:1',
      ])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await Promise.all(
          fresh.tabs.map(async ({ page, nodes }) => {
            await expect
              .poll(() =>
                page.evaluate(() => {
                  const graph = window.app!.canvas.graph!
                  const sink = graph.nodes.find((n) => n.type === 'KSampler')!
                  return [...graph.links.values()]
                    .filter(
                      (l) => l.target_id === sink.id && l.target_slot === 1,
                    )
                    .map((l) => [
                      String(l.origin_id),
                      l.origin_slot,
                      l.target_slot,
                    ])
                }),
              )
              .toEqual([['10', 0, 1]])
            const id = await humanAdd(page, 'CLIPTextEncode', [100, 900])
            await expect(nodes.getNodeLocator(id)).toBeVisible()
          }),
        )
      } finally {
        await fresh.close()
      }
    })

    test('fresh tabs omit a peer-deleted remapped seed sampler', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = agentSubgraphHostDoc()
      host.apply([
        {
          op: 'delete_node',
          path: ['11'],
          node_id: 11,
          removed_links: [12, 13, 14, 15, 16],
        },
      ])
      expect(documentShape(host).nodes).toEqual(['CLIPTextEncode'])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        const shapes = await Promise.all(
          fresh.tabs.map(({ page, seedIds }) => canvasShape(page, seedIds)),
        )
        test.fail(
          true,
          'FRONT-5428: the absent node has no durable mapping to the remapped live id',
        )
        expect(shapes).toEqual([documentShape(host), documentShape(host)])
      } finally {
        await fresh.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5052662431
    const sortedLabels = (labels: string[]) =>
      [...labels].sort((a, b) => a.localeCompare(b))
    const deleteJoins = [
      {
        join: 'before',
        order: async (
          ack: () => Promise<void>,
          joinLate: () => Promise<Tab>,
        ) => {
          const tab = await joinLate()
          await ack()
          return tab
        },
        lateNodes: (expected: string[]) => expected,
      },
      {
        join: 'after',
        order: (ack: () => Promise<void>, joinLate: () => Promise<Tab>) =>
          ack().then(joinLate),
        lateNodes: (expected: string[], type: string) =>
          sortedLabels([...expected, type]),
      },
    ]
    const deleteTargets = [
      {
        label: 'renumbered seed sampler',
        type: 'KSampler',
        kept: 'CLIPTextEncode',
        docId: (host: HostDoc) => String(seedNodes(host).sampler.id),
        expectLiveId: (liveId: string, docId: string) =>
          expect(liveId).not.toBe(docId),
        reopenShows: () => INTERIOR_ID,
      },
      {
        label: 'unchanged-id seed encoder',
        type: 'CLIPTextEncode',
        kept: 'KSampler',
        docId: (host: HostDoc) => String(seedNodes(host).encoder.id),
        expectLiveId: (liveId: string, docId: string) =>
          expect(liveId).toBe(docId),
        reopenShows: (replacementId: string) => replacementId,
      },
    ]
    for (const { join, order, lateNodes } of deleteJoins)
      for (const target of deleteTargets)
        test(`FE-5428 deletes the ${target.label} under its document id for a tab joining ${join} the host acknowledges it`, async ({
          browser,
          agentFlagEnabled,
        }) => {
          test.setTimeout(180000)
          const host = agentSubgraphHostDoc()
          const docId = target.docId(host)
          const sockets: AgentFollowerHostSocket[] = []
          const first = await openTab(browser, agentFlagEnabled, host, sockets)
          const closes = [first.close]
          try {
            const liveId = await liveIdOfType(first.tab.page, target.type)
            target.expectLiveId(liveId, docId)
            await first.tab.nodes.deleteNode(liveId)
            await expect(first.tab.nodes.getNodeLocator(liveId)).toBeHidden()
            const replacementId = await humanAdd(
              first.tab.page,
              target.type,
              [500, 960],
            )
            await expect
              .poll(() => heldDeletes(first.tab))
              .toEqual([{ node_id: docId, path: [HOST_ID] }])

            const expected = sortedLabels([target.kept, `new ${target.type}`])
            const late = await order(
              async () => {
                await expect
                  .poll(() => {
                    drain(first.tab)
                    return documentShape(host).nodes
                  })
                  .toEqual(expected)
                expect(rejectedHumanOps(first.tab)).toEqual([])
              },
              async () => {
                const opened = await openTab(
                  browser,
                  agentFlagEnabled,
                  host,
                  sockets,
                )
                closes.push(opened.close)
                return opened.tab
              },
            )
            await expectConverged(host, [first.tab])
            await expect
              .poll(
                async () => (await canvasShape(late.page, late.seedIds)).nodes,
              )
              .toEqual(lateNodes(expected, target.type))
            await expectHostSurvives(host, [first.tab, late])

            const reopened = await openTab(
              browser,
              agentFlagEnabled,
              host,
              sockets,
              host.projection(),
              target.reopenShows(replacementId),
            )
            closes.push(reopened.close)
            await expect
              .poll(() => interiorTypes(reopened.tab.page))
              .toEqual(sortedLabels([target.kept, target.type]))
            await expectHostSurvives(host, [reopened.tab])
            drain(reopened.tab)
            expect(documentShape(host).nodes).toEqual(expected)
          } finally {
            await Promise.all(closes.map((close) => close()))
          }
        })

    test('FE-5428 does not send the deletion of a renumbered seed sampler whose document id is ambiguous', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const workflow = ambiguousSamplerWorkflow()
      const host = agentSubgraphHostDoc(workflow)
      const sockets: AgentFollowerHostSocket[] = []
      const first = await openTab(
        browser,
        agentFlagEnabled,
        host,
        sockets,
        workflow,
      )
      try {
        const samplers = await first.tab.page.evaluate(() =>
          window
            .app!.canvas.graph!.nodes.filter((node) => node.type === 'KSampler')
            .map((node) => String(node.id)),
        )
        expect(samplers).toHaveLength(2)
        expect(samplers).not.toContain('11')
        expect(samplers).not.toContain('12')
        await first.tab.nodes.deleteNode(samplers[0])
        await expect(first.tab.nodes.getNodeLocator(samplers[0])).toBeHidden()
        await humanAdd(first.tab.page, 'CLIPTextEncode', [100, 960])
        await expect
          .poll(() =>
            first.tab.socket
              .heldClientOps()
              .filter(({ op }) => op === 'add_node'),
          )
          .toHaveLength(1)
        expect(heldDeletes(first.tab)).toEqual([])
        drain(first.tab)
        expect(rejectedHumanOps(first.tab)).toEqual([])
        expect(
          zComfyWorkflow
            .parse(host.projection())
            .definitions?.subgraphs[0].nodes.map((node) => node.type)
            .sort((a, b) => a.localeCompare(b)),
        ).toEqual(['CLIPTextEncode', 'CLIPTextEncode', 'KSampler', 'KSampler'])
        await expectHostSurvives(host, [first.tab])
      } finally {
        await first.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057854996
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057879856
    test('FE-5428 does not delete a document interior whose only tie to the deleted node is matching content', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const { doc, canvas } = contentTwinWorkflows()
      const host = agentSubgraphHostDoc(doc)
      const sockets: AgentFollowerHostSocket[] = []
      const first = await openTab(
        browser,
        agentFlagEnabled,
        host,
        sockets,
        canvas,
      )
      try {
        const own = String(CONTENT_TWIN_LIVE_ID)
        await expect(first.tab.nodes.getNodeLocator(own)).toBeVisible()
        await first.tab.nodes.deleteNode(own)
        await expect(first.tab.nodes.getNodeLocator(own)).toBeHidden()
        // A later add flushes the delete, if one were minted, ahead of it.
        const marker = await humanAdd(first.tab.page, 'KSampler', [100, 1400])
        await expect
          .poll(() =>
            first.tab.socket
              .heldClientOps()
              .map((op) => `${op.op} ${'node_id' in op ? op.node_id : ''}`),
          )
          .toEqual([`add_node ${marker}`])
        drain(first.tab)
        expect(rejectedHumanOps(first.tab)).toEqual([])
        expect(
          zComfyWorkflow
            .parse(host.projection())
            .definitions?.subgraphs[0].nodes.map((node) => String(node.id)),
        ).toContain(String(CONTENT_TWIN_DOC_ID))
        await expectHostSurvives(host, [first.tab])
      } finally {
        await first.close()
      }
    })

    /**
     * Deletes the renumbered seed sampler after its colliding root prompt is
     * gone and checks the outcome: with `expectDelete` the deletion goes out
     * under document id 30 and two tabs reopened from the saved workflow show
     * only the encoder; otherwise no deletion is sent and the document keeps
     * the sampler. `alsoKept` names other interiors, as `<id> <type>`, the
     * document still holds.
     */
    async function deleteSamplerAfterCollider(
      browser: Browser,
      agentFlagEnabled: boolean,
      tab: Tab,
      host: HostDoc,
      expectDelete: boolean,
      alsoKept: readonly string[] = [],
    ): Promise<void> {
      const docId = String(ROOT_COLLIDER_ID)
      const liveId = await liveIdOfType(tab.page, 'KSampler')
      expect(liveId).not.toBe(docId)
      await removeRootNode(tab.page, ROOT_COLLIDER_ID)
      // The root prompt's deletion reaches the host before the next edit.
      await expect
        .poll(() => heldDeletes(tab))
        .toEqual([{ node_id: docId, path: undefined }])
      drain(tab)
      await tab.nodes.deleteNode(liveId)
      await expect(tab.nodes.getNodeLocator(liveId)).toBeHidden()
      // A later add flushes the delete, if one were minted, ahead of it.
      const marker = await humanAdd(tab.page, 'CLIPTextEncode', [100, 1400])
      const sent: WireOpEnvelope[] = []
      const isMarker = (op: WireOpEnvelope) =>
        op.op === 'add_node' && 'node_id' in op && String(op.node_id) === marker
      await expect
        .poll(() => {
          if (tab.socket.heldClientOps().some(isMarker)) return true
          sent.push(...tab.socket.releaseHeldClientOps())
          return false
        })
        .toBe(true)
      sent.push(...drain(tab))
      expect(
        sent
          .filter(({ op }) => op === 'delete_node')
          .map((op) => ({
            node_id: 'node_id' in op ? String(op.node_id) : '',
            path: 'path' in op ? op.path : undefined,
          })),
      ).toEqual(expectDelete ? [{ node_id: docId, path: [HOST_ID] }] : [])
      expect(rejectedHumanOps(tab)).toEqual([])
      const interior = () =>
        zComfyWorkflow
          .parse(host.projection())
          .definitions?.subgraphs[0].nodes.map(
            (node) => `${node.id} ${node.type}`,
          )
          .sort((a, b) => a.localeCompare(b))
      const sorted = (labels: string[]) =>
        labels.sort((a, b) => a.localeCompare(b))
      const remaining = sorted([
        `${INTERIOR_ID} CLIPTextEncode`,
        `${marker} CLIPTextEncode`,
        ...alsoKept,
      ])
      expect(interior()).toEqual(
        expectDelete ? remaining : sorted([...remaining, `${docId} KSampler`]),
      )
      await expectHostSurvives(host, [tab])
      if (!expectDelete) return
      const reopened = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        host.projection(),
      )
      try {
        for (const { page } of reopened.tabs)
          await expect
            .poll(() => interiorTypes(page))
            .toEqual(['CLIPTextEncode', 'CLIPTextEncode'])
        await expectHostSurvives(host, reopened.tabs)
        for (const reopenedTab of reopened.tabs) drain(reopenedTab)
        expect(interior()).toEqual(remaining)
      } finally {
        await reopened.close()
      }
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5058253413
    ;[true, false].forEach((linked) => {
      test(`FE-5428 ${linked ? 'deletes a link-proven' : 'does not delete an unlinked'} renumbered seed sampler after a lineage reset and the loss of its colliding root`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(180000)
        const seed = collidingRootSamplerWorkflow({ samplerLinks: linked })
        const host = agentSubgraphHostDoc(seed)
        const sockets: AgentFollowerHostSocket[] = []
        const first = await openTab(
          browser,
          agentFlagEnabled,
          host,
          sockets,
          seed,
        )
        try {
          // The host re-mints the same workflow, so the new lineage keeps
          // document id 30 for the sampler the canvas renumbered.
          const replacement = agentSubgraphHostDoc(seed, 2)
          // LiteGraph renumbered the sampler away from root prompt 30.
          expect(await liveIdOfType(first.tab.page, 'KSampler')).not.toBe(
            String(ROOT_COLLIDER_ID),
          )
          await resetLineage(first.tab, replacement)
          await deleteSamplerAfterCollider(
            browser,
            agentFlagEnabled,
            first.tab,
            replacement,
            linked,
          )
        } finally {
          await first.close()
        }
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5058627620
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5058881455
    for (const { builtBy, laterLineages } of [
      { builtBy: 'the lineage reset', laterLineages: [] },
      { builtBy: 'an earlier lineage reset', laterLineages: [3] },
    ])
      test(`FE-5428 does not delete a renumbered seed sampler whose only link is one ${builtBy} built`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(180000)
        const seed = collidingRootSamplerWorkflow({ samplerLinks: false })
        const host = agentSubgraphHostDoc(seed)
        const sockets: AgentFollowerHostSocket[] = []
        const first = await openTab(
          browser,
          agentFlagEnabled,
          host,
          sockets,
          seed,
        )
        const id = REPLACEMENT_ENCODER_ID
        // Each new lineage adds encoder 50 feeding the sampler's positive
        // input. The canvas never held that link: the first reset frame
        // builds it through the pairing it would otherwise prove, and a later
        // reset finds it held only because that frame built it.
        const lineage = (version: number) => {
          const replacement = agentSubgraphHostDoc(seed, version)
          const { encoder } = seedNodes(replacement)
          replacement.apply([
            {
              op: 'add_node',
              path: [HOST_ID],
              node_id: id,
              class_type: encoder.type,
              pos: [100, 900],
              node: {
                ...encoder,
                id,
                pos: [100, 900],
                inputs: encoder.inputs?.map((input) => ({
                  ...input,
                  link: null,
                })),
                outputs: encoder.outputs?.map((output) => ({
                  ...output,
                  links: [],
                })),
              },
            },
            {
              op: 'connect',
              path: [HOST_ID],
              link_id: 61,
              from_node: id,
              from_slot: 0,
              to_node: ROOT_COLLIDER_ID,
              to_slot: 1,
              link_type: 'CONDITIONING',
            },
          ])
          return replacement
        }
        try {
          expect(
            (await canvasShape(first.tab.page, first.tab.seedIds)).links,
          ).toEqual([])
          const firstReplacement = lineage(2)
          await resetLineage(first.tab, firstReplacement)
          await expect
            .poll(
              async () =>
                (await canvasShape(first.tab.page, first.tab.seedIds)).links,
            )
            .toEqual(['new CLIPTextEncode:0->KSampler:1'])
          const replacement = await resetLineages(
            first.tab,
            firstReplacement,
            laterLineages,
            lineage,
          )
          await deleteSamplerAfterCollider(
            browser,
            agentFlagEnabled,
            first.tab,
            replacement,
            false,
            [`${id} CLIPTextEncode`],
          )
        } finally {
          await first.close()
        }
      })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5058253417
    test('FE-5428 deletes a renumbered seed sampler once a later link the canvas already held proves its content-only pairing', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180000)
      const linkId = 40
      const host = agentSubgraphHostDoc(
        collidingRootSamplerWorkflow({ samplerLinks: false }),
      )
      // The saved canvas already holds the encoder-to-sampler link the
      // document delivers later.
      const canvas = collidingRootSamplerWorkflow({
        samplerLinks: false,
        extraLink: linkId,
      })
      const sockets: AgentFollowerHostSocket[] = []
      const first = await openTab(
        browser,
        agentFlagEnabled,
        host,
        sockets,
        canvas,
      )
      try {
        await expect
          .poll(
            async () =>
              (await canvasShape(first.tab.page, first.tab.seedIds)).links,
          )
          .toEqual(['CLIPTextEncode:0->KSampler:1'])
        drain(first.tab)
        await deliverMarked(
          first.tab,
          host,
          [
            {
              op: 'connect',
              path: [HOST_ID],
              link_id: linkId,
              from_node: Number(INTERIOR_ID),
              from_slot: 0,
              to_node: ROOT_COLLIDER_ID,
              to_slot: 1,
              link_type: 'CONDITIONING',
            },
          ],
          'the document now holds the link',
        )
        await deleteSamplerAfterCollider(
          browser,
          agentFlagEnabled,
          first.tab,
          host,
          true,
        )
      } finally {
        await first.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5052277999
    test('FE-5428 sends a later edit to the same-type sampler the Agent added in place of the renumbered seed sampler', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { definition, sampler, encoder } = seedNodes(host)
      const replacement = 60
      const unlinked = (node: typeof encoder, id: number) => ({
        ...node,
        id,
        pos: [500, 900 + id] as [number, number],
        inputs: node.inputs?.map((input) => ({ ...input, link: null })),
        outputs: node.outputs?.map((output) => ({ ...output, links: [] })),
      })
      // The canvas holds one encoder the document lacks, so the tab records
      // no pairing for the definition until the counts line up again.
      const seed = structuredClone(subgraphWorkflow) as WorkflowJSON & {
        definitions: { subgraphs: { nodes: unknown[] }[] }
      }
      seed.definitions.subgraphs[0].nodes.push(unlinked(encoder, 13))
      function steps(page: Page, id: string) {
        return page.evaluate((id) => {
          const node = window.app!.canvas.graph!.getNodeById(id)
          return node
            ? [node.type, node.widgets?.find((w) => w.name === 'steps')?.value]
            : null
        }, toNodeId(id))
      }
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        seed,
      )
      try {
        const seeds = tabs.map(({ page, seedIds }) =>
          page.evaluate(
            (seedIds) =>
              String(
                window.app!.canvas.graph!.nodes.find(
                  (node) =>
                    node.type === 'KSampler' &&
                    seedIds.includes(String(node.id)),
                )?.id,
              ),
            seedIds,
          ),
        )
        const seedSamplers = await Promise.all(seeds)
        // The interior sampler shares id 11 with its host, so it is renumbered.
        expect(seedSamplers).not.toContain(String(sampler.id))
        // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26036#discussion_r5053114929
        // A missed lookup would yield "undefined" and the removal checks below
        // would then pass without testing anything, so the seed must be live.
        expect(seedSamplers).not.toContain('undefined')
        await Promise.all(
          tabs.map(({ nodes }, index) =>
            expect(nodes.getNodeLocator(seedSamplers[index])).toBeVisible(),
          ),
        )
        const seedSteps = await Promise.all(
          tabs.map(({ page }, index) => steps(page, seedSamplers[index])),
        )
        expect(seedSteps.map((entry) => entry?.[0])).toEqual([
          'KSampler',
          'KSampler',
        ])
        expect(seedSteps.flat()).not.toContain(37)

        await test.step('the Agent replaces the seed sampler with a same-type sampler', async () => {
          const frame = host.apply([
            {
              op: 'delete_node',
              path: [HOST_ID],
              node_id: Number(sampler.id),
              removed_links: (definition.links ?? [])
                .filter((link) => String(link.target_id) === String(sampler.id))
                .map((link) => link.id),
            },
            {
              op: 'add_node',
              path: [HOST_ID],
              node_id: replacement,
              class_type: sampler.type,
              pos: [500, 900 + replacement],
              node: unlinked(sampler, replacement),
            },
            {
              op: 'add_node',
              path: [HOST_ID],
              node_id: replacement + 1,
              class_type: encoder.type,
              pos: [500, 900 + replacement + 1],
              node: unlinked(encoder, replacement + 1),
            },
          ])
          sendToAll(tabs, frame)
          await Promise.all(
            tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(String(replacement))).toBeVisible(),
            ),
          )
        })

        await test.step('a later edit to the new sampler reaches it and leaves the seed alone', async () => {
          const frame = host.apply([
            {
              op: 'set_widget',
              node_id: replacement,
              widget: 'steps',
              value: 37,
              path: [HOST_ID, String(replacement)],
              inner_widget: 'steps',
            },
          ])
          sendToAll(tabs, frame)
          await expect
            .poll(() =>
              Promise.all(
                tabs.map(({ page }) => steps(page, String(replacement))),
              ),
            )
            .toEqual([
              ['KSampler', 37],
              ['KSampler', 37],
            ])
          // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5052662431
          // The deleted seed sampler is gone from both canvases, not just ignored.
          await Promise.all(
            tabs.map(({ nodes }, index) =>
              expect(nodes.getNodeLocator(seedSamplers[index])).toHaveCount(0),
            ),
          )
          const held = await Promise.all(
            tabs.map(({ page }, index) => steps(page, seedSamplers[index])),
          )
          expect(held).toEqual([null, null])
        })
      } finally {
        await close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26036#discussion_r5053114897
    // The seed sampler shares id 11 with its host, so it loads as live 12.
    // A peer then adds an unrelated sampler under document id 12, with steps
    // 33. The linked seed must keep its links, and the peer's sampler must be
    // a separate node that receives the later edit. When the peer reuses the
    // seed's live id, that id's links prove the live node is the seed, so it
    // is paired with document 11 and shows the document's steps (20), never
    // the peer's; with a free id (60, the control) it stays unpaired and keeps
    // its local steps. The delete case removes the seed in the same frame.
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26048#discussion_r5054361558
    type PeerDefinition = ReturnType<typeof seedNodes>['definition']
    type PeerSampler = ReturnType<typeof seedNodes>['sampler']
    const deleteSeed = (definition: PeerDefinition, sampler: PeerSampler) => [
      {
        op: 'delete_node' as const,
        path: [HOST_ID],
        node_id: Number(sampler.id),
        removed_links: (definition.links ?? [])
          .filter((link) => String(link.target_id) === String(sampler.id))
          .map((link) => link.id),
      },
    ]
    type SeedLinks = (number | null)[]
    const peerCases = [
      {
        mode: 'reuses the seed live id',
        addedId: (seedId: number) => seedId,
        before: () => [],
        // The seed's unsent local edit is held, as with a free id: the peer
        // node under the seed's live id must not rewind it.
        survivors: (peer: number, links: SeedLinks, local: number) => [
          [[], peer],
          [links, local],
        ],
      },
      {
        mode: 'uses a free id',
        addedId: () => 60,
        before: () => [],
        survivors: (peer: number, links: SeedLinks, local: number) => [
          [[], peer],
          [links, local],
        ],
      },
      {
        mode: 'deletes the seed and reuses its live id',
        addedId: (seedId: number) => seedId,
        before: deleteSeed,
        survivors: (peer: number) => [[[], peer]],
      },
    ]
    for (const { mode, addedId, before: seedOps, survivors } of peerCases)
      test(`FE-5428 keeps the linked seed sampler when a peer adds a sampler that ${mode}`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120000)
        const host = agentSubgraphHostDoc()
        const { definition, sampler, encoder } = seedNodes(host)
        const unlinked = (node: typeof encoder, id: number) => ({
          ...node,
          id,
          pos: [500, 900 + id] as [number, number],
          inputs: node.inputs?.map((input) => ({ ...input, link: null })),
          outputs: node.outputs?.map((output) => ({ ...output, links: [] })),
        })
        // A canvas-only encoder keeps the definition unpaired, as in the
        // later-edit case above.
        const seed = structuredClone(subgraphWorkflow) as WorkflowJSON & {
          definitions: { subgraphs: { nodes: unknown[] }[] }
        }
        seed.definitions.subgraphs[0].nodes.push(unlinked(encoder, 13))
        const samplers = (page: Page) =>
          page.evaluate(() =>
            window
              .app!.canvas.graph!.nodes.filter((n) => n.type === 'KSampler')
              .map((n) => ({
                id: String(n.id),
                steps: n.widgets!.find((w) => w.name === 'steps')!.value,
                links: n.inputs
                  .map((input) => input.link)
                  .filter((link) => link != null)
                  .map((link) => {
                    const live = n.graph!.links.get(link)
                    return live && String(live.target_id) === String(n.id)
                      ? live.id
                      : null
                  }),
              }))
              .sort((a, b) => a.links.length - b.links.length),
          )
        const { tabs, close } = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          seed,
        )
        try {
          const before = await Promise.all(
            tabs.map(({ page }) => samplers(page)),
          )
          // One linked seed sampler per tab, renumbered off its host's id.
          expect(before.map((list) => list.length)).toEqual([1, 1])
          const seedSampler = before[0][0]
          expect(before[1][0].id).toBe(seedSampler.id)
          expect(seedSampler.id).not.toBe(String(sampler.id))
          expect(seedSampler.links.length).toBeGreaterThan(0)
          expect(seedSampler.links).not.toContain(null)
          // Local values the document never saw, one per tab.
          await Promise.all(
            tabs.map(({ page }, index) =>
              page.evaluate(
                ({ id, value }) => {
                  window
                    .app!.canvas.graph!.getNodeById(id)!
                    .widgets!.find((w) => w.name === 'steps')!.value = value
                },
                { id: toNodeId(seedSampler.id), value: 91 + index },
              ),
            ),
          )
          const added = addedId(Number(seedSampler.id))
          const rows = (peer: number) =>
            tabs.map((_, index) =>
              survivors(peer, seedSampler.links, 91 + index),
            )

          await test.step('the peer adds an unlinked sampler', async () => {
            const frame = host.apply([
              ...seedOps(definition, sampler),
              {
                op: 'add_node',
                path: [HOST_ID],
                node_id: added,
                class_type: sampler.type,
                pos: [500, 900 + added],
                node: {
                  ...unlinked(sampler, added),
                  // The seed's values with steps 33.
                  widgets_values: [0, 'randomize', 33, 8, 'euler', 'simple', 1],
                },
              },
            ])
            sendToAll(tabs, frame)
            await expect
              .poll(() =>
                Promise.all(
                  tabs.map(async ({ page }) =>
                    (await samplers(page)).map(({ links, steps }) => [
                      links,
                      steps,
                    ]),
                  ),
                ),
              )
              .toEqual(rows(33))
          })

          await test.step('a later edit reaches the peer sampler only', async () => {
            const frame = host.apply([
              {
                op: 'set_widget',
                node_id: added,
                widget: 'steps',
                value: 37,
                path: [HOST_ID, String(added)],
                inner_widget: 'steps',
              },
            ])
            sendToAll(tabs, frame)
            await expect
              .poll(() =>
                Promise.all(
                  tabs.map(async ({ page }) =>
                    (await samplers(page)).map(({ links, steps }) => [
                      links,
                      steps,
                    ]),
                  ),
                ),
              )
              .toEqual(rows(37))
          })
        } finally {
          await close()
        }
      })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26048#discussion_r5054361558
    // After a peer's sampler reuses the renumbered seed's live id, later
    // frames that edit and then delete the seed must still reach the seed,
    // and never the peer's sampler.
    test('FE-5428 later frames edit and delete the linked seed after a peer reuses its live id', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { definition, sampler, encoder } = seedNodes(host)
      const unlinked = (node: typeof encoder, id: number) => ({
        ...node,
        id,
        pos: [500, 900 + id] as [number, number],
        inputs: node.inputs?.map((input) => ({ ...input, link: null })),
        outputs: node.outputs?.map((output) => ({ ...output, links: [] })),
      })
      const seed = structuredClone(subgraphWorkflow) as WorkflowJSON & {
        definitions: { subgraphs: { nodes: unknown[] }[] }
      }
      seed.definitions.subgraphs[0].nodes.push(unlinked(encoder, 13))
      const samplers = (page: Page) =>
        page.evaluate(() =>
          window
            .app!.canvas.graph!.nodes.filter((n) => n.type === 'KSampler')
            .map((n) => ({
              id: String(n.id),
              steps: n.widgets!.find((w) => w.name === 'steps')!.value,
              links: n.inputs.filter((input) => input.link != null).length,
            }))
            .sort((a, b) => a.links - b.links),
        )
      const shown = (tab: Tab) =>
        samplers(tab.page).then((list) =>
          Promise.all(
            list.map(async ({ id, steps, links }) => ({
              links,
              steps,
              visible: await tab.nodes.getNodeLocator(id).isVisible(),
            })),
          ),
        )
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        seed,
      )
      try {
        const [seedSampler] = await samplers(tabs[0].page)
        expect(seedSampler.id).not.toBe(String(sampler.id))
        expect(seedSampler.links).toBeGreaterThan(0)
        const added = Number(seedSampler.id)
        const links = seedSampler.links
        // The steps the document records on the seed.
        const steps = 20
        sendToAll(
          tabs,
          host.apply([
            {
              op: 'add_node',
              path: [HOST_ID],
              node_id: added,
              class_type: sampler.type,
              pos: [500, 900 + added],
              node: unlinked(sampler, added),
            },
          ]),
        )
        await expect
          .poll(() => Promise.all(tabs.map(shown)))
          .toEqual(
            tabs.map(() => [
              { links: 0, steps, visible: true },
              { links, steps, visible: true },
            ]),
          )

        await test.step('a later edit of the seed reaches the seed only', async () => {
          sendToAll(
            tabs,
            host.apply([
              {
                op: 'set_widget',
                node_id: Number(sampler.id),
                widget: 'steps',
                value: 44,
                path: [HOST_ID, String(sampler.id)],
                inner_widget: 'steps',
              },
            ]),
          )
          await expect
            .poll(() => Promise.all(tabs.map(shown)))
            .toEqual(
              tabs.map(() => [
                { links: 0, steps, visible: true },
                { links, steps: 44, visible: true },
              ]),
            )
        })

        await test.step('a later delete of the seed removes the seed only', async () => {
          sendToAll(
            tabs,
            host.apply([
              {
                op: 'delete_node',
                path: [HOST_ID],
                node_id: Number(sampler.id),
                removed_links: (definition.links ?? [])
                  .filter(
                    (link) => String(link.target_id) === String(sampler.id),
                  )
                  .map((link) => link.id),
              },
            ]),
          )
          await expect
            .poll(() => Promise.all(tabs.map(shown)))
            .toEqual(tabs.map(() => [{ links: 0, steps, visible: true }]))
          await expect(
            tabs[0].nodes.getNodeLocator(seedSampler.id),
          ).toBeHidden()
        })
      } finally {
        await close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26048#discussion_r5054361569
    // A canvas saved after the seed sampler was renumbered to live 12 is
    // reopened after a peer added an unrelated sampler under document id 12.
    // The reopened tabs must pair the seed with its links and build the
    // peer's sampler as a separate node that receives the peer's edits.
    test('FE-5428 a reopened canvas keeps the linked seed apart from a peer sampler under its live id', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const unlinked = (
        node: (typeof subgraphWorkflow.definitions.subgraphs)[0]['nodes'][number],
        id: number,
      ) => ({
        ...structuredClone(node),
        id,
        pos: [500, 900 + id] as [number, number],
        inputs: node.inputs.map((input) => ({
          ...input,
          link: null as unknown as number,
        })),
        outputs: node.outputs.map((output) => ({
          ...output,
          links: [] as unknown as null,
        })),
      })
      const seed = structuredClone(subgraphWorkflow)
      const [encoder, sampler] = seed.definitions.subgraphs[0].nodes
      seed.definitions.subgraphs[0].nodes.push(unlinked(encoder, 13))
      const host = agentSubgraphHostDoc(seed)
      const liveId = 14
      host.apply([
        {
          op: 'add_node',
          path: [HOST_ID],
          node_id: liveId,
          class_type: sampler.type,
          pos: [500, 900 + liveId],
          node: unlinked(sampler, liveId),
        },
      ])
      // The save of a tab that loaded the seed: the sampler sits under the
      // live id LiteGraph gave it, with the same link ids.
      const saved = structuredClone(seed)
      const savedDefinition = saved.definitions.subgraphs[0]
      savedDefinition.nodes[1].id = liveId
      retargetLinks(savedDefinition.links, sampler.id, liveId)
      const samplers = (tab: Tab) =>
        tab.page
          .evaluate(() =>
            window
              .app!.canvas.graph!.nodes.filter((n) => n.type === 'KSampler')
              .map((n) => ({
                id: String(n.id),
                steps: n.widgets!.find((w) => w.name === 'steps')!.value,
                links: n.inputs.filter((input) => input.link != null).length,
              }))
              .sort((a, b) => a.links - b.links),
          )
          .then((list) =>
            Promise.all(
              list.map(async ({ id, steps, links }) => ({
                links,
                steps,
                visible: await tab.nodes.getNodeLocator(id).isVisible(),
              })),
            ),
          )
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        saved,
      )
      try {
        const steps = sampler.widgets_values[2]
        // Every input of the seed sampler is linked.
        const links = sampler.inputs.length
        await expect
          .poll(() => Promise.all(tabs.map(samplers)))
          .toEqual(
            tabs.map(() => [
              { links: 0, steps, visible: true },
              { links, steps, visible: true },
            ]),
          )
        sendToAll(
          tabs,
          host.apply([
            {
              op: 'set_widget',
              node_id: liveId,
              widget: 'steps',
              value: 37,
              path: [HOST_ID, String(liveId)],
              inner_widget: 'steps',
            },
          ]),
        )
        await expect
          .poll(() => Promise.all(tabs.map(samplers)))
          .toEqual(
            tabs.map(() => [
              { links: 0, steps: 37, visible: true },
              { links, steps, visible: true },
            ]),
          )
      } finally {
        await close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26036#discussion_r5053114892
    // The Agent deletes the renumbered seed sampler while it is not on the
    // canvas. The one KSampler left is the user's own, and it must survive.
    type SeedWorkflow = WorkflowJSON & {
      definitions: {
        subgraphs: {
          nodes: Record<string, unknown>[]
          links?: Record<string, unknown>[]
        }[]
      }
    }
    type SeedSampler = ReturnType<typeof seedNodes>['sampler']
    const LOCAL_STEPS = 99
    const unlinkedNode = (node: SeedSampler, id: number) => ({
      ...node,
      id,
      pos: [500, 900 + id] as [number, number],
      inputs: node.inputs?.map((input) => ({ ...input, link: null })),
      outputs: node.outputs?.map((output) => ({ ...output, links: [] })),
    })
    const withoutSeedSampler = (
      workflow: SeedWorkflow,
      sampler: SeedSampler,
    ) => {
      const interior = workflow.definitions.subgraphs[0]
      const id = String(sampler.id)
      interior.nodes = interior.nodes.filter((node) => String(node.id) !== id)
      interior.links = (interior.links ?? []).filter(
        (link) =>
          String(link.target_id) !== id && String(link.origin_id) !== id,
      )
    }
    const variants = [
      {
        variant: 'the seed never loaded on this canvas',
        hasSeed: false,
        prepareWorkflow: withoutSeedSampler,
      },
      {
        variant: 'the user replaced the seed with their own sampler',
        hasSeed: true,
        prepareWorkflow: () => {},
      },
    ]
    for (const { variant, hasSeed, prepareWorkflow } of variants)
      test(`FE-5428 keeps an unrelated local sampler when the Agent deletes a renumbered seed sampler that is not on the canvas: ${variant}`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120000)
        const host = agentSubgraphHostDoc()
        const { definition, sampler, encoder } = seedNodes(host)
        const replacement = 60
        assert(Array.isArray(sampler.widgets_values))
        const replacementSteps = sampler.widgets_values[2]
        expect(replacementSteps).toBe(20)
        const seed = structuredClone(subgraphWorkflow) as SeedWorkflow
        // Extra encoder: the counts differ, so no pairing is recorded.
        seed.definitions.subgraphs[0].nodes.push(unlinkedNode(encoder, 13))
        prepareWorkflow(seed, sampler)
        function steps(page: Page, id: string) {
          return page.evaluate((id) => {
            const node = window.app!.canvas.graph!.getNodeById(id)
            return node
              ? [
                  node.type,
                  node.widgets?.find((w) => w.name === 'steps')?.value,
                ]
              : null
          }, toNodeId(id))
        }
        const { tabs, close } = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          seed,
        )
        let saved: { workflow: WorkflowJSON; localId: string }[]
        async function expectSamplers(tab: Tab, localId: string) {
          const ids = await tab.page.evaluate(() =>
            window
              .app!.canvas.graph!.nodes.filter((n) => n.type === 'KSampler')
              .map((n) => String(n.id)),
          )
          expect(ids).toHaveLength(2)
          expect(ids).toEqual(
            expect.arrayContaining([localId, String(replacement)]),
          )
          for (const id of ids)
            await expect(tab.nodes.getNodeLocator(id)).toBeVisible()
          expect(await steps(tab.page, localId)).toEqual([
            'KSampler',
            LOCAL_STEPS,
          ])
          expect(await steps(tab.page, String(replacement))).toEqual([
            'KSampler',
            replacementSteps,
          ])
        }
        try {
          // An unmatched node present at subscribe has no safe document
          // address. Add through the graph API so this is a real local edit.
          const localIds = await Promise.all(
            tabs.map(({ page }) =>
              page.evaluate(
                ({ steps, hasSeed }) => {
                  const graph = window.app!.canvas.graph!
                  const seeds = graph.nodes.filter(
                    (node) => node.type === 'KSampler',
                  )
                  if (seeds.length !== Number(hasSeed))
                    throw new Error('Unexpected seed sampler count')
                  if (seeds[0]) graph.remove(seeds[0])
                  const local = window.LiteGraph!.createNode('KSampler')!
                  local.pos = [800, 300]
                  graph.add(local)
                  local.widgets!.find((w) => w.name === 'steps')!.value = steps
                  return String(local.id)
                },
                { steps: LOCAL_STEPS, hasSeed },
              ),
            ),
          )
          expect(
            await Promise.all(
              tabs.map(({ page }, index) => steps(page, localIds[index])),
            ),
          ).toEqual([
            ['KSampler', LOCAL_STEPS],
            ['KSampler', LOCAL_STEPS],
          ])

          const frame = host.apply([
            {
              op: 'delete_node',
              path: [HOST_ID],
              node_id: Number(sampler.id),
              removed_links: (definition.links ?? [])
                .filter((link) => String(link.target_id) === String(sampler.id))
                .map((link) => link.id),
            },
            {
              op: 'add_node',
              path: [HOST_ID],
              node_id: replacement,
              class_type: sampler.type,
              pos: [500, 900 + replacement],
              node: unlinkedNode(sampler, replacement),
            },
          ])
          sendToAll(tabs, frame)
          await Promise.all(
            tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(String(replacement))).toBeVisible(),
            ),
          )
          await Promise.all(tabs.map(({ page }) => redraw(page)))
          saved = await Promise.all(
            tabs.map(async (tab, index) => {
              const localId = localIds[index]
              await expectSamplers(tab, localId)
              return { workflow: await savedCanvas(tab.page), localId }
            }),
          )
        } finally {
          await close()
        }
        async function checkReopened({
          workflow,
          localId,
        }: (typeof saved)[number]) {
          const reopened = await openTab(
            browser,
            agentFlagEnabled,
            agentSubgraphHostDoc(workflow),
            [],
            workflow,
          )
          try {
            await expectSamplers(reopened.tab, localId)
          } finally {
            await reopened.close()
          }
        }
        await checkReopened(saved[0])
        await checkReopened(saved[1])
      })

    test('a node pair and link added inside the subgraph on one tab reach the other tab', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        const [first, second] = tabs

        await test.step('the first tab adds a prompt and a sampler and links them', async () => {
          const prompt = await humanAdd(
            first.page,
            'CLIPTextEncode',
            [100, 600],
          )
          const sampler = await humanAdd(first.page, 'KSampler', [500, 600])
          await humanConnect(first.page, prompt, sampler, 1)
        })

        await test.step('the edits are sent routed through the host', async () => {
          const sent: WireOpEnvelope[] = []
          await expect
            .poll(() => {
              sent.push(...drain(first))
              return documentShape(host).links
            })
            .toContain('new CLIPTextEncode:0->new KSampler:1')
          const routed = sent.map((op) => ({
            op: op.op,
            path: 'path' in op ? op.path : undefined,
          }))
          expect(routed.filter(({ op }) => op === 'add_node')).toEqual([
            { op: 'add_node', path: [HOST_ID] },
            { op: 'add_node', path: [HOST_ID] },
          ])
          expect(routed).toContainEqual({ op: 'connect', path: [HOST_ID] })
          expect(rejectedHumanOps(first)).toEqual([])
        })

        await test.step('the document and both canvases hold the same interior', async () => {
          await expectConverged(host, tabs)
          await expect
            .poll(() =>
              second.page.evaluate(
                () => window.app!.canvas.graph!.nodes.length,
              ),
            )
            .toBe(4)
        })
      } finally {
        await close()
      }
    })

    test('two tabs linking the same new nodes at once end with the same links', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        const [first, second] = tabs
        let prompt = ''
        let sampler = ''

        await test.step('the first tab adds a prompt and a sampler', async () => {
          prompt = await humanAdd(first.page, 'CLIPTextEncode', [100, 600])
          sampler = await humanAdd(first.page, 'KSampler', [500, 600])
          await expectConverged(host, tabs)
          expect(documentShape(host).nodes).toHaveLength(4)
        })

        await test.step('both tabs link the prompt to the sampler before either hears back', async () => {
          const secondIds = await second.page.evaluate(() =>
            window.app!.canvas.graph!.nodes.map((node) => ({
              id: String(node.id),
              type: node.type,
              free: node.inputs.every((input) => input.link == null),
            })),
          )
          const secondPrompt = secondIds.find(
            (node) => node.type === 'CLIPTextEncode' && node.free,
          )
          const secondSampler = secondIds.find(
            (node) => node.type === 'KSampler' && node.free,
          )
          expect(
            secondPrompt,
            'second tab shows the added prompt',
          ).toBeDefined()
          expect(
            secondSampler,
            'second tab shows the added sampler',
          ).toBeDefined()
          await humanConnect(first.page, prompt, sampler, 1)
          await humanConnect(
            second.page,
            secondPrompt!.id,
            secondSampler!.id,
            2,
          )
          await expect
            .poll(() => first.socket.heldClientOps().length)
            .toBeGreaterThan(0)
          await expect
            .poll(() => second.socket.heldClientOps().length)
            .toBeGreaterThan(0)
        })

        await test.step('the host judges the first tab, then the second; both links survive on the document and both canvases', async () => {
          await expectConverged(host, tabs)
          expect(documentShape(host).links).toEqual([
            'new CLIPTextEncode:0->new KSampler:1',
            'new CLIPTextEncode:0->new KSampler:2',
          ])
          expect(rejectedHumanOps(first)).toEqual([])
          expect(rejectedHumanOps(second)).toEqual([])
        })
      } finally {
        await close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5026302160
    test('FE-5428 builds the encoder the Agent adds instead of adopting an encoder the document lacks', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { encoder } = seedNodes(host)
      const local = 13
      const added = 60
      const unlinked = (id: number, text: string) => ({
        ...encoder,
        id,
        pos: [500, 900 + id] as [number, number],
        inputs: encoder.inputs?.map((input) => ({ ...input, link: null })),
        outputs: encoder.outputs?.map((output) => ({ ...output, links: [] })),
        widgets_values: [text],
      })
      // The canvas holds one encoder the document lacks. Once the Agent adds
      // an encoder, the counts and types line up, but only by array position.
      const seed = structuredClone(subgraphWorkflow) as WorkflowJSON & {
        definitions: { subgraphs: { nodes: unknown[] }[] }
      }
      seed.definitions.subgraphs[0].nodes.push(unlinked(local, 'local prompt'))
      const text = (page: Page, id: number) =>
        page.evaluate(
          (id) => {
            const node = window.app!.canvas.graph!.getNodeById(id)
            return node?.widgets?.find((w) => w.name === 'text')?.value ?? null
          },
          toNodeId(String(id)),
        )
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        seed,
      )
      try {
        sendToAll(
          tabs,
          host.apply([
            {
              op: 'add_node',
              path: [HOST_ID],
              node_id: added,
              class_type: encoder.type,
              pos: [500, 900 + added],
              node: unlinked(added, 'agent prompt'),
            },
          ]),
        )
        await Promise.all(
          tabs.map(({ nodes }) =>
            expect(nodes.getNodeLocator(String(added))).toBeVisible(),
          ),
        )
        sendToAll(
          tabs,
          host.apply([
            {
              op: 'set_widget',
              node_id: added,
              widget: 'text',
              value: 'edited agent prompt',
              path: [HOST_ID, String(added)],
              inner_widget: 'text',
            },
          ]),
        )
        await expect
          .poll(() =>
            Promise.all(
              tabs.map(async ({ page }) => [
                await text(page, added),
                await text(page, local),
              ]),
            ),
          )
          .toEqual([
            ['edited agent prompt', 'local prompt'],
            ['edited agent prompt', 'local prompt'],
          ])
      } finally {
        await close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5055097434
    test('FE-5428 keeps editing the renumbered seed sampler after the Agent adds an encoder the canvas already holds', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { sampler, encoder } = seedNodes(host)
      const added = 60
      const unlinked = (id: number, text: string) => ({
        ...encoder,
        id,
        pos: [500, 900 + id] as [number, number],
        inputs: encoder.inputs?.map((input) => ({ ...input, link: null })),
        outputs: encoder.outputs?.map((output) => ({ ...output, links: [] })),
        widgets_values: [text],
      })
      // The canvas holds one encoder the document lacks, and the sampler
      // shares id 11 with its host, so it is renumbered on load.
      const seed = structuredClone(subgraphWorkflow) as WorkflowJSON & {
        definitions: { subgraphs: { nodes: unknown[] }[] }
      }
      seed.definitions.subgraphs[0].nodes.push(unlinked(13, 'local prompt'))
      const steps = (page: Page, id: string) =>
        page.evaluate(
          (id) =>
            window
              .app!.canvas.graph!.getNodeById(id)
              ?.widgets?.find((w) => w.name === 'steps')?.value ?? null,
          toNodeId(id),
        )
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        seed,
      )
      try {
        const seedSamplers = await Promise.all(
          tabs.map(({ page, seedIds }) =>
            page.evaluate(
              (seedIds) =>
                String(
                  window.app!.canvas.graph!.nodes.find(
                    (node) =>
                      node.type === 'KSampler' &&
                      seedIds.includes(String(node.id)),
                  )?.id,
                ),
              seedIds,
            ),
          ),
        )
        expect(seedSamplers).not.toContain(String(sampler.id))

        sendToAll(
          tabs,
          host.apply([
            {
              op: 'add_node',
              path: [HOST_ID],
              node_id: added,
              class_type: encoder.type,
              pos: [500, 900 + added],
              node: unlinked(added, 'agent prompt'),
            },
          ]),
        )
        await Promise.all(
          tabs.map(({ nodes }) =>
            expect(nodes.getNodeLocator(String(added))).toBeVisible(),
          ),
        )
        sendToAll(
          tabs,
          host.apply([
            {
              op: 'set_widget',
              node_id: Number(sampler.id),
              widget: 'steps',
              value: 37,
              path: [HOST_ID, String(sampler.id)],
              inner_widget: 'steps',
            },
          ]),
        )
        await expect
          .poll(() =>
            Promise.all(
              tabs.map(({ page }, index) => steps(page, seedSamplers[index])),
            ),
          )
          .toEqual([37, 37])
      } finally {
        await close()
      }
    })

    test('two tabs adding different nodes inside the subgraph at once both keep both', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90_000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        const [first, second] = tabs

        await test.step('each tab adds a node of another type before either hears back', async () => {
          await humanAdd(first.page, 'CLIPTextEncode', [100, 600])
          await humanAdd(second.page, 'KSampler', [500, 600])
          await expect
            .poll(() => first.socket.heldClientOps().length)
            .toBeGreaterThan(0)
          await expect
            .poll(() => second.socket.heldClientOps().length)
            .toBeGreaterThan(0)
        })

        await test.step('the host judges the first tab, then the second; the document and both canvases hold both nodes', async () => {
          await expectConverged(host, tabs)
          expect(documentShape(host).nodes).toEqual([
            'CLIPTextEncode',
            'KSampler',
            'new CLIPTextEncode',
            'new KSampler',
          ])
        })
      } finally {
        await close()
      }
    })

    test('FRONT-5428 does not let an input carrying another declaration name capture its link after refusal', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a, b] = tabs
      const declared = subgraphWorkflow.definitions.subgraphs[0].inputs
      const positiveId = declared.find((i) => i.name === 'positive')!.id
      function feeds({ page, seedIds }: Tab) {
        return page.evaluate((seedIds) => {
          const graph = window.app!.canvas.graph!
          const g = graph.rootGraph.subgraphs.get(graph.id)!
          const sink = g.nodes.find(
            (n) => n.type === 'KSampler' && seedIds.includes(String(n.id)),
          )!
          return ['positive', 'negative'].map((name) => {
            const input = sink.inputs.find((i) => i.name === name)!
            const link =
              input.link == null ? undefined : g.links.get(input.link)
            return link?.origin_id === g.inputNode.id
              ? (g.inputs[link.origin_slot]?.id ?? null)
              : null
          })
        }, seedIds)
      }
      try {
        const negativeId = declared.find((i) => i.name === 'negative')!.id
        expect(await feeds(a)).toEqual([positiveId, negativeId])

        const refused =
          await test.step('the first tab stages a refused add', async () => {
            a.socket.rejectHumanBatches(1, { held: true })
            const id = await humanAdd(a.page, 'CLIPTextEncode', [100, 600])
            await expect(a.nodes.getNodeLocator(id)).toBeVisible()
            await expect.poll(() => a.socket.heldRejectionCount()).toBe(1)
            return id
          })

        await test.step('the first tab removes negative and renames positive to negative', async () => {
          await a.page.evaluate(() => {
            const graph = window.app!.canvas.graph!
            const g = graph.rootGraph.subgraphs.get(graph.id)!
            g.removeInput(g.inputs.find((i) => i.name === 'negative')!)
            g.inputs.find((i) => i.name === 'positive')!.name = 'negative'
          })
          expect(await feeds(a)).toEqual([positiveId, null])
        })

        await test.step('an edit from the second tab reaches the first tab', () =>
          deliverPeerLink(b, a, 900))

        await test.step('the refusal is released without the renamed input capturing negative', async () => {
          a.socket.releaseRejections()
          await expect(a.nodes.getNodeLocator(refused)).toHaveCount(0)
          await expectConverged(host, tabs)
          expect(await Promise.all(tabs.map(feeds))).toEqual([
            [positiveId, null],
            [positiveId, negativeId],
          ])
        })

        await test.step('a later disconnect of positive survives the next edit from the second tab', async () => {
          await a.page.evaluate((seedIds) => {
            const graph = window.app!.canvas.graph!
            const sink = graph.nodes.find(
              (n) => n.type === 'KSampler' && seedIds.includes(String(n.id)),
            )!
            sink.disconnectInput(
              sink.inputs.findIndex((i) => i.name === 'positive'),
            )
          }, a.seedIds)
          const before = (await canvasShape(a.page, a.seedIds)).nodes.length
          await humanAdd(b.page, 'CLIPTextEncode', [100, 1200])
          await expect
            .poll(async () => {
              drain(b)
              return (await canvasShape(a.page, a.seedIds)).nodes.length
            })
            .toBe(before + 1)
          await Promise.all(tabs.map(({ page }) => redraw(page)))
          expect(await Promise.all(tabs.map(feeds))).toEqual([
            [null, null],
            [positiveId, negativeId],
          ])
        })
      } finally {
        await close()
      }
    })

    test('FRONT-5428 keeps a later disconnect after refusal when another input destination was deleted', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a, b] = tabs
      const declared = subgraphWorkflow.definitions.subgraphs[0].inputs
      const positiveId = declared.find((i) => i.name === 'positive')!.id
      const negativeId = declared.find((i) => i.name === 'negative')!.id
      function feeds({ page, seedIds }: Tab) {
        return page.evaluate((seedIds) => {
          const graph = window.app!.canvas.graph!
          const g = graph.rootGraph.subgraphs.get(graph.id)!
          const sink = g.nodes.find(
            (n) => n.type === 'KSampler' && seedIds.includes(String(n.id)),
          )!
          return ['positive', 'negative'].map((name) => {
            const input = sink.inputs.find((i) => i.name === name)!
            const link =
              input.link == null ? undefined : g.links.get(input.link)
            if (!link) return null
            if (link.origin_id === g.inputNode.id)
              return g.inputs[link.origin_slot]?.id ?? null
            return String(link.origin_id)
          })
        }, seedIds)
      }
      try {
        expect(await feeds(a)).toEqual([positiveId, negativeId])

        await test.step('a refused add is pending while the first tab deletes the text encoder', async () => {
          a.socket.rejectHumanBatches(1, { held: true })
          const refused = await humanAdd(a.page, 'CLIPTextEncode', [100, 600])
          await expect(a.nodes.getNodeLocator(refused)).toBeVisible()
          await expect.poll(() => a.socket.heldRejectionCount()).toBe(1)
          await a.page.evaluate((id) => {
            const graph = window.app!.canvas.graph!
            graph.remove(graph.getNodeById(id)!)
          }, toNodeId(INTERIOR_ID))
          await expect(a.nodes.getNodeLocator(INTERIOR_ID)).toHaveCount(0)
          a.socket.releaseRejections()
          await expect(a.nodes.getNodeLocator(refused)).toHaveCount(0)
          expect(await feeds(a)).toEqual([positiveId, negativeId])
        })

        const encoder =
          await test.step('the first tab disconnects positive and negative, then feeds negative from a new encoder', async () => {
            const slots = await a.page.evaluate((seedIds) => {
              const graph = window.app!.canvas.graph!
              const sink = graph.nodes.find(
                (n) => n.type === 'KSampler' && seedIds.includes(String(n.id)),
              )!
              const slot = (name: string) =>
                sink.inputs.findIndex((i) => i.name === name)
              sink.disconnectInput(slot('positive'))
              sink.disconnectInput(slot('negative'))
              return { sink: String(sink.id), negative: slot('negative') }
            }, a.seedIds)
            const encoder = await humanAdd(a.page, 'CLIPTextEncode', [100, 900])
            await expect(a.nodes.getNodeLocator(encoder)).toBeVisible()
            await humanConnect(a.page, encoder, slots.sink, slots.negative)
            expect(await feeds(a)).toEqual([null, encoder])
            return encoder
          })

        await test.step('an edit from the second tab reaches the first tab without restoring positive', async () => {
          const before = (await canvasShape(a.page, a.seedIds)).nodes.length
          await humanAdd(b.page, 'CLIPTextEncode', [100, 1200])
          await expect
            .poll(async () => {
              drain(b)
              return (await canvasShape(a.page, a.seedIds)).nodes.length
            })
            .toBe(before + 1)
          await Promise.all(tabs.map(({ page }) => redraw(page)))
          expect(await Promise.all(tabs.map(feeds))).toEqual([
            [null, encoder],
            [positiveId, negativeId],
          ])
        })
      } finally {
        await close()
      }
    })

    test('FE-5428 keeps sampler steps typed inside the subgraph when the Agent redefines the subgraph before the edit lands', async ({
      browser,
      agentFlagEnabled,
    }) => {
      await expectPendingSteps(browser, agentFlagEnabled, 'save')
    })

    for (const outcome of [
      'echo without acknowledgment',
      'rejection',
      'acknowledgment after a competing update',
    ] as const) {
      test(`FE-5428 remapped sampler accepts remote steps after ${outcome}`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        await expectPendingSteps(browser, agentFlagEnabled, outcome)
      })
    }

    test('FE-5428 keeps sampler steps typed inside the subgraph when the Agent replaces the host the edit went through', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const SAMPLER_ID = '20'
      const REPLACEMENT_HOST_ID = 12
      const workflow = pendingEditWorkflow(SAMPLER_ID)
      const host = agentSubgraphHostDoc(workflow)
      const interior = pendingInterior(host, SAMPLER_ID)
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        workflow,
      )
      const [a] = tabs
      try {
        await test.step('the first tab types steps through the first host', async () => {
          await interior.type(a, 'steps', 42)
          await interior.expect(tabs, 'steps', [42, 20])
        })

        await test.step('the Agent replaces that host, then redefines the subgraph with older steps', async () => {
          const replacement = {
            ...structuredClone(workflow.nodes[0]),
            id: REPLACEMENT_HOST_ID,
            pos: [800, 300] as [number, number],
          }
          sendToAll(
            tabs,
            host.apply([
              { op: 'delete_node', node_id: HOST_ID, removed_links: [] },
              {
                op: 'add_node',
                node_id: REPLACEMENT_HOST_ID,
                class_type: replacement.type,
                pos: replacement.pos,
                node: replacement,
              },
            ]),
          )
          await expect
            .poll(() => Promise.all(tabs.map((tab) => hostIds(tab.page))))
            .toEqual([
              [String(REPLACEMENT_HOST_ID)],
              [String(REPLACEMENT_HOST_ID)],
            ])
          sendToAll(tabs, interior.redefine({ steps: 30, cfg: 9 }))
          await expect.poll(() => interior.live(a, 'cfg')).toBe(9)
          await interior.expect(tabs, 'steps', [42, 30])
        })

        await test.step('the host refuses the edit routed through the replaced host, and both tabs show the document', async () => {
          drain(a)
          await interior.expect(tabs, 'steps', [30, 30])
          expect(interior.doc('steps')).toBe(30)
        })
      } finally {
        await close()
      }
    })

    test('FE-5428 puts sampler steps back in the subgraph they were typed in when the host refuses them after the Agent rebinds that host to another subgraph', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const SAMPLER_ID = '20'
      const workflow = pendingEditWorkflow(SAMPLER_ID)
      const host = agentSubgraphHostDoc(workflow)
      const interior = pendingInterior(host, SAMPLER_ID)
      const original = zComfyWorkflow.parse(host.projection()).definitions!
        .subgraphs[0]
      const rebound = {
        ...structuredClone(original),
        id: 'a5428b00-0000-4000-8000-000000000001',
        name: `${original.name} rebound`,
      }
      const hostNode = (id: number, type: string, x: number) => ({
        ...structuredClone(workflow.nodes[0]),
        id,
        type,
        pos: [x, 300] as [number, number],
      })
      const addHost = (node: ReturnType<typeof hostNode>) => ({
        op: 'add_node' as const,
        node_id: node.id,
        class_type: node.type,
        pos: node.pos,
        node,
      })
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        workflow,
      )
      const [a] = tabs
      const steps = (tab: Tab, definitionId: string) =>
        tab.page.evaluate(
          (definitionId) =>
            window
              .app!.canvas.graph!.rootGraph.subgraphs.get(definitionId)
              ?.nodes.find((node) => node.type === 'KSampler')
              ?.widgets?.find((w) => w.name === 'steps')?.value,
          definitionId,
        )
      const expectSteps = (definitionId: string, values: number[]) =>
        expect
          .poll(
            () => Promise.all(tabs.map((tab) => steps(tab, definitionId))),
            { timeout: 15_000 },
          )
          .toEqual(values)
      try {
        await test.step('the first tab types steps through the first host', async () => {
          await interior.type(a, 'steps', 42)
          await expectSteps(original.id, [42, 20])
        })

        await test.step('the Agent adds a second host of that subgraph, then rebinds the first host to a new subgraph shared by two hosts', async () => {
          sendToAll(tabs, host.apply([addHost(hostNode(12, original.id, 800))]))
          sendToAll(
            tabs,
            applyOrdered(host, [
              { op: 'delete_node', node_id: HOST_ID, removed_links: [] },
              {
                op: 'define_subgraph',
                subgraph_id: rebound.id,
                subgraph_definition: rebound,
              },
              addHost(hostNode(Number(HOST_ID), rebound.id, 100)),
              addHost(hostNode(13, rebound.id, 1400)),
            ]),
          )
          await expect
            .poll(async () =>
              (await Promise.all(tabs.map((tab) => hostIds(tab.page)))).map(
                (ids) => ids.toSorted(),
              ),
            )
            .toEqual([
              [HOST_ID, '12', '13'],
              [HOST_ID, '12', '13'],
            ])
          await expectSteps(original.id, [42, 20])
          await expectSteps(rebound.id, [20, 20])
        })

        await test.step('the host refuses the edit, and both tabs show the document in both subgraphs', async () => {
          drain(a)
          await expectSteps(original.id, [20, 20])
          await expectSteps(rebound.id, [20, 20])
          expect(interior.doc('steps')).toBe(20)
        })
      } finally {
        await close()
      }
    })

    async function expectPendingSteps(
      browser: Browser,
      agentFlagEnabled: boolean,
      outcome:
        | 'save'
        | 'echo without acknowledgment'
        | 'rejection'
        | 'acknowledgment after a competing update',
    ) {
      test.setTimeout(240000)
      const SAMPLER_ID = outcome === 'save' ? '20' : '11'
      const workflow = pendingEditWorkflow(SAMPLER_ID)
      const host = agentSubgraphHostDoc(workflow)
      const definitionId = workflow.definitions.subgraphs[0].id
      const interior = pendingInterior(host, SAMPLER_ID)
      const REMOTE = 30
      const LOCAL = 42
      const stepsIn = (workflow: unknown) =>
        (
          zComfyWorkflow
            .parse(workflow)
            .definitions!.subgraphs[0].nodes.find(
              (n) => String(n.id) === SAMPLER_ID,
            )?.widgets_values as unknown[] | undefined
        )?.[SAMPLER_SLOTS.steps]
      const docSteps = () => interior.doc('steps')
      const redefine = (steps: number, cfg = 8) =>
        interior.redefine({ steps, cfg })
      const liveSampler = (tab: Tab) =>
        tab.page.evaluate((definitionId) => {
          const sampler = window
            .app!.canvas.graph!.rootGraph.subgraphs.get(definitionId)
            ?.nodes.find((node) => node.type === 'KSampler')
          return {
            id: String(sampler?.id),
            cfg: sampler?.widgets?.find((w) => w.name === 'cfg')?.value,
            steps: sampler?.widgets?.find((w) => w.name === 'steps')?.value,
          }
        }, definitionId)
      const liveSteps = async (tab: Tab) => (await liveSampler(tab)).steps
      const stepsBox = async (tab: Tab) =>
        tab.nodes
          .getNodeLocator((await liveSampler(tab)).id)
          .getByRole('spinbutton', { name: 'steps' })
      const expectSteps = async (tabs: Tab[], values: number[]) => {
        await expect
          .poll(() => Promise.all(tabs.map(liveSteps)), { timeout: 15_000 })
          .toEqual(values)
        for (const [i, tab] of tabs.entries())
          await expect(await stepsBox(tab)).toHaveValue(String(values[i]))
      }

      let saved: WorkflowJSON | undefined
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        workflow,
      )
      const [a] = tabs
      try {
        await test.step('a redefinition with new sampler steps reaches both tabs', async () => {
          sendToAll(tabs, redefine(REMOTE))
          await expectSteps(tabs, [REMOTE, REMOTE])
        })

        await test.step('the first tab types steps the host has not received yet', async () => {
          if (outcome !== 'save')
            expect((await liveSampler(a)).id).not.toBe(SAMPLER_ID)
          if (outcome === 'rejection')
            a.socket.rejectHumanBatches(1, { held: true })
          const box = await stepsBox(a)
          await box.fill(String(LOCAL))
          await box.press('Enter')
          await expect
            .poll(
              () =>
                a.socket.heldClientOps().length + a.socket.heldRejectionCount(),
            )
            .toBe(1)
          await expectSteps(tabs, [LOCAL, REMOTE])
        })

        await test.step('a redefinition that predates the edit leaves the typed steps', async () => {
          sendToAll(tabs, redefine(REMOTE, 9))
          await expect.poll(async () => (await liveSampler(a)).cfg).toBe(9)
          expect(docSteps()).toBe(REMOTE)
          await Promise.all(tabs.map(({ page }) => redraw(page)))
          await expectSteps(tabs, [LOCAL, REMOTE])
        })

        if (outcome === 'rejection') {
          a.socket.releaseRejections()
          await expectSteps(tabs, [REMOTE, REMOTE])
          return
        }
        if (outcome !== 'save') {
          const ops = a.socket.heldClientOps().map((op) => ({
            ...op,
            node_id: SAMPLER_ID,
            path: [HOST_ID, SAMPLER_ID],
          }))
          const remoteSteps = () =>
            host.apply([
              {
                op: 'set_widget',
                node_id: SAMPLER_ID,
                widget: 'steps',
                value: 37,
                path: [HOST_ID, SAMPLER_ID],
                inner_widget: 'steps',
              },
            ])
          if (outcome === 'echo without acknowledgment') {
            const { update } = host.applyWire(ops)
            assert(update)
            sendToAll(tabs, update)
            await expectSteps(tabs, [LOCAL, LOCAL])
            sendToAll(tabs, remoteSteps())
          } else {
            const { value: result, update } = host.coalesce(() => {
              const judged = host.applyWire(ops)
              assert(judged.update)
              remoteSteps()
              return judged.result
            })
            sendToAll(tabs, update)
            await expectSteps(tabs, [LOCAL, 37])
            a.socket.send(result)
          }
          expect(docSteps()).toBe(37)
          await expectSteps(tabs, [37, 37])
          return
        }

        await test.step('once the edit lands, both tabs and the document agree', async () => {
          drain(a)
          await expect.poll(docSteps, { timeout: 15_000 }).toBe(LOCAL)
          expect(rejectedHumanOps(a)).toHaveLength(0)
          await expectSteps(tabs, [LOCAL, LOCAL])
        })

        saved = await savedCanvas(a.page)
      } finally {
        await close()
      }

      assert(saved, 'The edited workflow was not saved')
      const savedWorkflow = saved

      await test.step('the saved workflow itself carries the typed steps', async () => {
        expect(stepsIn(savedWorkflow)).toBe(LOCAL)
      })

      await test.step('two fresh tabs reopening the saved canvas show the typed steps', async () => {
        const reopened = await openTwoTabs(
          browser,
          agentFlagEnabled,
          agentSubgraphHostDoc(savedWorkflow),
          savedWorkflow,
        )
        try {
          await expectSteps(reopened.tabs, [LOCAL, LOCAL])
        } finally {
          await reopened.close()
        }
      })
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051306484
    test('FE-5428 builds a same-type replacement the Agent added after deleting a seed node when fresh tabs open the saved workflow', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      replaceSeedEncoder(host)
      expect(documentShape(host)).toEqual({
        nodes: ['KSampler', 'new CLIPTextEncode'],
        links: ['new CLIPTextEncode:0->KSampler:1'],
      })

      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await expect
          .poll(
            () =>
              Promise.all(
                tabs.map(({ page, seedIds }) => canvasShape(page, seedIds)),
              ),
            { timeout: 15_000 },
          )
          .toEqual([
            {
              nodes: ['CLIPTextEncode', 'KSampler', 'new CLIPTextEncode'],
              links: ['new CLIPTextEncode:0->KSampler:1'],
            },
            {
              nodes: ['CLIPTextEncode', 'KSampler', 'new CLIPTextEncode'],
              links: ['new CLIPTextEncode:0->KSampler:1'],
            },
          ])
        await Promise.all(
          tabs.map(({ nodes }) =>
            expect(
              nodes.getNodeLocator(String(REPLACEMENT_ENCODER_ID)),
            ).toBeVisible(),
          ),
        )
      } finally {
        await close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25905#discussion_r5051938229
    test('FE-5428 recovers the link from a saved added node to a sink added after the save when fresh tabs reopen it', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const recovered = {
        nodes: [
          'CLIPTextEncode',
          'KSampler',
          'new CLIPTextEncode',
          'new KSampler',
        ],
        links: ['new CLIPTextEncode:0->new KSampler:1'],
      }
      // A reopened tab counts the saved encoder among its seed nodes.
      const reopenedShape = {
        nodes: ['CLIPTextEncode', 'CLIPTextEncode', 'KSampler', 'new KSampler'],
        links: ['CLIPTextEncode:0->new KSampler:1'],
      }
      function feedOf(page: Page, sink: string) {
        return page.evaluate((id) => {
          const graph = window.app!.canvas.graph!
          const node = graph.getNodeById(id)
          const link = node?.inputs[1].link
          return link == null
            ? null
            : String(graph.links.get(link)?.origin_id ?? 'dangling')
        }, toNodeId(sink))
      }
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a, b] = tabs
      let saved: WorkflowJSON
      let sampler = ''
      let encoder = ''
      try {
        encoder =
          await test.step('a node added inside the subgraph on the second tab reaches the first, which saves', async () => {
            const before = (await canvasShape(a.page, a.seedIds)).nodes.length
            const id = await humanAdd(b.page, 'CLIPTextEncode', [100, 900])
            await expect
              .poll(async () => {
                drain(b)
                return (await canvasShape(a.page, a.seedIds)).nodes.length
              })
              .toBe(before + 1)
            return id
          })
        saved = await savedCanvas(a.page)

        sampler =
          await test.step('the second tab then adds a sink and connects the saved node to it', async () => {
            const id = await humanAdd(b.page, 'KSampler', [500, 900])
            await humanConnect(b.page, encoder, id, 1)
            await expect
              .poll(() => {
                drain(b)
                return documentShape(host)
              })
              .toEqual(recovered)
            return id
          })
      } finally {
        await close()
      }

      await test.step('two tabs reopening the saved canvas show the sink and its link', async () => {
        const reopened = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          saved,
        )
        try {
          await expect
            .poll(
              () =>
                Promise.all(
                  reopened.tabs.map(({ page, seedIds }) =>
                    canvasShape(page, seedIds),
                  ),
                ),
              { timeout: 15_000 },
            )
            .toEqual([reopenedShape, reopenedShape])
          await Promise.all(
            reopened.tabs.map(async ({ page }) =>
              expect(await feedOf(page, sampler)).toBe(encoder),
            ),
          )
          await Promise.all(
            reopened.tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(sampler)).toBeVisible(),
            ),
          )
        } finally {
          await reopened.close()
        }
      })
    })

    test('FE-5428 keeps an interior input the user disconnected after the saved canvas is reopened', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      function feed({ page }: Tab, sampler: string) {
        return page.evaluate((id) => {
          const graph = window.app!.canvas.graph!
          const node = graph.rootGraph.subgraphs.get(graph.id)!.getNodeById(id)
          return node ? node.inputs[1].link != null : 'missing'
        }, toNodeId(sampler))
      }
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a, b] = tabs
      let saved: WorkflowJSON
      let sampler = ''
      try {
        sampler =
          await test.step('a link added inside the subgraph on the second tab reaches the first', async () => {
            await deliverPeerLink(b, a, 900)
            return a.page.evaluate((seedIds) => {
              const graph = window.app!.canvas.graph!
              return String(
                graph.nodes.find(
                  (n) =>
                    n.type === 'KSampler' && !seedIds.includes(String(n.id)),
                )!.id,
              )
            }, a.seedIds)
          })

        saved =
          await test.step('the first tab disconnects it and saves its canvas', async () => {
            expect(await feed(a, sampler)).toBe(true)
            await a.page.evaluate((id) => {
              const graph = window.app!.canvas.graph!
              graph.getNodeById(id)!.disconnectInput(1)
            }, toNodeId(sampler))
            drain(a)
            expect(await feed(a, sampler)).toBe(false)
            expect(documentShape(host).links).toEqual([
              'new CLIPTextEncode:0->new KSampler:1',
            ])
            return savedCanvas(a.page)
          })
      } finally {
        await close()
      }

      await test.step('two tabs reopening the saved canvas keep the input disconnected', async () => {
        const reopened = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          saved,
        )
        try {
          const [first, second] = reopened.tabs
          const before = (await canvasShape(first.page, first.seedIds)).nodes
            .length
          await humanAdd(second.page, 'CLIPTextEncode', [100, 1200])
          await expect
            .poll(async () => {
              drain(second)
              return (await canvasShape(first.page, first.seedIds)).nodes.length
            })
            .toBe(before + 1)
          await Promise.all(reopened.tabs.map(({ page }) => redraw(page)))
          expect(
            await Promise.all(reopened.tabs.map((tab) => feed(tab, sampler))),
          ).toEqual([false, false])
        } finally {
          await reopened.close()
        }
      })
    })

    test('FE-5428 shows one copy of an Agent-added interior node renumbered on a root id collision after that root node is deleted and the saved workflow is reopened', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180000)
      const collidingId = 30
      const host = agentSubgraphHostDoc()
      host.apply([encoderAdd(host, collidingId, [100, 1400], false)])
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a] = tabs
      let saved: WorkflowJSON
      try {
        await test.step('the Agent adds an interior encoder under the root encoder id, then deletes the root encoder', async () => {
          sendToAll(
            tabs,
            host.apply([encoderAdd(host, collidingId, [100, 900], true)]),
          )
          await expect
            .poll(() => interiorTypeCounts(a.page))
            .toMatchObject({ CLIPTextEncode: 2, KSampler: 1 })
          sendToAll(
            tabs,
            host.apply([
              { op: 'delete_node', node_id: collidingId, removed_links: [] },
            ]),
          )
          await expect
            .poll(() =>
              a.page.evaluate(
                (id) => window.app!.graph.getNodeById(id) === null,
                toNodeId(collidingId),
              ),
            )
            .toBe(true)
        })

        saved = await savedCanvas(a.page)
      } finally {
        await close()
      }
      host.apply([encoderAdd(host, 51, [100, 1200], true)])

      await test.step('two tabs reopening the saved workflow show each encoder once', async () => {
        const reopened = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          saved,
        )
        try {
          await expectInteriorTypes(reopened.tabs, '51', {
            CLIPTextEncode: 3,
            KSampler: 1,
          })
        } finally {
          await reopened.close()
        }
      })
    })

    test('FE-5428 shows one copy of an Agent-added interior node renumbered on a collision with another subgraph’s node after that node is deleted and the saved workflow is reopened', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180000)
      const collidingId = 30
      const seed = withSecondDefinition()
      const otherPath = [String(SECOND_HOST_ID)]
      const host = agentSubgraphHostDoc(seed)
      host.apply([
        {
          ...encoderAdd(host, collidingId, [100, 1400], true),
          path: otherPath,
        },
      ])
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        seed,
      )
      const [a] = tabs
      const otherHolds = (page: Page) =>
        page.evaluate(
          ({ definitionId, id }) =>
            window.app!.graph.subgraphs.get(definitionId)!.getNodeById(id) !==
            null,
          { definitionId: SECOND_DEFINITION_ID, id: toNodeId(collidingId) },
        )
      let saved: WorkflowJSON
      try {
        await test.step('the Agent adds an encoder under the id an encoder in the other subgraph holds, then deletes that other encoder', async () => {
          await expect.poll(() => otherHolds(a.page)).toBe(true)
          sendToAll(
            tabs,
            host.apply([encoderAdd(host, collidingId, [100, 900], true)]),
          )
          await expect
            .poll(() => interiorTypeCounts(a.page))
            .toMatchObject({ CLIPTextEncode: 2, KSampler: 1 })
          sendToAll(
            tabs,
            host.apply([
              {
                op: 'delete_node',
                path: otherPath,
                node_id: collidingId,
                removed_links: [],
              },
            ]),
          )
          await expect.poll(() => otherHolds(a.page)).toBe(false)
        })

        saved = await savedCanvas(a.page)
      } finally {
        await close()
      }
      host.apply([encoderAdd(host, 51, [100, 1200], true)])

      await test.step('two tabs reopening the saved workflow show each encoder once', async () => {
        const reopened = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          saved,
        )
        try {
          await expectInteriorTypes(reopened.tabs, '51', {
            CLIPTextEncode: 3,
            KSampler: 1,
          })
        } finally {
          await reopened.close()
        }
      })
    })

    test('FE-5428 shows an Agent-added interior node the saved workflow never had beside the user’s own node of that type and text after the root node holding its id is deleted', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180000)
      const collidingId = 30
      const host = agentSubgraphHostDoc()
      const seedText = seedNodes(host).encoder.widgets_values
      assert(Array.isArray(seedText) && typeof seedText[0] === 'string')
      const agentText = seedText[0]
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a] = tabs
      let saved: WorkflowJSON
      let localId = ''
      const localText = (tab: Tab) =>
        tab.nodes.getNodeLocator(localId).getByRole('textbox')
      try {
        saved =
          await test.step('the user adds an encoder of their own inside the subgraph, types the text the Agent will use, and saves before the Agent adds anything', async () => {
            localId = await humanAdd(a.page, 'CLIPTextEncode', [100, 1700])
            await expect
              .poll(() => interiorTypeCounts(a.page))
              .toMatchObject({ CLIPTextEncode: 2, KSampler: 1 })
            await a.page.evaluate((id) => {
              const canvas = window.app!.canvas
              canvas.centerOnNode(canvas.graph!.getNodeById(id)!)
              canvas.setDirty(true, true)
            }, toNodeId(localId))
            await localText(a).fill(agentText)
            await expect(localText(a)).toHaveValue(agentText)
            return savedCanvas(a.page)
          })
      } finally {
        await close()
      }

      host.apply([encoderAdd(host, collidingId, [100, 1400], false)])
      host.apply([encoderAdd(host, collidingId, [100, 900], true)])
      host.apply([
        { op: 'delete_node', node_id: collidingId, removed_links: [] },
      ])

      const reopened = await openTwoTabs(browser, agentFlagEnabled, host, saved)
      try {
        await test.step('two tabs reopening the saved workflow show the Agent encoder and the user’s encoder', async () => {
          await expectInteriorTypes(reopened.tabs, String(collidingId), {
            CLIPTextEncode: 3,
            KSampler: 1,
          })
          await Promise.all(
            reopened.tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(localId)).toBeVisible(),
            ),
          )
        })

        await test.step('the Agent deleting its encoder leaves the user’s encoder on both tabs', async () => {
          sendToAll(
            reopened.tabs,
            host.apply([
              {
                op: 'delete_node',
                path: [HOST_ID],
                node_id: collidingId,
                removed_links: [],
              },
            ]),
          )
          await Promise.all(
            reopened.tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(String(collidingId))).toHaveCount(0),
            ),
          )
          await Promise.all(
            reopened.tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(localId)).toBeVisible(),
            ),
          )
          await Promise.all(
            reopened.tabs.map((tab) =>
              expect(localText(tab)).toHaveValue(agentText),
            ),
          )
          await expectInteriorTypes(reopened.tabs, localId, {
            CLIPTextEncode: 2,
            KSampler: 1,
          })
        })
      } finally {
        await reopened.close()
      }
    })

    test('FE-5428 builds an Agent-added interior node again beside a copy the user dragged after a root id collision, and leaves the user’s own unsent node alone, when the saved workflow is reopened', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180000)
      const collidingId = 30
      const host = agentSubgraphHostDoc()
      host.apply([encoderAdd(host, collidingId, [100, 1400], false)])
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a] = tabs
      let saved: WorkflowJSON
      let renumbered = ''
      let localId = ''
      try {
        renumbered =
          await test.step('the Agent adds an interior encoder under the root encoder id', async () => {
            sendToAll(
              tabs,
              host.apply([encoderAdd(host, collidingId, [100, 900], true)]),
            )
            await expect
              .poll(() => interiorTypeCounts(a.page))
              .toMatchObject({ CLIPTextEncode: 2, KSampler: 1 })
            return a.page.evaluate(() => {
              const canvas = window.app!.canvas
              const node = canvas.graph!.nodes.find(
                ({ type, pos }) =>
                  type === 'CLIPTextEncode' && pos[0] === 100 && pos[1] === 900,
              )!
              canvas.centerOnNode(node)
              canvas.setDirty(true, true)
              return String(node.id)
            })
          })
        expect(renumbered).not.toBe(String(collidingId))

        await test.step('the user drags that encoder and adds an encoder of their own', async () => {
          const header = a.nodes
            .getNodeLocator(renumbered)
            .locator('[data-testid^="node-header-"]')
          await expect(header).toBeVisible()
          const box = await header.boundingBox()
          assert(box)
          const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
          await a.page.mouse.move(x, y, { steps: 5 })
          await a.page.mouse.down()
          await a.page.mouse.move(x + 150, y - 120, { steps: 12 })
          await a.page.mouse.up()
          await expect
            .poll(() =>
              a.page.evaluate(
                (id) => [...window.app!.canvas.graph!.getNodeById(id)!.pos],
                toNodeId(renumbered),
              ),
            )
            .not.toEqual([100, 900])
          localId = await humanAdd(a.page, 'CLIPTextEncode', [600, 1700])
          await expect
            .poll(() => interiorTypeCounts(a.page))
            .toMatchObject({ CLIPTextEncode: 3, KSampler: 1 })
        })

        sendToAll(
          tabs,
          host.apply([
            { op: 'delete_node', node_id: collidingId, removed_links: [] },
          ]),
        )
        await expect
          .poll(() =>
            a.page.evaluate(
              (id) => window.app!.graph.getNodeById(id) === null,
              toNodeId(collidingId),
            ),
          )
          .toBe(true)
        saved = await savedCanvas(a.page)
      } finally {
        await close()
      }
      host.apply([encoderAdd(host, 51, [100, 1200], true)])

      const reopened = await openTwoTabs(browser, agentFlagEnabled, host, saved)
      try {
        await test.step('two tabs reopening the saved workflow show the dragged copy, the rebuilt Agent encoder and the user’s encoder', async () => {
          await Promise.all(
            reopened.tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(localId)).toBeVisible(),
            ),
          )
          await expectInteriorTypes(reopened.tabs, String(collidingId), {
            CLIPTextEncode: 5,
            KSampler: 1,
          })
        })

        await test.step('the Agent deleting its encoder leaves the user’s encoder on both tabs', async () => {
          sendToAll(
            reopened.tabs,
            host.apply([
              {
                op: 'delete_node',
                path: [HOST_ID],
                node_id: collidingId,
                removed_links: [],
              },
            ]),
          )
          await Promise.all(
            reopened.tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(String(collidingId))).toHaveCount(0),
            ),
          )
          await Promise.all(
            reopened.tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(localId)).toBeVisible(),
            ),
          )
          await expectInteriorTypes(reopened.tabs, localId, {
            CLIPTextEncode: 4,
            KSampler: 1,
          })
        })
      } finally {
        await reopened.close()
      }
    })

    test('FE-5428 shows a node the Agent added inside a subgraph it redefined in the same update', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const redefine = replaceSeedDefinition(host)
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        const frame = host.apply([
          redefine,
          encoderAdd(host, REPLACEMENT_ENCODER_ID, [100, 900], true),
        ])
        sendToAll(tabs, frame)
        await expectInteriorTypes(tabs, String(REPLACEMENT_ENCODER_ID), {
          CLIPTextEncode: 2,
          KSampler: 1,
        })
      } finally {
        await close()
      }
    })

    for (const { held, added, from, to } of [
      { held: 'CLIPTextEncode', added: 'KSampler', from: 50, to: 52 },
      { held: 'KSampler', added: 'CLIPTextEncode', from: 52, to: 50 },
    ])
      test(`FE-5428 wires a new ${added} the Agent added inside a subgraph it redefined to the ${held} it added earlier`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120000)
        const heldId = 50
        const addedId = 52
        const host = agentSubgraphHostDoc()
        const { tabs, close } = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
        )
        try {
          await test.step(`the Agent adds a ${held} inside the subgraph`, async () => {
            sendToAll(
              tabs,
              host.apply([interiorSeedCopyAdd(host, held, heldId, [100, 900])]),
            )
            await Promise.all(
              tabs.map(({ nodes }) =>
                expect(nodes.getNodeLocator(String(heldId))).toBeVisible(),
              ),
            )
          })

          await test.step(`one update redefines the subgraph, adds a ${added} and links the encoder to the sampler`, async () => {
            sendToAll(
              tabs,
              host.apply([
                replaceSeedDefinition(host),
                interiorSeedCopyAdd(host, added, addedId, [500, 900]),
                {
                  op: 'connect',
                  path: [HOST_ID],
                  link_id: 61,
                  from_node: from,
                  from_slot: 0,
                  to_node: to,
                  to_slot: 1,
                  link_type: 'CONDITIONING',
                },
              ]),
            )
            expect(documentShape(host).links).toContain(
              'new CLIPTextEncode:0->new KSampler:1',
            )
            await expect
              .poll(
                () =>
                  Promise.all(
                    tabs.map(async ({ page, seedIds }) =>
                      (await canvasShape(page, seedIds)).links.includes(
                        'new CLIPTextEncode:0->new KSampler:1',
                      ),
                    ),
                  ),
                { timeout: 15_000 },
              )
              .toEqual([true, true])
          })
        } finally {
          await close()
        }
      })

    const HELD_LINK = 'new CLIPTextEncode:0->new KSampler:1'
    const heldLinkConnect = {
      op: 'connect',
      path: [HOST_ID],
      link_id: 61,
      from_node: 50,
      from_slot: 0,
      to_node: 52,
      to_slot: 1,
      link_type: 'CONDITIONING',
    } as const

    function linkedOn(tabs: Tab[]): Promise<boolean[]> {
      return Promise.all(
        tabs.map(async ({ page, seedIds }) =>
          (await canvasShape(page, seedIds)).links.includes(HELD_LINK),
        ),
      )
    }

    async function addHeldPair(host: HostDoc, tabs: Tab[]): Promise<void> {
      for (const [type, id, pos] of [
        ['CLIPTextEncode', 50, [100, 900]],
        ['KSampler', 52, [500, 900]],
      ] as const) {
        sendToAll(
          tabs,
          host.apply([interiorSeedCopyAdd(host, type, id, [...pos])]),
        )
        await Promise.all(
          tabs.map(({ nodes }) =>
            expect(nodes.getNodeLocator(String(id))).toBeVisible(),
          ),
        )
      }
    }

    test('FE-5428 wires two nodes the Agent added earlier when it links them in the update that redefines their subgraph', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await test.step('the Agent adds an encoder and a sampler inside the subgraph, one update each', async () => {
          await addHeldPair(host, tabs)
          expect(await linkedOn(tabs)).toEqual([false, false])
        })

        await test.step('one update redefines the subgraph and links the encoder to the sampler', async () => {
          sendToAll(
            tabs,
            host.apply([replaceSeedDefinition(host), heldLinkConnect]),
          )
          expect(documentShape(host).links).toContain(HELD_LINK)
          await expect
            .poll(() => linkedOn(tabs), { timeout: 15_000 })
            .toEqual([true, true])
        })
      } finally {
        await close()
      }
    })

    test('FE-5428 keeps a link between two Agent-added nodes disconnected on the tab that disconnected it when the subgraph is redefined', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a] = tabs
      try {
        await test.step('the Agent adds an encoder and a sampler, then links them', async () => {
          await addHeldPair(host, tabs)
          sendToAll(tabs, host.apply([heldLinkConnect]))
          await expect.poll(() => linkedOn(tabs)).toEqual([true, true])
        })

        await test.step('the first tab disconnects the sampler input', async () => {
          await a.page.evaluate((id) => {
            const graph = window.app!.canvas.graph!
            graph.getNodeById(id)!.disconnectInput(1)
          }, toNodeId(52))
          drain(a)
          expect(await linkedOn(tabs)).toEqual([false, true])
          expect(documentShape(host).links).toContain(HELD_LINK)
        })

        await test.step('a redefinition that adds a node leaves the first tab disconnected', async () => {
          sendToAll(
            tabs,
            host.apply([
              replaceSeedDefinition(host),
              interiorSeedCopyAdd(host, 'CLIPTextEncode', 53, [100, 1200]),
            ]),
          )
          await Promise.all(
            tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator('53')).toBeVisible(),
            ),
          )
          await redraw(a.page)
          expect(await linkedOn(tabs)).toEqual([false, true])
        })
      } finally {
        await close()
      }
    })

    test('FE-5428 keeps an Agent-added node the user deleted off that tab when the Agent renames the subgraph before the deletion reaches it', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a, b] = tabs
      try {
        await test.step('the Agent adds an encoder inside the subgraph', async () => {
          sendToAll(
            tabs,
            host.apply([
              interiorSeedCopyAdd(host, 'CLIPTextEncode', 50, [100, 900]),
            ]),
          )
          await Promise.all(
            tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator('50')).toBeVisible(),
            ),
          )
        })

        await test.step('the first tab deletes the encoder, and the deletion is still on its way', async () => {
          await a.page.evaluate((id) => {
            const graph = window.app!.canvas.graph!
            graph.remove(graph.getNodeById(id)!)
          }, toNodeId(50))
          await expect(a.nodes.getNodeLocator('50')).toBeHidden()
          await expect.poll(() => a.socket.heldClientOps().length).toBe(1)
          expect(documentShape(host).nodes).toContain('new CLIPTextEncode')
        })

        await test.step('the Agent renames the subgraph, and the first tab still shows the encoder deleted', async () => {
          sendToAll(tabs, host.apply([replaceSeedDefinition(host)]))
          await expect
            .poll(() =>
              b.page.evaluate(
                () =>
                  window.app!.canvas.graph!.rootGraph.subgraphs.values().next()
                    .value!.name,
              ),
            )
            .toMatch(/^replacement /)
          await expect
            .poll(() =>
              a.page.evaluate(
                () =>
                  window.app!.canvas.graph!.rootGraph.subgraphs.values().next()
                    .value!.name,
              ),
            )
            .toMatch(/^replacement /)
          await redraw(a.page)
          await expect(a.nodes.getNodeLocator('50')).toBeHidden()
          await expect(b.nodes.getNodeLocator('50')).toBeVisible()
        })

        await test.step('the deletion arrives and both tabs match the document', async () => {
          await expectConverged(host, tabs)
          expect(documentShape(host).nodes).not.toContain('new CLIPTextEncode')
        })
      } finally {
        await close()
      }
    })

    test('FE-5428 removes a node and its link from both tabs when the Agent redefines the subgraph without them', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await test.step('the Agent adds an encoder and a sampler, then links them', async () => {
          await addHeldPair(host, tabs)
          sendToAll(tabs, host.apply([heldLinkConnect]))
          await expect.poll(() => linkedOn(tabs)).toEqual([true, true])
        })

        await test.step('one update redefines the subgraph without the encoder', async () => {
          sendToAll(
            tabs,
            host.apply([replaceSeedDefinition(host, withoutInterior(50))]),
          )
          const expected = documentShape(host)
          expect(expected.nodes).not.toContain('new CLIPTextEncode')
          expect(expected.nodes).toContain('new KSampler')
          expect(expected.links).not.toContain(HELD_LINK)
          await Promise.all(
            tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator('50')).toBeHidden(),
            ),
          )
          await Promise.all(
            tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator('52')).toBeVisible(),
            ),
          )
          await expect
            .poll(
              () =>
                Promise.all(
                  tabs.map(({ page, seedIds }) => canvasShape(page, seedIds)),
                ),
              { timeout: 15_000 },
            )
            .toEqual([expected, expected])
        })
      } finally {
        await close()
      }
    })

    test('FE-5428 removes a subgraph input wire from both tabs when the Agent redefines the subgraph without only that wire', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        const before = documentInputWires(host)
        const kept = before.filter((wire) => !wire.startsWith('positive->'))
        expect(kept).toHaveLength(before.length - 1)
        const interior = await canvasShape(tabs[0].page, tabs[0].seedIds)

        await test.step('both tabs start with the positive input wired', async () => {
          await expect
            .poll(() =>
              Promise.all(
                tabs.map(
                  async ({ page }) => (await canvasInputWires(page)).live,
                ),
              ),
            )
            .toEqual([before, before])
        })

        await test.step('one update redefines the subgraph without only that wire', async () => {
          sendToAll(
            tabs,
            host.apply([
              replaceSeedDefinition(host, (definition) => {
                const links = definition.links as {
                  origin_id: string | number
                  origin_slot: number
                  target_id: string | number
                  target_slot: number
                }[]
                const docDefinition = zComfyWorkflow.parse(host.projection())
                  .definitions?.subgraphs[0]
                const positive = docDefinition?.inputs?.findIndex(
                  (input) => input.name === 'positive',
                )
                return {
                  ...definition,
                  links: links.filter(
                    (link) =>
                      !(
                        Number(link.origin_id) === -10 &&
                        link.origin_slot === positive
                      ),
                  ),
                }
              }),
            ]),
          )
          expect(documentInputWires(host)).toEqual(kept)
          const listed = (await canvasInputWires(tabs[0].page)).listed.map(
            (entry) => (entry.startsWith('positive:') ? 'positive:0' : entry),
          )
          await expect
            .poll(
              () => Promise.all(tabs.map(({ page }) => canvasInputWires(page))),
              { timeout: 15_000 },
            )
            .toEqual([
              { live: kept, saved: kept, listed },
              { live: kept, saved: kept, listed },
            ])
          expect(
            await Promise.all(
              tabs.map(({ page, seedIds }) => canvasShape(page, seedIds)),
            ),
          ).toEqual([interior, interior])
        })
      } finally {
        await close()
      }
    })

    ;[undefined, 'Pier instance'].forEach((title) => {
      test(`FE-5428 exports and reopens the name the Agent gave a subgraph it redefined${title ? ', keeping the instance title the user set' : ''}`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120000)
        const definitionId = subgraphWorkflow.definitions.subgraphs[0].id
        const seed = seedWithInstanceTitle(title)
        const host = agentSubgraphHostDoc(seed)
        const redefine = replaceSeedDefinition(host)
        const name = definitionNameOf(redefine)
        const shownTitle = title ?? name
        const saved = test.info().outputPath('export.json')
        const { tabs, close } = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          seed,
        )
        try {
          sendToAll(tabs, host.apply([redefine]))
          await expect
            .poll(() =>
              Promise.all(
                tabs.map(({ page }) => savedNameAndTitle(page, definitionId)),
              ),
            )
            .toEqual([
              { name, title: shownTitle },
              { name, title: shownTitle },
            ])
          const download = tabs[0].page.waitForEvent('download')
          await new Topbar(tabs[0].page).exportWorkflow('renamed')
          await (await download).saveAs(saved)
        } finally {
          await close()
        }
        const exported = zComfyWorkflow.parse(
          JSON.parse(await readFile(saved, 'utf8')),
        )
        expect(exported.definitions?.subgraphs[0].name).toBe(name)
        const context = await browser.newContext({
          viewport: { width: 1920, height: 1280 },
        })
        try {
          const page = await context.newPage()
          await bootAgentApp(page, agentFlagEnabled, {
            onboardingCompleted: true,
            settings: { 'Comfy.VueNodes.Enabled': true },
            objectInfo: agentSubgraphNodeDefs,
          })
          await page.locator('#comfy-file-input').setInputFiles({
            name: 'renamed.json',
            mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify(exported)),
          })
          const nodes = new VueNodeHelpers(page)
          await expect(nodes.getNodeLocator(HOST_ID)).toContainText(shownTitle)
          await nodes.enterSubgraph(HOST_ID)
          await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
          await expect(page.getByTestId('subgraph-breadcrumb')).toContainText(
            name,
          )
        } finally {
          await context.close()
        }
      })
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26036#discussion_r5053114917
// Two seed samplers both load renumbered: doc 11 shares its host's id and doc
// 9 shares a root encoder's id. Canvas-only encoder 30 keeps the definition
// unpaired. The host deletes both samplers, together or one frame at a time,
// in either order. `unlinked` names the sampler that holds no link, if any.
// Every tab must drop exactly the deleted samplers after each frame, keep a
// surviving sampler with its links, and keep every encoder. A tab that also
// holds an unsent local sampler keeps it. An unlinked seed leaves too: its
// position and widget values together identify it, which a sampler of the
// user's own does not match (the "keeps an unrelated local sampler" cases).
interface DualCase {
  unlinked: 0 | 9 | 11
  first: 9 | 11
  split: boolean
  local: boolean
}

type DualSeedNode =
  (typeof subgraphWorkflow.definitions.subgraphs)[0]['nodes'][number]

interface LiveSampler {
  id: string
  links: number[]
}

/** Points the links that end at node `from` at node `to` instead. */
function retargetLinks(
  links: { target_id: number }[],
  from: number,
  to: number,
): void {
  for (const link of links) if (link.target_id === from) link.target_id = to
}

function unlinkedCopy(node: DualSeedNode, id: number): DualSeedNode {
  return {
    ...structuredClone(node),
    id,
    inputs: node.inputs.map((input) => ({
      ...input,
      link: null as unknown as number,
    })),
    outputs: node.outputs.map((output) => ({
      ...output,
      links: [] as unknown as null,
    })),
  }
}

/** The seed with two renumbered samplers, linked as `unlinked` says. */
function dualSamplerSeed({ unlinked }: DualCase) {
  const seed = structuredClone(subgraphWorkflow)
  const definition = seed.definitions.subgraphs[0]
  const [encoder, sampler] = definition.nodes
  seed.nodes.push(
    unlinkedCopy(encoder, 9) as unknown as (typeof seed.nodes)[number],
  )
  const second = unlinkedCopy(sampler, 9)
  second.pos = [second.pos[0], second.pos[1] + 360]
  definition.nodes.push(second)
  if (unlinked === 0) {
    definition.links.find((link) => link.id === 13)!.target_id = 9
    sampler.inputs[1].link = null as unknown as number
    second.inputs[1].link = 13
  } else if (unlinked === 11) {
    sampler.id = 9
    second.id = 11
    for (const link of definition.links)
      if (link.target_id === 11) link.target_id = 9
  }
  const host = agentSubgraphHostDoc(seed)
  const extra = unlinkedCopy(encoder, 30)
  extra.pos = [extra.pos[0], extra.pos[1] + 300]
  definition.nodes.push(extra)
  return { seed: seed as WorkflowJSON, host, definition, encoder }
}

/** The document id a live seed sampler had, from the links it kept. */
function dualDocId({ unlinked }: DualCase, sampler: LiveSampler): number {
  if (unlinked) return sampler.links.length ? 20 - unlinked : unlinked
  return sampler.links.includes(13) ? 9 : 11
}

function liveSamplers(page: Page, localId?: string): Promise<LiveSampler[]> {
  return page.evaluate(
    (localId) =>
      window
        .app!.canvas.graph!.nodes.filter(
          (node) => node.type === 'KSampler' && String(node.id) !== localId,
        )
        .map((node) => ({
          id: String(node.id),
          links: node.inputs
            .map((input) => input.link)
            .filter((link) => link != null)
            .map(Number),
        })),
    localId,
  )
}

/** The ids among `ids` that the canvas does not show. */
async function hiddenNodes(
  tab: Tab,
  ids: readonly string[],
): Promise<string[]> {
  const shown = await Promise.all(
    ids.map((id) => tab.nodes.getNodeLocator(id).isVisible()),
  )
  return ids.filter((_, index) => !shown[index])
}

/** Which seed samplers a tab shows, by document id, with their links. */
async function shownSamplers(
  tab: Tab,
  testCase: DualCase,
  before: readonly LiveSampler[],
): Promise<[number, number[]][]> {
  const hidden = new Set(
    await hiddenNodes(
      tab,
      before.map(({ id }) => id),
    ),
  )
  const live = new Map(
    (await liveSamplers(tab.page)).map((sampler) => [sampler.id, sampler]),
  )
  return before
    .filter(({ id }) => !hidden.has(id) && live.has(id))
    .map((sampler): [number, number[]] => [
      dualDocId(testCase, sampler),
      live.get(sampler.id)!.links,
    ])
    .sort(([a], [b]) => a - b)
}

function expectedSamplers(
  testCase: DualCase,
  before: readonly LiveSampler[],
  deleted: ReadonlySet<number>,
): [number, number[]][] {
  return (
    before
      .map((sampler): [number, number[]] => [
        dualDocId(testCase, sampler),
        sampler.links,
      ])
      // An unlinked seed is still identified by its position and widget
      // values together, so it leaves too. A same-type node of the user's own
      // carries at most one of them and stays (see the local sampler cases).
      .filter(([docId]) => !deleted.has(docId))
      .sort(([a], [b]) => a - b)
  )
}

interface DualRun {
  tabs: readonly Tab[]
  host: HostDoc
  testCase: DualCase
  definition: ReturnType<typeof dualSamplerSeed>['definition']
  encoder: DualSeedNode
  before: readonly (readonly LiveSampler[])[]
  kept: readonly (readonly string[])[]
}

/**
 * The host deletes both samplers, in one frame or one per frame. After each
 * frame every tab shows exactly the samplers expected and keeps `kept`.
 */
async function deliverDualDeletes(run: DualRun): Promise<void> {
  const { tabs, host, testCase, definition, encoder, before, kept } = run
  const deletes = [testCase.first, 20 - testCase.first].map((nodeId) => ({
    op: 'delete_node' as const,
    path: [HOST_ID],
    node_id: nodeId,
    removed_links: definition.links
      .filter((link) => link.target_id === nodeId)
      .map((link) => link.id),
  }))
  const deleted = new Set<number>()
  for (const ops of testCase.split ? deletes.map((op) => [op]) : [deletes]) {
    for (const op of ops) deleted.add(op.node_id)

    await test.step(`the host deletes ${ops.map((op) => op.node_id).join(' and ')}`, async () => {
      // A distinct encoder marks this frame as delivered on each tab.
      const markerId = 50 + ops[0].node_id
      const marker = unlinkedCopy(encoder, markerId)
      marker.pos = [400, markerId * 10]
      sendToAll(
        tabs,
        host.apply([
          ...ops,
          {
            op: 'add_node',
            path: [HOST_ID],
            node_id: markerId,
            class_type: marker.type,
            pos: marker.pos,
            node: marker,
          },
        ]),
      )
      await Promise.all(
        tabs.map(async (tab) => {
          await expect(tab.nodes.getNodeLocator(String(markerId))).toBeVisible({
            timeout: 15_000,
          })
          await redraw(tab.page)
        }),
      )
      expect(
        zComfyWorkflow
          .parse(host.projection())
          .definitions!.subgraphs[0].nodes.map((node) => Number(node.id))
          .filter((id) => deleted.has(id)),
      ).toEqual([])
      expect(
        await Promise.all(
          tabs.map((tab, index) => shownSamplers(tab, testCase, before[index])),
        ),
      ).toEqual(
        tabs.map((_, index) =>
          expectedSamplers(testCase, before[index], deleted),
        ),
      )
      expect(
        await Promise.all(
          tabs.map((tab, index) => hiddenNodes(tab, kept[index])),
        ),
      ).toEqual(tabs.map(() => []))
    })
  }
}

/** Tab A's unsent local sampler, when the case has one. */
async function addLocalSampler(
  tab: Tab,
  { local }: DualCase,
): Promise<string | undefined> {
  if (!local) return undefined
  return humanAdd(tab.page, 'KSampler', [900, 900])
}

const DUAL_CASES: DualCase[] = [
  ...([0, 9, 11] as const).flatMap((unlinked) =>
    ([9, 11] as const).flatMap((first) =>
      [false, true].map((split) => ({ unlinked, first, split, local: false })),
    ),
  ),
  { unlinked: 0, first: 9, split: false, local: true },
  { unlinked: 0, first: 11, split: true, local: true },
]

test.describe(
  'Agent subgraph-interior deletes two renumbered samplers across two tabs',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    for (const testCase of DUAL_CASES)
      test(`FE-5428 removes both samplers (unlinked ${testCase.unlinked || 'none'}, ${testCase.first} first, ${testCase.split ? 'split' : 'together'}${testCase.local ? ', local sampler kept' : ''})`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120_000)
        const { seed, host, definition, encoder } = dualSamplerSeed(testCase)
        const { tabs, close } = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          seed,
        )
        try {
          const localId = await addLocalSampler(tabs[0], testCase)
          const before = await Promise.all(
            tabs.map(({ page }) => liveSamplers(page, localId)),
          )
          const kept = await Promise.all(
            tabs.map(({ page }) =>
              page.evaluate(
                (localId) =>
                  window
                    .app!.canvas.graph!.nodes.filter(
                      (node) =>
                        node.type !== 'KSampler' || String(node.id) === localId,
                    )
                    .map((node) => String(node.id)),
                localId,
              ),
            ),
          )
          // Both samplers load renumbered and are shown on both tabs.
          expect(
            before.map((list) =>
              list
                .map((sampler) => dualDocId(testCase, sampler))
                .sort((a, b) => a - b),
            ),
          ).toEqual([
            [9, 11],
            [9, 11],
          ])
          expect(
            before.flat().filter(({ id }) => id === '9' || id === '11'),
          ).toEqual([])
          expect(
            await Promise.all(
              tabs.map((tab, index) =>
                shownSamplers(tab, testCase, before[index]),
              ),
            ),
          ).toEqual(
            tabs.map((_, index) =>
              expectedSamplers(testCase, before[index], new Set()),
            ),
          )
          await deliverDualDeletes({
            tabs,
            host,
            testCase,
            definition,
            encoder,
            before,
            kept,
          })
        } finally {
          await close()
        }
      })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26036#discussion_r5053114911
    // The root encoder 9 that made LiteGraph renumber interior sampler 9 is
    // deleted first. The sampler is still a renumbered seed, and its link
    // still identifies it, so deleting it later must remove it.
    test('FE-5428 removes a renumbered sampler after the root node that collided with it is gone', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const testCase: DualCase = {
        unlinked: 0,
        first: 9,
        split: true,
        local: false,
      }
      const { seed, host, definition, encoder } = dualSamplerSeed(testCase)
      const { tabs, close } = await openTwoTabs(
        browser,
        agentFlagEnabled,
        host,
        seed,
      )
      const delivered = async (markerId: number) => {
        await Promise.all(
          tabs.map(async (tab) => {
            await expect(
              tab.nodes.getNodeLocator(String(markerId)),
            ).toBeVisible({ timeout: 15_000 })
            await redraw(tab.page)
          }),
        )
      }
      const marker = (markerId: number) => {
        const node = unlinkedCopy(encoder, markerId)
        node.pos = [400, markerId * 10]
        return {
          op: 'add_node' as const,
          path: [HOST_ID],
          node_id: markerId,
          class_type: node.type,
          pos: node.pos,
          node,
        }
      }
      try {
        const before = await Promise.all(
          tabs.map(({ page }) => liveSamplers(page)),
        )
        const seedOf = (list: readonly LiveSampler[]) =>
          list.find((sampler) => sampler.links.includes(13))
        const survivorOf = (list: readonly LiveSampler[]) =>
          list.find((sampler) => sampler.links.includes(12))
        // Both tabs show the renumbered seed (link 13) and the survivor
        // (link 12), and the seed no longer holds id 9.
        expect(
          before.map((list) => [
            seedOf(list)?.id ?? null,
            survivorOf(list)?.id ?? null,
          ]),
        ).toEqual(
          before.map(() => [
            expect.not.stringMatching(/^9$/),
            expect.any(String),
          ]),
        )
        await Promise.all(
          tabs.map(({ nodes }, index) =>
            expect(
              nodes.getNodeLocator(seedOf(before[index])!.id),
            ).toBeVisible(),
          ),
        )

        await test.step('the host deletes root encoder 9', async () => {
          sendToAll(
            tabs,
            host.apply([{ op: 'delete_node', node_id: 9, removed_links: [] }]),
          )
          await expect
            .poll(() =>
              Promise.all(
                tabs.map(({ page }) =>
                  page.evaluate(
                    (id) =>
                      window.app!.canvas.graph!.rootGraph.getNodeById(id)
                        ?.type ?? null,
                    toNodeId(9),
                  ),
                ),
              ),
            )
            .toEqual([null, null])
        })

        await test.step('the host deletes interior sampler 9', async () => {
          sendToAll(
            tabs,
            host.apply([
              {
                op: 'delete_node',
                path: [HOST_ID],
                node_id: 9,
                removed_links: definition.links
                  .filter((link) => link.target_id === 9)
                  .map((link) => link.id),
              },
              marker(72),
            ]),
          )
          await delivered(72)
          expect(
            zComfyWorkflow
              .parse(host.projection())
              .definitions!.subgraphs[0].nodes.map((node) => Number(node.id)),
          ).not.toContain(9)
          await Promise.all(
            tabs.map(({ nodes }, index) =>
              expect(
                nodes.getNodeLocator(seedOf(before[index])!.id),
              ).toHaveCount(0),
            ),
          )
          const after = await Promise.all(
            tabs.map(({ page }) => liveSamplers(page)),
          )
          expect(after).toEqual(before.map((list) => [survivorOf(list)]))
          await Promise.all(
            tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator('30')).toBeVisible(),
            ),
          )
        })
      } finally {
        await close()
      }
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050: an outbound
// interior widget write from a sampler LiteGraph renumbered on load (doc 11 ->
// live 12, because the root host is 11) is minted under its document id. The
// held op is released to the host exactly as the tab minted it; the fixture
// never rewrites its node id or path. The control sampler keeps its id.
test.describe(
  'Agent subgraph-interior outbound widget write from a renumbered sampler',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    const STEPS_SLOT = 2
    const LOCAL = 42
    const variants = [
      {
        label: 'renumbered seed sampler',
        samplerDocId: '11',
        renumbered: true,
      },
      {
        label: 'control sampler that keeps its id',
        samplerDocId: '20',
        renumbered: false,
      },
    ]
    for (const { label, samplerDocId, renumbered } of variants)
      test(`outbound steps edit on the ${label} reaches the host, the peer, a late tab and a reload`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(240000)
        const workflow = ((seed = structuredClone(subgraphWorkflow)) => {
          if (samplerDocId === '11') return seed
          const definition = seed.definitions.subgraphs[0]
          const renumber = (id: number) =>
            id === 11 ? Number(samplerDocId) : id
          definition.nodes = definition.nodes.map((node) => ({
            ...node,
            id: renumber(node.id),
          }))
          definition.links = definition.links.map((link) => ({
            ...link,
            target_id: renumber(link.target_id),
          }))
          definition.state.lastNodeId = Number(samplerDocId)
          return seed
        })()
        const definitionId = workflow.definitions.subgraphs[0].id
        const host = agentSubgraphHostDoc(workflow)
        const docSteps = () =>
          (
            zComfyWorkflow
              .parse(host.projection())
              .definitions!.subgraphs[0].nodes.find(
                (n) => String(n.id) === samplerDocId,
              )?.widgets_values as unknown[] | undefined
          )?.[STEPS_SLOT]
        const liveSampler = (tab: Tab) =>
          tab.page.evaluate((definitionId) => {
            const sampler = window
              .app!.canvas.graph!.rootGraph.subgraphs.get(definitionId)
              ?.nodes.find((node) => node.type === 'KSampler')
            return {
              id: String(sampler?.id),
              steps: sampler?.widgets?.find((w) => w.name === 'steps')?.value,
            }
          }, definitionId)
        const observed: Record<string, unknown> = { label }
        const sockets: AgentFollowerHostSocket[] = []
        const closes: (() => Promise<void>)[] = []
        const open = async (seed: WorkflowJSON) => {
          const opened = await openTab(
            browser,
            agentFlagEnabled,
            host,
            sockets,
            seed,
          )
          closes.push(opened.close)
          return opened.tab
        }
        try {
          const a = await open(workflow)
          const b = await open(workflow)
          const before = await liveSampler(a)
          observed.liveId = before.id
          observed.initialSteps = before.steps
          expect(before.id === samplerDocId).toBe(!renumbered)

          const box = a.nodes
            .getNodeLocator(before.id)
            .getByRole('spinbutton', { name: 'steps' })
          await box.fill(String(LOCAL))
          await box.press('Enter')
          await expect.poll(() => a.socket.heldClientOps().length).toBe(1)
          const [{ op, node_id, path }] =
            a.socket.heldClientOps() as unknown as {
              op: string
              node_id?: unknown
              path?: unknown
            }[]
          observed.outbound = { op, node_id: String(node_id), path }

          drain(a)
          await expect
            .poll(() => a.socket.humanOpOutcomes().length, { timeout: 15_000 })
            .toBeGreaterThan(0)
          observed.outcomes = a.socket
            .humanOpOutcomes()
            .map(({ outcome }) => outcome)
          observed.rejections = rejectedHumanOps(a)
          // Give the host frame time to reach both tabs before reading.
          await expect
            .poll(async () => (await liveSampler(b)).steps, { timeout: 10_000 })
            .toBe(LOCAL)
            .catch(() => undefined)
          observed.docSteps = docSteps()
          observed.editingSteps = (await liveSampler(a)).steps
          observed.peerSteps = (await liveSampler(b)).steps

          const late = await open(workflow)
          await expect
            .poll(async () => (await liveSampler(late)).steps, {
              timeout: 10_000,
            })
            .toBe(LOCAL)
            .catch(() => undefined)
          observed.lateSteps = (await liveSampler(late)).steps

          const reloaded = await open(host.projection())
          await expect
            .poll(async () => (await liveSampler(reloaded)).steps, {
              timeout: 10_000,
            })
            .toBe(LOCAL)
            .catch(() => undefined)
          observed.reloadSteps = (await liveSampler(reloaded)).steps
          observed.docStepsAfter = docSteps()
        } finally {
          await Promise.all(closes.map((close) => close()))
        }
        expect(observed).toMatchObject({
          outbound: {
            op: 'set_widget',
            node_id: samplerDocId,
            path: [HOST_ID, samplerDocId],
          },
          outcomes: ['applied'],
          docSteps: LOCAL,
          editingSteps: LOCAL,
          peerSteps: LOCAL,
          lateSteps: LOCAL,
          reloadSteps: LOCAL,
        })
      })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5057294253
    // The local edit stays on the editing canvas while a conflicting host
    // edit to the same sampler arrives ahead of it, then every tab settles on
    // the value the document holds once the held edit is judged.
    test('a held steps edit on the renumbered seed sampler outlasts a conflicting host edit', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180000)
      const CONFLICT = 7
      const samplerDocId = '11'
      const workflow = structuredClone(subgraphWorkflow)
      const definitionId = workflow.definitions.subgraphs[0].id
      const host = agentSubgraphHostDoc(workflow)
      const docSteps = () =>
        (
          zComfyWorkflow
            .parse(host.projection())
            .definitions!.subgraphs[0].nodes.find(
              (n) => String(n.id) === samplerDocId,
            )?.widgets_values as unknown[] | undefined
        )?.[STEPS_SLOT]
      const liveSampler = (tab: Tab) =>
        tab.page.evaluate((definitionId) => {
          const sampler = window
            .app!.canvas.graph!.rootGraph.subgraphs.get(definitionId)
            ?.nodes.find((node) => node.type === 'KSampler')
          return {
            id: String(sampler?.id),
            steps: sampler?.widgets?.find((w) => w.name === 'steps')?.value,
          }
        }, definitionId)
      const sockets: AgentFollowerHostSocket[] = []
      const closes: (() => Promise<void>)[] = []
      const open = async () => {
        const opened = await openTab(
          browser,
          agentFlagEnabled,
          host,
          sockets,
          workflow,
        )
        closes.push(opened.close)
        return opened.tab
      }
      try {
        const a = await open()
        const b = await open()
        const before = await liveSampler(a)
        expect(before.id).not.toBe(samplerDocId)

        const box = a.nodes
          .getNodeLocator(before.id)
          .getByRole('spinbutton', { name: 'steps' })
        await box.fill(String(LOCAL))
        await box.press('Enter')
        await expect.poll(() => a.socket.heldClientOps().length).toBe(1)

        sendToAll(
          [a, b],
          host.apply([
            {
              op: 'set_widget',
              node_id: Number(samplerDocId),
              widget: 'steps',
              value: CONFLICT,
              path: [HOST_ID, samplerDocId],
              inner_widget: 'steps',
            },
          ]),
        )
        await expect
          .poll(async () => (await liveSampler(b)).steps)
          .toBe(CONFLICT)
        await redraw(a.page)
        expect((await liveSampler(a)).steps).toBe(LOCAL)
        await expect(box).toHaveValue(String(LOCAL))

        drain(a)
        await expect
          .poll(() => a.socket.humanOpOutcomes().length, { timeout: 15_000 })
          .toBeGreaterThan(0)
        const settled = docSteps()
        await expect
          .poll(async () => [
            (await liveSampler(a)).steps,
            (await liveSampler(b)).steps,
          ])
          .toEqual([settled, settled])
      } finally {
        await Promise.all(closes.map((close) => close()))
      }
    })
  },
)

const SECOND_WORKFLOW_ID = 'b92718a4-02ae-41e6-ae85-c33b7bb880f7'
/** The interior link from the encoder to the renumbered seed sampler. */
const SHARED_LINK_ID = 41

type LinkRow = [number, number, number, number, number]

/**
 * A second workflow carrying the same subgraph definition, node numbers and
 * link id as `first`, under its own workflow id. With `targetSlot` the shared
 * link ends on another sampler input, so the two documents differ.
 */
function workflowSharingDefinition(
  first: WorkflowJSON,
  targetSlot?: number,
): WorkflowJSON {
  const second = structuredClone(first) as unknown as {
    id: string
    definitions: {
      subgraphs: {
        nodes: { type: string; inputs?: { link?: number | null }[] }[]
        links: { id: number; target_slot: number }[]
      }[]
    }
  }
  second.id = SECOND_WORKFLOW_ID
  if (targetSlot !== undefined) {
    const definition = second.definitions.subgraphs[0]
    const link = definition.links.find((l) => l.id === SHARED_LINK_ID)
    const inputs = definition.nodes.find((n) => n.type === 'KSampler')?.inputs
    if (!link || !inputs) throw new Error('Missing shared sampler link')
    inputs[link.target_slot].link = null
    inputs[targetSlot].link = SHARED_LINK_ID
    link.target_slot = targetSlot
  }
  return second as unknown as WorkflowJSON
}

function liveLinks(page: Page): Promise<LinkRow[]> {
  return page.evaluate(() =>
    [...window.app!.canvas.graph!.links.values()]
      .map(
        (link) =>
          [
            link.id,
            link.origin_id,
            link.origin_slot,
            link.target_id,
            link.target_slot,
          ].map(Number) as LinkRow,
      )
      .sort((x, y) => x[0] - y[0]),
  )
}

function definitionOf(host: HostDoc) {
  const definition = zComfyWorkflow.parse(host.projection()).definitions
    ?.subgraphs[0]
  if (!definition) throw new Error('Missing subgraph definition')
  return definition
}

test.describe(
  'Agent subgraph-interior deletion after switching workflows',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5054614678
    // Two workflows share one subgraph definition, its node numbers and link
    // 41. LiteGraph renumbers the seed sampler (doc 30 -> live 31) in both,
    // because root node 30 holds its id. Switching to the second workflow
    // through New Workflow reuses the canvas's root graph object, so a
    // pairing recorded while the canvas showed something else must not decide
    // the second workflow's deletion, and the deletion must not reach the
    // first workflow.
    for (const targetSlot of [2, undefined])
      test(`FE-5428 deletes the renumbered seed sampler only in the workflow switched to (${targetSlot === undefined ? 'same' : 'different'} sampler input)`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120_000)
        const first = collidingRootSamplerWorkflow({
          samplerLinks: false,
          extraLink: SHARED_LINK_ID,
        })
        const second = workflowSharingDefinition(first, targetSlot)
        const firstHost = agentSubgraphHostDoc(first)
        const secondHost = agentSubgraphHostDoc(
          second,
          undefined,
          SECOND_WORKFLOW_ID,
        )
        const opened = await openTab(
          browser,
          agentFlagEnabled,
          firstHost,
          [],
          first,
        )
        const { tab } = opened
        const { page, socket, nodes } = tab
        const closes = [opened.close]
        try {
          await deliverMarked(tab, firstHost, [], 'first confirmed')
          const firstBefore = definitionOf(firstHost)
          const firstLinks = await liveLinks(page)
          const sampler = Number(await liveIdOfType(page, 'KSampler'))
          expect(sampler).not.toBe(30)
          expect(firstLinks).toContainEqual([SHARED_LINK_ID, 10, 0, sampler, 1])

          socket.addWorkflow(SECOND_WORKFLOW_ID, secondHost)
          await new Topbar(page).newWorkflowButton.click()
          await expect
            .poll(() =>
              socket
                .clientDocFrames()
                .some(
                  (f) =>
                    f.type === 'doc_unsubscribe' &&
                    f.workflowId === AGENT_SUBGRAPH_WORKFLOW_ID,
                ),
            )
            .toBe(true)
          await mockWorkflowPersistence(page, SECOND_WORKFLOW_ID)
          await mockAgentTurnApi(page, {
            message_id: '25406300-0000-4000-8000-000000000055',
            thread_id: '25406300-0000-4000-8000-000000000066',
            workflow_id: SECOND_WORKFLOW_ID,
          })
          await loadSeedIntoActiveTab(page, second)
          const panel = new AgentPanel(page)
          await panel.open()
          await panel.sendMessage('Edit the second workflow')
          await expect
            .poll(() =>
              socket
                .clientDocFrames()
                .some(
                  (f) =>
                    f.type === 'doc_subscribe' &&
                    f.workflowId === SECOND_WORKFLOW_ID,
                ),
            )
            .toBe(true)
          await nodes.enterSubgraph(HOST_ID)
          await deliverMarked(tab, secondHost, [], 'second confirmed')
          const secondLinks = await liveLinks(page)
          expect(secondLinks).toContainEqual([
            SHARED_LINK_ID,
            10,
            0,
            sampler,
            targetSlot ?? 1,
          ])

          await nodes.deleteNode(String(sampler))
          await expect(nodes.getNodeLocator(String(sampler))).toBeHidden()
          const remaining = secondLinks.filter((l) => l[0] !== SHARED_LINK_ID)
          await expect.poll(() => liveLinks(page)).toEqual(remaining)
          const saved = await page.evaluate(() =>
            window.app!.canvas.graph!.rootGraph.serialize(),
          )
          await deliverMarked(tab, secondHost, [], 'after delete')
          expect(drain(tab)).toMatchObject([
            {
              op: 'delete_node',
              node_id: '30',
              path: [HOST_ID],
              removed_links: [SHARED_LINK_ID],
            },
          ])
          expect(definitionOf(firstHost)).toEqual(firstBefore)
          expect(definitionOf(secondHost).nodes.map((n) => n.type)).toEqual([
            'CLIPTextEncode',
          ])
          await opened.close()
          closes.length = 0

          const reopen = async (
            host: HostDoc,
            seed: WorkflowJSON,
            workflowId: string,
          ): Promise<Page> => {
            const fresh = await openTab(
              browser,
              agentFlagEnabled,
              host,
              [],
              seed,
              INTERIOR_ID,
              workflowId,
            )
            closes.push(fresh.close)
            await deliverMarked(fresh.tab, host, [], `reopened ${workflowId}`)
            return fresh.tab.page
          }
          const firstAgain = await reopen(
            firstHost,
            first,
            AGENT_SUBGRAPH_WORKFLOW_ID,
          )
          await expect.poll(() => liveLinks(firstAgain)).toEqual(firstLinks)
          await expect
            .poll(() => interiorTypes(firstAgain))
            .toEqual(['CLIPTextEncode', 'KSampler'])
          const secondAgain = await reopen(
            secondHost,
            saved as unknown as WorkflowJSON,
            SECOND_WORKFLOW_ID,
          )
          await expect.poll(() => liveLinks(secondAgain)).toEqual(remaining)
          await expect
            .poll(() => interiorTypes(secondAgain))
            .toEqual(['CLIPTextEncode'])
        } finally {
          await Promise.all(closes.map((close) => close()))
        }
      })
  },
)
