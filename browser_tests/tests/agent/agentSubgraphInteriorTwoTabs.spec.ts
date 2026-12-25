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
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { nextFrame } from '@e2e/fixtures/utils/timing'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Browser, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { AgentWsEvent } from '@/workbench/extensions/agent/schemas/agentApiSchema'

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

async function openTwoTabs(
  browser: Browser,
  agentFlagEnabled: boolean,
  host: HostDoc,
  seed: WorkflowJSON = subgraphWorkflow,
): Promise<{ tabs: [Tab, Tab]; close: () => Promise<void> }> {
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
          message_id: `25406300-0000-4000-8000-00000000000${index}`,
          thread_id: `25406300-0000-4000-8000-00000000001${index}`,
          workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
        })
        await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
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
    await expect(nodes.getNodeLocator(INTERIOR_ID)).toBeVisible()
    tabs.push({ page, socket, nodes, seedIds })
  }
  return {
    tabs: [tabs[0], tabs[1]],
    close: async () => {
      for (const context of contexts) await context.close()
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

function sendToAll(tabs: Tab[], frame: HostFrame): void {
  for (const tab of tabs) tab.socket.send(frame)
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

/** The seed workflow plus an empty second subgraph and a root instance of it. */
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

/**
 * Has the host delete the seed text encoder and add a same-type replacement
 * that feeds the sampler's positive input, as an Agent replacing a node does.
 */
/** An encoder like the seed one under `id`, inside the subgraph or at the root. */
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

/** `definition` without interior node `nodeId` and the links that touch it. */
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

/** Each wire from a subgraph input, as `input->node type:input name`. */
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

/**
 * The subgraph input wires the canvas holds, the ones it would save, and the
 * link ids each input still lists.
 */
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

/** A `define_subgraph` `host` accepts as a replacement of its stored definition. */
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
  // A replacement applies only when its digest sorts after the stored one; 64
  // attempts failed about one call in 65.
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

/** An interior copy of the seed node of `type` under `id`. */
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

/** Each tab shows node `visibleId` and exactly `counts` nodes per type. */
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

/** The subgraph seed, with the instance titled `title` when one is given. */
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

/** The definition name the canvas would save, and the instance title it shows. */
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

test.describe(
  'Agent subgraph-interior creates and links across two tabs',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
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

        saved = await a.page.evaluate(
          () => window.app!.graph.serialize() as unknown as WorkflowJSON,
        )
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
            return a.page.evaluate(
              () => window.app!.graph.serialize() as unknown as WorkflowJSON,
            )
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5051634003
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

        saved = await a.page.evaluate(
          () => window.app!.graph.serialize() as unknown as WorkflowJSON,
        )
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198698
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

        saved = await a.page.evaluate(
          () => window.app!.graph.serialize() as unknown as WorkflowJSON,
        )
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198685
    test('FE-5428 shows an Agent-added interior node the saved workflow never had beside the user’s own node of that type after the root node holding its id is deleted', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180000)
      const collidingId = 30
      const host = agentSubgraphHostDoc()
      const { tabs, close } = await openTwoTabs(browser, agentFlagEnabled, host)
      const [a] = tabs
      let saved: WorkflowJSON
      let localId = ''
      try {
        saved =
          await test.step('the user adds an encoder of their own inside the subgraph and saves before the Agent adds anything', async () => {
            localId = await humanAdd(a.page, 'CLIPTextEncode', [100, 1700])
            await expect
              .poll(() => interiorTypeCounts(a.page))
              .toMatchObject({ CLIPTextEncode: 2, KSampler: 1 })
            return a.page.evaluate(
              () => window.app!.graph.serialize() as unknown as WorkflowJSON,
            )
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
          await expectInteriorTypes(reopened.tabs, localId, {
            CLIPTextEncode: 2,
            KSampler: 1,
          })
        })
      } finally {
        await reopened.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5053554936
    test('FE-5428 shows one copy of an Agent-added interior node the user dragged after a root id collision beside the user’s own unsent node when the saved workflow is reopened', async ({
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
        saved = await a.page.evaluate(
          () => window.app!.graph.serialize() as unknown as WorkflowJSON,
        )
      } finally {
        await close()
      }
      host.apply([encoderAdd(host, 51, [100, 1200], true)])

      const reopened = await openTwoTabs(browser, agentFlagEnabled, host, saved)
      try {
        await test.step('two tabs reopening the saved workflow show the dragged encoder once and the user’s encoder', async () => {
          await Promise.all(
            reopened.tabs.map(({ nodes }) =>
              expect(nodes.getNodeLocator(localId)).toBeVisible(),
            ),
          )
          await expectInteriorTypes(reopened.tabs, renumbered, {
            CLIPTextEncode: 4,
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
              expect(nodes.getNodeLocator(renumbered)).toHaveCount(0),
            ),
          )
          await expectInteriorTypes(reopened.tabs, localId, {
            CLIPTextEncode: 3,
            KSampler: 1,
          })
        })
      } finally {
        await reopened.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25901#discussion_r5025242931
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052007628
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052007628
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198701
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5052198689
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026#discussion_r5053290604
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26026 (FE-5428: the export kept the old definition name)
    for (const title of [undefined, 'Pier instance'])
      test(`FE-5428 exports and reopens the name the Agent gave a subgraph it redefined${title ? ', keeping the instance title the user set' : ''}`, async ({
        browser,
        agentFlagEnabled,
      }) => {
        test.setTimeout(120000)
        const definitionId = subgraphWorkflow.definitions.subgraphs[0].id
        const seed = seedWithInstanceTitle(title)
        const host = agentSubgraphHostDoc(seed)
        const redefine = replaceSeedDefinition(host)
        const name = (
          redefine as unknown as { subgraph_definition: { name: string } }
        ).subgraph_definition.name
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
  },
)
