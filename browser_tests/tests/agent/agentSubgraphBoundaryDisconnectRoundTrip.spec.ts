// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053518707
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#discussion_r5053765442
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#pullrequestreview-6530120501
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#pullrequestreview-6543113473
// A peer deletion of a subgraph boundary link, in either direction: a direct
// boundary input to boundary output pass-through, and an interior origin into
// a boundary output. Each deletion must leave both boundary slot lists free
// of the deleted id, keep the input's other links and the host's promoted
// widget, and tell the origin. A human break of the same slot must undo
// cleanly afterwards. A tab cannot send a boundary link edit, so the peer
// direction is the only one that reaches the document; human steps stay local.
// Two shapes are out of reach and not exercised: a peer re-adding a
// pass-through (the applier skips input-to-output adds), and an undo of a
// PrimitiveNode wire into a boundary output (the primitive refuses any
// boundary output connect, so it only exists when loaded).
import type { WidgetCatalog } from '@comfyorg/comfy-multi-player'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphNodeDefs,
  agentSubgraphTwinPromptsWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { TestIds } from '@e2e/fixtures/selectors'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { BrowserContext, Page } from '@playwright/test'
import { expect } from '@playwright/test'

const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const SAMPLER_ID = 11
const TEXT_LINK_ID = 10
const PASS_LINK_ID = 61
const PRIMITIVE_ID = 13
const SEED_LINK_ID = 70
const BOUNDARY_LINK_ID = 71
const LATENT_LINK_ID = 73
const LATENT_RELINK_ID = 74
const OUTPUT_IDS = [
  '7c1a4f0e-26a3-4b5e-9f42-000000026051',
  '7c1a4f0e-26a3-4b5e-9f42-000000026052',
  '7c1a4f0e-26a3-4b5e-9f42-000000026053',
]
const TEXT_OUT = 0
const SEED_OUT = 1
const LATENT_OUT = 2

const catalog: WidgetCatalog = {
  types: {
    AgentClipSource: { widget_order: [] },
    CLIPTextEncode: { widget_order: ['text'] },
    KSampler: {
      widget_order: [
        'seed',
        'control_after_generate',
        'steps',
        'cfg',
        'sampler_name',
        'scheduler',
        'denoise',
      ],
    },
    PrimitiveNode: { widget_order: ['value', 'control_after_generate'] },
  },
}

type Seed = ReturnType<typeof agentSubgraphTwinPromptsWorkflow>
interface Link {
  id: number
  origin_id: number
  origin_slot: number
  target_id: number
  target_slot: number
  type: string
}
interface Slot {
  name: string
  type?: string
  widget?: { name: string }
  link?: number | null
  links?: number[] | null
}
interface Definition {
  id: string
  nodes: { id: number; inputs?: Slot[]; outputs?: Slot[] }[]
  links: Link[]
  inputs: { name: string; linkIds: number[] }[]
  outputs: { name: string; linkIds: number[] }[]
  state: { lastNodeId: number; lastLinkId: number }
}

const definitionOf = (workflow: Seed) =>
  workflow.definitions.subgraphs[0] as unknown as Definition

const toOutput = (id: number, origin: number, slot: number, target: number) =>
  ({
    id,
    origin_id: origin,
    origin_slot: slot,
    target_id: -20,
    target_slot: target,
    type: ['STRING', 'INT', 'LATENT'][target],
  }) satisfies Link

/**
 * The twin-prompt asset with three boundary outputs:
 * - `text_out`, fed straight from the boundary `text` input, which also feeds
 *   the prompt and so keeps the host's promoted text widget;
 * - `seed_out`, fed by a PrimitiveNode that also drives the sampler's seed in
 *   place of the boundary seed input;
 * - `latent_out`, fed by the sampler.
 */
function boundarySeed(): Seed {
  const workflow = agentSubgraphTwinPromptsWorkflow()
  const def = definitionOf(workflow)
  const sampler = def.nodes.find((n) => n.id === SAMPLER_ID)!
  const textSlot = def.inputs.findIndex((i) => i.name === 'text')
  const seedSlot = sampler.inputs!.findIndex((i) => i.name === 'seed')
  def.links = def.links.filter((l) => l.id !== 16)
  def.inputs.find((i) => i.name === 'seed')!.linkIds = []
  def.inputs[textSlot].linkIds = [TEXT_LINK_ID, PASS_LINK_ID]
  sampler.inputs![seedSlot].link = SEED_LINK_ID
  sampler.outputs![0].links = [LATENT_LINK_ID]
  def.nodes.push({
    id: PRIMITIVE_ID,
    type: 'PrimitiveNode',
    pos: [300, 800],
    size: [260, 110],
    flags: {},
    order: 3,
    mode: 0,
    inputs: [],
    outputs: [
      {
        name: 'INT',
        type: 'INT',
        widget: { name: 'seed' },
        links: [SEED_LINK_ID, BOUNDARY_LINK_ID],
      },
    ],
    properties: { 'Run widget replace on values': false },
    widgets_values: [5, 'fixed'],
  } as Definition['nodes'][number])
  def.links.push(
    toOutput(PASS_LINK_ID, -10, textSlot, TEXT_OUT),
    {
      id: SEED_LINK_ID,
      origin_id: PRIMITIVE_ID,
      origin_slot: 0,
      target_id: SAMPLER_ID,
      target_slot: seedSlot,
      type: 'INT',
    },
    toOutput(BOUNDARY_LINK_ID, PRIMITIVE_ID, 0, SEED_OUT),
    toOutput(LATENT_LINK_ID, SAMPLER_ID, 0, LATENT_OUT),
  )
  const outputs = [
    ['text_out', 'STRING', PASS_LINK_ID],
    ['seed_out', 'INT', BOUNDARY_LINK_ID],
    ['latent_out', 'LATENT', LATENT_LINK_ID],
  ] as const
  ;(def as unknown as { outputs: unknown[] }).outputs = outputs.map(
    ([name, type, link], index) => ({
      id: OUTPUT_IDS[index],
      name,
      type,
      linkIds: [link],
      pos: [1141, 300 + index * 40],
    }),
  )
  def.state.lastNodeId = PRIMITIVE_ID
  def.state.lastLinkId = LATENT_LINK_ID
  const host = workflow.nodes.find(
    (n) => n.id === AGENT_SUBGRAPH_HOST_ID,
  ) as unknown as { outputs: unknown[] }
  host.outputs = outputs.map(([name, type]) => ({ name, type, links: null }))
  ;(workflow as unknown as { last_node_id: number }).last_node_id = PRIMITIVE_ID
  return workflow
}

/** The seed definition with links `gone` removed and `added` appended. */
function definitionWith(gone: number[], added: Link[] = []): ExportedSubgraph {
  const def = structuredClone(definitionOf(boundarySeed()))
  dropLinks(def, new Set(gone))
  for (const link of added) addOutputLink(def, link)
  return def as unknown as ExportedSubgraph
}

function dropLinks(def: Definition, removed: ReadonlySet<number>): void {
  const kept = (id: number) => !removed.has(id)
  def.links = def.links.filter((l) => kept(l.id))
  for (const node of def.nodes) dropNodeLinks(node, kept)
  for (const slot of [...def.inputs, ...def.outputs])
    slot.linkIds = slot.linkIds.filter(kept)
}

function dropNodeLinks(
  node: Definition['nodes'][number],
  kept: (id: number) => boolean,
): void {
  for (const input of node.inputs ?? [])
    if (input.link != null && !kept(input.link)) input.link = null
  for (const output of node.outputs ?? [])
    output.links = (output.links ?? []).filter(kept)
}

function addOutputLink(def: Definition, link: Link): void {
  def.links.push(link)
  def.outputs[link.target_slot].linkIds.push(link.id)
  const origin = def.nodes.find((n) => n.id === link.origin_id)
  origin?.outputs?.[link.origin_slot].links?.push(link.id)
  def.state.lastLinkId = Math.max(def.state.lastLinkId, link.id)
}

/**
 * The seed definition with `seed_out` renamed, its link dropped, and the
 * primitive's existing sampler-seed link key moved onto the same join: the
 * collector reports only the dropped key.
 */
function renamedSeedOutWithMovedKey(): ExportedSubgraph {
  const def = structuredClone(definitionOf(boundarySeed()))
  dropLinks(def, new Set([BOUNDARY_LINK_ID, SEED_LINK_ID]))
  def.outputs[SEED_OUT].name = 'seed_renamed'
  addOutputLink(def, toOutput(SEED_LINK_ID, PRIMITIVE_ID, 0, SEED_OUT))
  return def as unknown as ExportedSubgraph
}

/**
 * The seed definition with its outputs reshaped: `order` lists the original
 * output indexes the replacement keeps, in their new order, and `names`
 * renames them. Links into a removed output are dropped; the rest follow
 * their output to its new index. Output ids are kept.
 */
function reshapedOutputs(
  order: number[],
  names: Record<number, string>,
): ExportedSubgraph {
  const def = structuredClone(definitionOf(boundarySeed()))
  const removed = def.links.filter(
    (l) => l.target_id === -20 && !order.includes(l.target_slot),
  )
  dropLinks(def, new Set(removed.map((l) => l.id)))
  for (const link of def.links)
    if (link.target_id === -20)
      link.target_slot = order.indexOf(link.target_slot)
  def.outputs = order.map((index) => ({
    ...def.outputs[index],
    name: names[index] ?? def.outputs[index].name,
  }))
  return def as unknown as ExportedSubgraph
}

function samplerSeedLinked(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const graph = [...window.app!.rootGraph.subgraphs.values()][0]
    const sampler = graph.nodes.find((n) => n.type === 'KSampler')!
    const seed = sampler.inputs.find((i) => i.name === 'seed')
    return seed?.link != null && graph.links.has(seed.link)
  })
}

interface BoundaryState {
  /** Link ids the boundary `text` input lists. */
  text: number[]
  /** Link ids per boundary output, by name. */
  outputs: Record<string, number[]>
  /** Boundary slot ids naming a link the subgraph does not hold. */
  dangling: number[]
  /** Origin type of each boundary output's link; `input` for a pass-through. */
  origins: Record<string, string | null>
  promptLinked: boolean
  primitive: { label: string | undefined; type: unknown; links: number }
}

function boundaryState(page: Page): Promise<BoundaryState> {
  return page.evaluate((primitiveId) => {
    const graph = [...window.app!.rootGraph.subgraphs.values()][0]
    const listed = [...graph.inputs, ...graph.outputs].flatMap((s) => [
      ...s.linkIds,
    ])
    const primitive = graph.nodes.find(
      (n) => String(n.id) === String(primitiveId),
    )!
    const prompt = graph.nodes.find((n) => n.type === 'CLIPTextEncode')!
    const text = prompt.inputs.find((i) => i.name === 'text')
    const originOf = (id: (typeof listed)[number] | undefined) => {
      const link = id === undefined ? undefined : graph.links.get(id)
      if (!link) return null
      if (String(link.origin_id) === '-10') return 'input'
      return graph.getNodeById(link.origin_id)?.type ?? 'missing'
    }
    return {
      text: [...graph.inputs.find((i) => i.name === 'text')!.linkIds],
      outputs: Object.fromEntries(
        graph.outputs.map((o) => [o.name, [...o.linkIds]]),
      ),
      dangling: listed.filter((id) => !graph.links.has(id)),
      origins: Object.fromEntries(
        graph.outputs.map((o) => [o.name, originOf(o.linkIds[0])]),
      ),
      promptLinked: text?.link != null && graph.links.has(text.link),
      primitive: {
        label: primitive.outputs[0]?.name,
        type: primitive.outputs[0]?.type,
        links: [...graph.links.values()].filter(
          (l) => l.origin_id === primitive.id,
        ).length,
      },
    }
  }, PRIMITIVE_ID)
}

const CONNECTED: BoundaryState = {
  text: [TEXT_LINK_ID, PASS_LINK_ID],
  outputs: {
    text_out: [PASS_LINK_ID],
    seed_out: [BOUNDARY_LINK_ID],
    latent_out: [LATENT_LINK_ID],
  },
  dangling: [],
  origins: {
    text_out: 'input',
    seed_out: 'PrimitiveNode',
    latent_out: 'KSampler',
  },
  promptLinked: true,
  primitive: { label: 'INT', type: 'INT', links: 2 },
}

/** `state` with boundary output `name` unfed. */
function unfed(state: BoundaryState, name: string): BoundaryState {
  return {
    ...state,
    outputs: { ...state.outputs, [name]: [] },
    origins: { ...state.origins, [name]: null },
  }
}

async function expectState(page: Page, state: BoundaryState) {
  await expect
    .poll(() => boundaryState(page), { timeout: 15_000 })
    .toEqual(state)
  const primitive = new VueNodeHelpers(page).getNodeLocator(
    String(PRIMITIVE_ID),
  )
  await expect(primitive).toContainText(state.primitive.label!)
}

/**
 * Breaks boundary output `slot` as a modifier click on its IO-node slot does
 * (SubgraphIONodeBase.onPointerDown, isBreakLinkClick).
 */
async function breakOutputLink(page: Page, slot: number): Promise<void> {
  const depth = await undoDepth(page)
  await page.evaluate((index) => {
    const graph = [...window.app!.rootGraph.subgraphs.values()][0]
    graph.beforeChange()
    graph.outputs[index].disconnect()
    graph.afterChange()
    // What the canvas records once the pointer is released.
    ;(
      window.app!.extensionManager as WorkspaceStore
    ).workflow.activeWorkflow?.changeTracker.captureCanvasState()
  }, slot)
  await expect.poll(() => undoDepth(page)).toBeGreaterThan(depth)
}

function undoDepth(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (window.app!.extensionManager as WorkspaceStore).workflow.activeWorkflow
        ?.changeTracker.undoQueue.length ?? 0,
  )
}

async function undo(page: Page) {
  await page.locator('#graph-canvas').click({ position: { x: 60, y: 600 } })
  await page.keyboard.press('ControlOrMeta+z')
}

async function openTab(
  newContext: () => Promise<BrowserContext>,
  agentFlagEnabled: boolean,
  host: HostDoc,
  saved: Seed,
) {
  const context = await newContext()
  const page = await context.newPage()
  const socket: AgentFollowerHostSocket = new AgentFollowerHostSocket(
    page,
    AGENT_SUBGRAPH_WORKFLOW_ID,
    host,
    'hold',
    (frame) => socket.send(frame),
  )
  await socket.install()
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '26043000-0000-4000-8000-000000001650',
        thread_id: '26043000-0000-4000-8000-000000011650',
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
    },
  })
  await loadSeedIntoActiveTab(page, saved)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('Edit inside the subgraph')
  await socket.waitForSubscribe()
  const nodes = new VueNodeHelpers(page)
  await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()
  await nodes.enterSubgraph(HOST_ID)
  return { page, socket, nodes, close: () => context.close() }
}

async function saveAndCapture(page: Page, name: string): Promise<Seed> {
  const request = page.waitForRequest(
    (r) =>
      r.method() === 'POST' &&
      decodeURIComponent(r.url()).includes('/userdata/workflows/'),
  )
  await new Topbar(page).saveWorkflow(name)
  return (await request).postDataJSON() as Seed
}

test.describe(
  'Agent subgraph boundary links: disconnect, reconnect and undo',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26043#pullrequestreview-6555438170
    test('peer cables on recreated same-name slots stay disconnected after reopening', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180_000)
      const saved = boundarySeed()
      const gone = new Set([TEXT_LINK_ID, LATENT_LINK_ID, PASS_LINK_ID])
      dropLinks(definitionOf(saved), gone)
      const disconnected = {
        ...unfed(unfed(CONNECTED, 'latent_out'), 'text_out'),
        text: [],
        promptLinked: false,
      }
      const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, saved, catalog)
      const replacement = definitionWith([PASS_LINK_ID])
      replacement.inputs!.find((input) => input.name === 'text')!.id =
        crypto.randomUUID()
      replacement.outputs![LATENT_OUT].id = crypto.randomUUID()
      const tab = await openTab(createContext, agentFlagEnabled, host, saved)
      let persisted: Seed
      try {
        await expectState(tab.page, disconnected)
        tab.socket.send(host.seedDefinition(replacement))
        await expect
          .poll(async () => {
            const state = await boundaryState(tab.page)
            return [state.promptLinked, state.origins.latent_out]
          })
          .toEqual([true, 'KSampler'])
        const removed = structuredClone(replacement)
        dropLinks(removed as unknown as Definition, gone)
        tab.socket.send(host.seedDefinition(removed))
        await expect.soft
          .poll(() => boundaryState(tab.page))
          .toEqual(disconnected)
        persisted = await saveAndCapture(tab.page, 'boundary-recreated')
      } finally {
        await tab.close()
      }
      const reopened = await openTab(
        createContext,
        agentFlagEnabled,
        host,
        persisted,
      )
      try {
        await expectState(reopened.page, disconnected)
      } finally {
        await reopened.close()
      }
    })

    test('a connected input rename and wildcard output edit survive peer disconnect and reload', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180_000)
      const saved = boundarySeed()
      const gone = new Set([TEXT_LINK_ID, BOUNDARY_LINK_ID, PASS_LINK_ID])
      dropLinks(definitionOf(saved), new Set([PASS_LINK_ID]))
      const disconnected = {
        ...unfed(unfed(unfed(CONNECTED, 'seed_out'), 'text_out'), 'latent_out'),
        primitive: { ...CONNECTED.primitive, links: 1 },
        text: [],
        promptLinked: false,
      }
      const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, saved, catalog)
      const replacement = definitionWith([PASS_LINK_ID])
      replacement.inputs!.find((input) => input.name === 'text')!.id =
        crypto.randomUUID()
      replacement.outputs![SEED_OUT].id = crypto.randomUUID()
      const tab = await openTab(createContext, agentFlagEnabled, host, saved)
      let persisted: Seed
      try {
        await expectState(tab.page, {
          ...unfed(CONNECTED, 'text_out'),
          text: [TEXT_LINK_ID],
        })
        tab.socket.send(host.seedDefinition(replacement))
        const edited = structuredClone(replacement)
        edited.inputs!.find((input) => input.name === 'text')!.name = 'renamed'
        edited.outputs![SEED_OUT].type = '*'
        // Only the second frame removes this independent cable.
        dropLinks(edited as unknown as Definition, new Set([LATENT_LINK_ID]))
        tab.socket.send(host.seedDefinition(edited))
        await expect
          .poll(async () => {
            const state = await boundaryState(tab.page)
            return [
              state.promptLinked,
              state.origins.seed_out,
              state.origins.latent_out,
            ]
          })
          .toEqual([true, 'PrimitiveNode', null])
        const removed = structuredClone(edited)
        dropLinks(removed as unknown as Definition, gone)
        tab.socket.send(host.seedDefinition(removed))
        await expect.soft
          .poll(() => boundaryState(tab.page))
          .toEqual(disconnected)
        persisted = await saveAndCapture(tab.page, 'boundary-edited')
      } finally {
        await tab.close()
      }
      const reopened = await openTab(
        createContext,
        agentFlagEnabled,
        host,
        persisted,
      )
      try {
        await expectState(reopened.page, disconnected)
      } finally {
        await reopened.close()
      }
    })

    test('a pass-through from a boundary input to a boundary output', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const saved = boundarySeed()
      const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, saved, catalog)
      const tab = await openTab(createContext, agentFlagEnabled, host, saved)
      const deleted = {
        ...unfed(CONNECTED, 'text_out'),
        text: [TEXT_LINK_ID],
      }
      let persisted: Seed
      try {
        await expectState(tab.page, CONNECTED)

        // Only the output side is asserted after the human break:
        // SubgraphOutput.disconnect() leaves the id in the boundary input's
        // list, a LiteGraph gap shared with main that undo then repairs.
        await test.step('the human breaks it and undoes', async () => {
          await breakOutputLink(tab.page, TEXT_OUT)
          await expect
            .poll(async () => {
              const { outputs, origins } = await boundaryState(tab.page)
              return [outputs.text_out, origins.text_out]
            })
            .toEqual([[], null])
          await undo(tab.page)
          await expectState(tab.page, CONNECTED)
        })

        await test.step('a peer deletes it', async () => {
          tab.socket.send(host.seedDefinition(definitionWith([PASS_LINK_ID])))
          await expectState(tab.page, deleted)
        })

        persisted = await saveAndCapture(tab.page, 'boundary-pass-through')

        await test.step('the host keeps its promoted text widget', async () => {
          await tab.page.getByTestId(TestIds.breadcrumb.back).click()
          const hostNode = tab.nodes.getNodeLocator(HOST_ID)
          await expect(hostNode).toBeVisible()
          await expect(
            hostNode.getByRole('textbox', { name: 'text', exact: true }),
          ).toHaveValue(AGENT_SUBGRAPH_INITIAL_TEXT)
          await expect(hostNode).toContainText('text_out')
        })
      } finally {
        await tab.close()
      }

      const def = definitionOf(persisted)
      expect(def.inputs.find((i) => i.name === 'text')!.linkIds).toEqual([
        TEXT_LINK_ID,
      ])
      expect(def.outputs.map((o) => o.linkIds)).toEqual([
        [],
        [BOUNDARY_LINK_ID],
        [LATENT_LINK_ID],
      ])
      expect(def.links.map((l) => l.id)).not.toContain(PASS_LINK_ID)
    })

    test('an interior origin into a boundary output', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const saved = boundarySeed()
      const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, saved, catalog)
      const tab = await openTab(createContext, agentFlagEnabled, host, saved)
      const relinked: BoundaryState = {
        ...CONNECTED,
        outputs: { ...CONNECTED.outputs, latent_out: [LATENT_RELINK_ID] },
      }
      const seedOnly: BoundaryState = {
        ...unfed(relinked, 'seed_out'),
        primitive: { ...CONNECTED.primitive, links: 1 },
      }
      try {
        await expectState(tab.page, CONNECTED)

        await test.step('a peer deletes the sampler output link', async () => {
          tab.socket.send(host.seedDefinition(definitionWith([LATENT_LINK_ID])))
          await expectState(tab.page, unfed(CONNECTED, 'latent_out'))
        })

        await test.step('a peer adds it back under a new id', async () => {
          tab.socket.send(
            host.seedDefinition(
              definitionWith(
                [LATENT_LINK_ID],
                [toOutput(LATENT_RELINK_ID, SAMPLER_ID, 0, LATENT_OUT)],
              ),
            ),
          )
          await expect
            .poll(async () => (await boundaryState(tab.page)).origins)
            .toEqual(CONNECTED.origins)
          // The live wire takes a locally minted id; read it back.
          const live = (await boundaryState(tab.page)).outputs.latent_out
          relinked.outputs.latent_out = live
          seedOnly.outputs.latent_out = live
          await expectState(tab.page, relinked)
        })

        await test.step('the human breaks it and undoes', async () => {
          await breakOutputLink(tab.page, LATENT_OUT)
          await expectState(tab.page, unfed(relinked, 'latent_out'))
          await undo(tab.page)
          await expectState(tab.page, relinked)
        })

        // With no link left the primitive has nothing to drive, so it
        // reverts, which it does only when told its last link is gone.
        await test.step('a peer deletes both primitive links', async () => {
          tab.socket.send(
            host.seedDefinition(
              definitionWith(
                [LATENT_LINK_ID, BOUNDARY_LINK_ID, SEED_LINK_ID],
                [toOutput(LATENT_RELINK_ID, SAMPLER_ID, 0, LATENT_OUT)],
              ),
            ),
          )
          await expectState(tab.page, {
            ...seedOnly,
            primitive: {
              label: 'connect to widget input',
              type: '*',
              links: 0,
            },
          })
        })
      } finally {
        await tab.close()
      }
    })

    test('a renamed boundary output whose link key moves to an existing key', async ({
      createContext,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240_000)
      const saved = boundarySeed()
      const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, saved, catalog)
      // The live cable keeps its id; the moved key's old sampler cable goes.
      const moved: BoundaryState = {
        ...CONNECTED,
        primitive: { ...CONNECTED.primitive, links: 1 },
      }
      const disconnected: BoundaryState = {
        ...unfed(moved, 'seed_out'),
        primitive: { label: 'connect to widget input', type: '*', links: 0 },
      }
      let persisted: Seed
      const tab = await openTab(createContext, agentFlagEnabled, host, saved)
      try {
        await expectState(tab.page, CONNECTED)

        await test.step('a peer renames seed_out and moves a key onto it', async () => {
          tab.socket.send(host.seedDefinition(renamedSeedOutWithMovedKey()))
          await expectState(tab.page, moved)
          await expect.poll(() => samplerSeedLinked(tab.page)).toBe(false)
        })

        await test.step('the human breaks it and undoes', async () => {
          await breakOutputLink(tab.page, SEED_OUT)
          await expect
            .poll(async () => (await boundaryState(tab.page)).origins.seed_out)
            .toBeNull()
          await undo(tab.page)
          await expectState(tab.page, moved)
        })

        persisted = await saveAndCapture(tab.page, 'boundary-renamed-survivor')

        await test.step('the host keeps its promoted text widget', async () => {
          await tab.page.getByTestId(TestIds.breadcrumb.back).click()
          const hostNode = tab.nodes.getNodeLocator(HOST_ID)
          await expect(hostNode).toBeVisible()
          await expect(
            hostNode.getByRole('textbox', { name: 'text', exact: true }),
          ).toHaveValue(AGENT_SUBGRAPH_INITIAL_TEXT)
        })
      } finally {
        await tab.close()
      }

      const def = definitionOf(persisted)
      expect(def.outputs.map((o) => o.linkIds)).toEqual([
        [PASS_LINK_ID],
        [BOUNDARY_LINK_ID],
        [LATENT_LINK_ID],
      ])
      expect(def.links.find((l) => l.id === BOUNDARY_LINK_ID)).toMatchObject({
        origin_id: PRIMITIVE_ID,
        target_id: -20,
        target_slot: SEED_OUT,
      })
      expect(def.links.map((l) => l.id)).not.toContain(SEED_LINK_ID)

      const reopened = await openTab(
        createContext,
        agentFlagEnabled,
        host,
        persisted,
      )
      try {
        await test.step('the reopened save keeps the cable', async () => {
          await expectState(reopened.page, moved)
          await expect.poll(() => samplerSeedLinked(reopened.page)).toBe(false)
        })

        await test.step('a later peer disconnect removes it', async () => {
          reopened.socket.send(
            host.seedDefinition(
              (() => {
                const next = structuredClone(
                  renamedSeedOutWithMovedKey(),
                ) as unknown as Definition
                dropLinks(next, new Set([SEED_LINK_ID]))
                return next as unknown as ExportedSubgraph
              })(),
            ),
          )
          await expectState(reopened.page, disconnected)
        })
      } finally {
        await reopened.close()
      }
    })

    for (const { title, order, names, expected } of [
      {
        title: 'two boundary outputs renamed and swapped keep both cables',
        order: [TEXT_OUT, LATENT_OUT, SEED_OUT],
        names: { [SEED_OUT]: 'seed_renamed', [LATENT_OUT]: 'latent_renamed' },
        expected: CONNECTED,
      },
      {
        title:
          'a removed boundary output before a renamed one keeps the renamed cable',
        order: [SEED_OUT, LATENT_OUT],
        names: { [SEED_OUT]: 'fresh' },
        expected: { ...unfed(CONNECTED, 'text_out'), text: [TEXT_LINK_ID] },
      },
    ]) {
      test(title, async ({ createContext, agentFlagEnabled }) => {
        test.setTimeout(240_000)
        const saved = boundarySeed()
        const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, saved, catalog)
        const replacement = reshapedOutputs(order, names)
        let persisted: Seed
        const tab = await openTab(createContext, agentFlagEnabled, host, saved)
        try {
          await expectState(tab.page, CONNECTED)

          await test.step('a peer reshapes the boundary outputs', async () => {
            tab.socket.send(host.seedDefinition(replacement))
            await expectState(tab.page, expected)
          })

          persisted = await saveAndCapture(tab.page, 'boundary-reshaped')
        } finally {
          await tab.close()
        }

        // The save carries the canvas's own outputs, each with its cable.
        const def = definitionOf(persisted)
        const originType = (id: number | undefined) => {
          const link = def.links.find((l) => l.id === id)
          if (!link) return null
          if (link.origin_id === -10) return 'input'
          const origin = def.nodes.find((n) => n.id === link.origin_id) as {
            type?: string
          }
          return origin.type ?? 'missing'
        }
        expect(
          Object.fromEntries(
            def.outputs.map((o) => [o.name, originType(o.linkIds[0])]),
          ),
        ).toEqual(expected.origins)

        const reopened = await openTab(
          createContext,
          agentFlagEnabled,
          host,
          persisted,
        )
        try {
          await test.step('the reopened save keeps the same cables', async () => {
            await expectState(reopened.page, expected)
          })
        } finally {
          await reopened.close()
        }
      })
    }
  },
)
