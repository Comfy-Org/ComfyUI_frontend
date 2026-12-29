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
import type { WireOpEnvelope } from '@e2e/fixtures/agentWireFrame'
import { waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { WorkflowsSidebarTab } from '@e2e/fixtures/components/SidebarTab'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_TWIN_TEXT,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
  agentSubgraphTwinPromptsWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { mockAgentSavedWorkflowSidebarFile } from '@e2e/fixtures/helpers/agentSavedWorkflowSidebarFile'
import { toastSelector } from '@e2e/fixtures/helpers/ToastHelper'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Browser, Page, Route } from '@playwright/test'
import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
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
/** `RESULT_TIMEOUT_MS` in the follower's op sender. */
const RESULT_TIMEOUT_MS = 10_000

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

/** Each CLIPTextEncode in the open workflow's subgraph definition, text to id. */
function promptIdsByText(page: Page): Promise<Record<string, string>> {
  return page.evaluate(() => {
    const subgraph = [...window.app!.graph.subgraphs.values()].at(0)
    return Object.fromEntries(
      (subgraph?.nodes ?? [])
        .filter((n) => n.type === 'CLIPTextEncode')
        .map((n) => [
          String(n.widgets?.find((w) => w.name === 'text')?.value),
          String(n.id),
        ]),
    )
  })
}

type DraftNode = {
  id: unknown
  type?: string
  title?: string
  widgets_values?: unknown
}

/** Per workflow draft in IndexedDB, the first subgraph definition's nodes. */
async function draftSubgraphNodes(page: Page): Promise<DraftNode[][]> {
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
  return payloads.map((data) => {
    const workflow = JSON.parse(data) as {
      definitions?: { subgraphs?: { nodes: DraftNode[] }[] }
    }
    return workflow.definitions?.subgraphs?.[0]?.nodes ?? []
  })
}

/** Per workflow draft in IndexedDB, CLIPTextEncode text to node id. */
async function draftPromptIds(page: Page): Promise<Record<string, string>[]> {
  return (await draftSubgraphNodes(page)).map((nodes) =>
    Object.fromEntries(
      nodes
        .filter((node) => node.type === 'CLIPTextEncode')
        .map((node) => [
          String((node.widgets_values as unknown[] | undefined)?.[0]),
          String(node.id),
        ]),
    ),
  )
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

/** The CLIPTextEncode texts in the open workflow's subgraph definition, sorted. */
function livePromptTexts(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const subgraph = [...window.app!.graph.subgraphs.values()].at(0)
    return (subgraph?.nodes ?? [])
      .filter((n) => n.type === 'CLIPTextEncode')
      .map((n) => String(n.widgets?.find((w) => w.name === 'text')?.value))
      .sort((a, b) => a.localeCompare(b))
  })
}

function openWorkflowCount(page: Page): Promise<number> {
  return page.evaluate(
    () => document.querySelectorAll('[data-testid="workflow-tab"]').length,
  )
}

function runCommand(page: Page, commandId: string): Promise<void> {
  return page.evaluate(
    (id) => window.app!.extensionManager.command.execute(id),
    commandId,
  )
}

function activeWorkflowPath(page: Page): Promise<string | undefined> {
  return page.evaluate(
    () =>
      (window.app!.extensionManager as WorkspaceStore).workflow.activeWorkflow
        ?.path,
  )
}

/**
 * Waits until the page shows the host's refusal while the copy is still the
 * open workflow, then checks the copy holds exactly `texts`. The notice is
 * raised in the same settlement that rebuilds the refused prompt, so a
 * rebuild that lands on the active copy is on its canvas by the time the
 * notice is visible, before any switch back.
 */
async function expectCopyUnchangedAfterRefusal(
  page: Page,
  texts: readonly string[],
  copyPath: string | undefined,
): Promise<void> {
  await expect(
    page
      .locator(toastSelector('error'))
      .filter({ hasText: enMessages.agent.editRejected.generic }),
  ).toBeVisible({ timeout: 15_000 })
  expect(await activeWorkflowPath(page)).toBe(copyPath)
  expect(await livePromptTexts(page)).toEqual(
    [...texts].sort((a, b) => a.localeCompare(b)),
  )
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
  browser: Browser,
  agentFlagEnabled: boolean,
  host: HostDoc,
  saved: typeof seed = seed,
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
          message_id: `25905557-0000-4000-8000-00000000000${index}`,
          thread_id: `25905557-0000-4000-8000-00000000001${index}`,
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
 * The seed with the second prompt feeding the sampler's positive input over
 * interior link 30, and a root link that also holds id 30, so LiteGraph
 * renumbers the interior link on load.
 */
interface MutableNode {
  id: number
  inputs: { name: string; link: number | null }[]
  outputs: { links: number[] | null }[]
}

interface MutableDefinition {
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

function seedWithCollidingLinkId(): typeof seed {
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
  input(byId(inner.nodes, 11), 'positive').link = PEER_LINK_ID
  byId(inner.nodes, 12).outputs[0].links = [PEER_LINK_ID]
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

/**
 * The host's current definition with interior `id` given `text`, as a
 * whole-definition replacement from another tab delivers it.
 */
function withRetitledInterior(
  host: HostDoc,
  id: number,
  text: string,
): ExportedSubgraph {
  const current = host.projection().definitions?.subgraphs?.[0]
  if (!current) throw new Error('Missing definition')
  const replaced = structuredClone(current) as unknown as {
    nodes: { id: number; widgets_values?: unknown }[]
  }
  const node = replaced.nodes.find((n) => n.id === id)
  if (!node) throw new Error(`Missing interior ${id}`)
  node.widgets_values = [text]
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

/** Undo and redo depth of the active workflow, with each entry serialized. */
function historyOf(page: Page): Promise<{ undo: string[]; redo: string[] }> {
  return page.evaluate(() => {
    const workspace = window.app!.extensionManager as unknown as {
      workflow: {
        activeWorkflow?: {
          changeTracker?: { undoQueue: unknown[]; redoQueue: unknown[] }
        }
      }
    }
    const tracker = workspace.workflow.activeWorkflow?.changeTracker
    return {
      undo: (tracker?.undoQueue ?? []).map((s) => JSON.stringify(s)),
      redo: (tracker?.redoQueue ?? []).map((s) => JSON.stringify(s)),
    }
  })
}

/** Whether two consecutive undo entries hold the same graph state. */
function hasAdjacentDuplicate(states: string[]): boolean {
  return states.some((state, index) => index > 0 && state === states[index - 1])
}

interface LinkRow {
  id: number
  origin: string
  target: string
  slot: number
}

/**
 * Every link in the first subgraph definition of the open workflow, with
 * the sampler's live id written as `sampler` since loading may renumber it.
 */
function liveSubgraphLinks(page: Page): Promise<LinkRow[]> {
  return page.evaluate(() => {
    const subgraph = [...window.app!.graph.subgraphs.values()].at(0)
    const sampler = String(
      subgraph?.nodes.find((n) => n.type === 'KSampler')?.id,
    )
    return [...(subgraph?.links.values() ?? [])]
      .map((link) => ({
        id: Number(link.id),
        origin: String(link.origin_id),
        target:
          String(link.target_id) === sampler
            ? 'sampler'
            : String(link.target_id),
        slot: link.target_slot,
      }))
      .sort((a, b) => a.id - b.id)
  })
}

/** Every link in a saved workflow's first subgraph definition, as above. */
function savedSubgraphLinks(saved: unknown): LinkRow[] {
  const definition = (
    saved as {
      definitions?: {
        subgraphs?: {
          nodes?: { id: unknown; type?: string }[]
          links?: {
            id: number
            origin_id: unknown
            target_id: unknown
            target_slot: number
          }[]
        }[]
      }
    }
  ).definitions?.subgraphs?.[0]
  const sampler = String(
    definition?.nodes?.find((n) => n.type === 'KSampler')?.id,
  )
  return (definition?.links ?? [])
    .map((link) => ({
      id: link.id,
      origin: String(link.origin_id),
      target:
        String(link.target_id) === sampler ? 'sampler' : String(link.target_id),
      slot: link.target_slot,
    }))
    .sort((a, b) => a.id - b.id)
}

/**
 * Serves one saved workflow file to `page`: listed under the workflows
 * directory and in the cloud workflow list, and its exact saved bytes on GET.
 */
async function serveSavedWorkflow(
  page: Page,
  path: string,
  body: string,
  onGet: () => void,
): Promise<void> {
  const name = path.slice('workflows/'.length, -'.json'.length)
  await page.route('**/api/userdata?*', (route) => {
    const url = new URL(route.request().url())
    if (
      route.request().method() !== 'GET' ||
      url.searchParams.get('dir') !== 'workflows'
    )
      return route.fallback()
    return route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify([
        { path: `${name}.json`, modified: Date.now(), size: body.length },
      ]),
    })
  })
  await page.route('**/api/userdata/*', (route) => {
    const requested = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/userdata/')[1],
    )
    if (route.request().method() !== 'GET' || requested !== path)
      return route.fallback()
    onGet()
    return route.fulfill({ contentType: 'application/json', body })
  })
  await mockAgentSavedWorkflowSidebarFile(page, AGENT_SUBGRAPH_WORKFLOW_ID, {
    savedName: () => name,
    savedContent: () => body,
  })
  const list = (route: Route) =>
    route.fulfill({
      contentType: 'application/json',
      body: JSON.stringify({
        data: [
          {
            id: AGENT_SUBGRAPH_WORKFLOW_ID,
            name,
            created_at: '2026-09-01T00:00:00Z',
            updated_at: '2026-09-01T00:00:00Z',
            created_by: 'test-user-e2e',
            latest_version: 1,
          },
        ],
        pagination: { has_more: false, limit: 100, offset: 0, total: 1 },
      }),
    })
  await page.route('**/api/workflows?*', list)
  await page.route('**/api/workflows', list)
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

const OUTPUT_LINK_ID = 40
const OUTPUT_PROMPT_ID = 20
const OUTPUT_PROMPT_TEXT = 'output prompt'

/**
 * The seed with subgraph outputs `names` and a third prompt, whose id no root
 * node shares. Interior `feeder` (that prompt by default) feeds the output at
 * `fed` over interior link 40.
 */
function seedWithPromptOutputs(
  names: string[],
  fed: number,
  feeder = OUTPUT_PROMPT_ID,
): typeof seed {
  const saved = structuredClone(seed)
  const workflow = saved as unknown as MutableWorkflow
  const inner = workflow.definitions.subgraphs[0] as MutableDefinition & {
    outputs: unknown[]
  }
  const twin = inner.nodes.find((n) => n.id === 12)
  const instance = workflow.nodes.find((n) => n.id === AGENT_SUBGRAPH_HOST_ID)
  if (!twin || !instance) throw new Error('Seed is missing nodes')
  const prompt = {
    ...structuredClone(twin),
    id: OUTPUT_PROMPT_ID,
    pos: [record(12).pos[0], record(12).pos[1] + 520],
    widgets_values: [OUTPUT_PROMPT_TEXT],
  } as MutableNode
  inner.nodes.push(prompt)
  inner.outputs = names.map((name, index) => ({
    id: `26079000-0000-4000-8000-00000000000${index}`,
    name,
    type: 'CONDITIONING',
    linkIds: index === fed ? [OUTPUT_LINK_ID] : [],
  }))
  inner.links.push({
    id: OUTPUT_LINK_ID,
    origin_id: feeder,
    origin_slot: 0,
    target_id: -20,
    target_slot: fed,
    type: 'CONDITIONING',
  } as { id: number })
  const origin = inner.nodes.find((n) => n.id === feeder)
  if (!origin) throw new Error(`Seed has no interior ${feeder}`)
  origin.outputs[0].links = [OUTPUT_LINK_ID]
  inner.state.lastLinkId = OUTPUT_LINK_ID
  ;(inner.state as { lastNodeId?: number }).lastNodeId = OUTPUT_PROMPT_ID
  instance.outputs = names.map((name) => ({
    name,
    type: 'CONDITIONING',
    links: [],
  }))
  return saved
}

/** Each output of the open subgraph, with the text of the prompt feeding it. */
function outputFeeds(page: Page): Promise<{ name: string; from: string[] }[]> {
  return page.evaluate(() => {
    const graph = window.app!.canvas.graph!
    const subgraph = graph.rootGraph.subgraphs.get(graph.id)!
    return subgraph.outputs.map((output) => ({
      name: output.name,
      from: output.linkIds.map((id) => {
        const origin = subgraph.getNodeById(subgraph.links.get(id)?.origin_id)
        return String(origin?.widgets?.find((w) => w.name === 'text')?.value)
      }),
    }))
  })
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

    /**
     * Deletes interior `id` on `local`, waits for the draft to drop it, then
     * reloads that tab while the host never received the deletion.
     * @returns the op id of the held deletion.
     */
    async function deleteThenReloadOffline(
      local: Tab,
      socket: AgentFollowerHostSocket,
      id: number,
      remaining: string[] = [
        AGENT_SUBGRAPH_INITIAL_TEXT,
        AGENT_SUBGRAPH_TWIN_TEXT,
      ],
    ): Promise<string> {
      await local.nodes.deleteNode(String(id))
      await expect
        .poll(() => draftPromptTexts(local.page), { timeout: 15_000 })
        .toContainEqual(remaining)
      expect(
        socket.heldClientOps().map((op) => op.op),
        'the deletion was sent',
      ).toContain('delete_node')
      const [held] = socket.heldClientOps()
      await socket.beginAgentOutage()
      socket.dropHeldClientOps()
      await local.page.reload({ waitUntil: 'domcontentloaded' })
      await waitForCloudApp(local.page)
      await expect
        .poll(() => openGraphIsSubgraph(local.page), { timeout: 30_000 })
        .toBe(true)
      return held.op_id
    }

    /** Ends the outage and starts a new chat so the follower subscribes. */
    async function reattach(
      local: Tab,
      socket: AgentFollowerHostSocket,
    ): Promise<void> {
      const connectionsBefore = socket.connectionCount()
      socket.endAgentOutage()
      await expect
        .poll(() => socket.connectionCount(), { timeout: 60_000 })
        .toBeGreaterThan(connectionsBefore)
      await new AgentPanel(local.page).open()
      const composer = local.page.getByRole('textbox', {
        name: 'Describe what you want to create',
      })
      const send = local.page.getByRole('button', { name: 'Send' })
      // The pre-reload thread stays in restoration under this harness, so a
      // new chat follows the visible workflow instead.
      await local.page.getByRole('button', { name: 'New chat' }).click()
      await expect(async () => {
        await composer.fill('Edit inside the subgraph again')
        await expect(send).toBeEnabled({ timeout: 2_000 })
      }).toPass({ timeout: 30_000 })
      // Counted from here, so a subscribe the reconnect made on its own does
      // not stand in for the one this send makes.
      const subscribesBefore = socket.subscribeCount()
      await send.click()
      await expect
        .poll(() => socket.subscribeCount(), { timeout: 30_000 })
        .toBeGreaterThan(subscribesBefore)
    }

    /** How many `doc_ops` frames after the first `since` carried op `opId`. */
    function sendsOf(
      socket: AgentFollowerHostSocket,
      opId: string,
      since: number,
    ): number {
      return socket
        .clientDocFrames()
        .slice(since)
        .filter(
          (frame) => frame.type === 'doc_ops' && frame.opIds.includes(opId),
        ).length
    }

    test('reopening a renumbered canvas adds both unseen peer prompts once', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120000)
      const host = agentSubgraphHostDocFor(seed)
      const original = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
      ]
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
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
      const reopened = await openTwoTabs(browser, agentFlagEnabled, host, saved)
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
    // The held deletion after a reload of the same tab, which restores the
    // IndexedDB draft. Offline the draft alone decides the canvas; online the
    // reattached follower catches up from the host that never got the op.
    test('a same-context draft reload keeps a held deletion offline and after reattaching', async ({
      browser,
      agentFlagEnabled,
    }, testInfo) => {
      test.setTimeout(240000)
      const host = agentSubgraphHostDocFor(seed)
      addOlderAndRestoreSeed(host)
      const original = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
      ]
      const before = [...original, at(REPLACEMENT_POS, 'older peer')]
      const texts = [AGENT_SUBGRAPH_INITIAL_TEXT, AGENT_SUBGRAPH_TWIN_TEXT]
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      const observed: Record<string, unknown> = {}
      const note = async (name: string, value: unknown) => {
        observed[name] = value
        await testInfo.attach(`${name}.json`, {
          body: JSON.stringify(value, null, 2),
          contentType: 'application/json',
        })
      }
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        await local.nodes.deleteNode(String(olderId))
        await expectEveryTab([local], original)
        await expectEveryTab([peer], before)

        // 1. The deletion reached the IndexedDB draft; the host still has it.
        await expect
          .poll(() => draftPromptTexts(local.page), { timeout: 15_000 })
          .toContainEqual(texts)
        expect(promptTexts(host.projection())).toEqual(
          [...texts, 'older peer'].sort(),
        )
        await note('held-before-reload', socket.heldClientOps())
        await note(
          'unsynced-before-reload',
          await local.page.evaluate(() =>
            sessionStorage.getItem('Comfy.Agent.UnsyncedHumanOps'),
          ),
        )
        const framesBefore = socket.clientDocFrames().length
        const subscribesBefore = socket.subscribeCount()

        // 2. Offline reload: the agent socket refuses every connection.
        await socket.beginAgentOutage()
        await local.page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(local.page)
        // The reload restores the open subgraph view with the draft.
        await expect
          .poll(() => openGraphIsSubgraph(local.page), { timeout: 30_000 })
          .toBe(true)
        await note(
          'unsynced-after-reload',
          await local.page.evaluate(() =>
            sessionStorage.getItem('Comfy.Agent.UnsyncedHumanOps'),
          ),
        )
        await expectEveryTab([local], original)
        await note(
          'offline-frames',
          socket.clientDocFrames().slice(framesBefore),
        )

        // 3. Online: the outage ends and a new turn reattaches the follower
        //    to the host, which never received the deletion.
        const connectionsBefore = socket.connectionCount()
        socket.endAgentOutage()
        await expect
          .poll(() => socket.connectionCount(), { timeout: 60_000 })
          .toBeGreaterThan(connectionsBefore)
        await note('refused-during-outage', socket.refusedConnectionCount())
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
        await note(
          'online-frames',
          socket.clientDocFrames().slice(framesBefore),
        )
        try {
          await expectEveryTab([local], original)
        } finally {
          await note('online-canvas', await prompts(local.page))
          await note('online-draft', await draftPromptTexts(local.page))
          await note('online-host', promptTexts(host.projection()))
        }
      } finally {
        const body = JSON.stringify(observed, null, 2)
        console.log(`observed ${body}`)
        await testInfo.attach('observed.json', {
          body,
          contentType: 'application/json',
        })
        await live.close()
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
      browser,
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
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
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
      const reopened = await openTwoTabs(browser, agentFlagEnabled, host, saved)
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
      browser,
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
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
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
        browser,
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
        browser,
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
      browser,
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
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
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

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5062437838
    // A root deletion made while the tab's subscribe is still unanswered is
    // minted before any lineage is known. A later edit must not restamp it
    // with the lineage the host then confirms, or a reload resends it into
    // that lineage and deletes whichever node now holds the id.
    test('a deletion made before the lineage is known is not resent into the lineage confirmed after reload', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const host = agentSubgraphHostDocFor(seed)
      const context = await browser.newContext()
      try {
        const page = await context.newPage()
        const socket = new AgentFollowerHostSocket(
          page,
          AGENT_SUBGRAPH_WORKFLOW_ID,
          host,
          'hold',
        )
        await socket.install()
        await page.setViewportSize({ width: 1920, height: 1280 })
        await bootAgentApp(page, agentFlagEnabled, {
          onboardingCompleted: true,
          settings: { 'Comfy.VueNodes.Enabled': true },
          objectInfo: agentSubgraphNodeDefs,
          beforeNavigate: async (page) => {
            await mockAgentTurnApi(page, {
              message_id: '26079838-0000-4000-8000-000000000000',
              thread_id: '26079838-0000-4000-8000-000000000010',
              workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
            })
            await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
          },
        })
        await loadSeedIntoActiveTab(page, seed)
        const nodes = new VueNodeHelpers(page)
        const local: Tab = { page, nodes }
        // The seed's two unlinked root sources, ids 10 and 12.
        const canvasSources = () =>
          page.evaluate(() =>
            window
              .app!.graph.nodes.filter((n) => n.type === 'AgentClipSource')
              .map((n) => String(n.id))
              .sort(),
          )
        const hostSources = () =>
          host
            .projection()
            .nodes.filter((n) => n.type === 'AgentClipSource')
            .map((n) => String(n.id))
            .sort()
        const deletedIds = (ops: WireOpEnvelope[]) =>
          ops
            .filter((op) => op.op === 'delete_node')
            .map((op) =>
              String((op as WireOpEnvelope & { node_id?: unknown }).node_id),
            )
        await expect.poll(canvasSources).toEqual(['10', '12'])

        // 1. The subscribe goes out but the host has not answered it, so the
        //    tab knows no lineage when it deletes source 12.
        socket.pauseSubscribes(AGENT_SUBGRAPH_WORKFLOW_ID)
        const panel = new AgentPanel(page)
        await panel.open()
        await panel.sendMessage('Edit the sources')
        await expect
          .poll(
            () =>
              socket
                .clientDocFrames()
                .filter((frame) => frame.type === 'doc_subscribe').length,
            { timeout: 30_000 },
          )
          .toBeGreaterThan(0)
        await nodes.deleteNode('12')
        await expect.poll(canvasSources).toEqual(['10'])

        // 2. The host answers with lineage 1. Its catch-up still holds source
        //    12, and the deletion goes out unanswered. The user then deletes
        //    source 10, which is minted against lineage 1.
        socket.resumeSubscribe(AGENT_SUBGRAPH_WORKFLOW_ID)
        await expect.poll(() => socket.subscribeCount()).toBeGreaterThan(0)
        await expect
          .poll(() => deletedIds(socket.heldClientOps()), { timeout: 15_000 })
          .toEqual(['12'])
        await expect(nodes.getNodeLocator('10')).toBeVisible()
        await nodes.deleteNode('10')
        await expect.poll(canvasSources).toEqual(['12'])
        // The sender waits for the unanswered batch to settle before sending
        // the next one.
        await expect
          .poll(() => deletedIds(socket.heldClientOps()), {
            timeout: 3 * RESULT_TIMEOUT_MS,
          })
          .toContain('10')

        // 3. Offline reload of the same tab: the host received neither batch.
        await socket.beginAgentOutage()
        socket.dropHeldClientOps()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(page)

        // 4. The tab reattaches and the host confirms lineage 1, whose
        //    document still holds a node under id 12.
        await reattach(local, socket)
        await expect
          .poll(() => deletedIds(socket.heldClientOps()), { timeout: 30_000 })
          .toContain('10')
        expect(deletedIds(socket.heldClientOps())).not.toContain('12')
        socket.releaseEveryHeldClientOp()

        // The deletion confirmed in lineage 1 applies; the node under id 12
        // stays in the document and on the canvas.
        await expect.poll(hostSources, { timeout: 15_000 }).toEqual(['12'])
        await expect.poll(canvasSources, { timeout: 15_000 }).toEqual(['12'])
        await expect(nodes.getNodeLocator('12')).toBeVisible()
      } finally {
        await context.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924#discussion_r5027261798
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
    // The reattached tab holds its restored deletion through the host's
    // catch-up. When the host then refuses the resent deletion, the prompt
    // is still in the document and must come back on that tab's canvas.
    test('a reloaded tab rebuilds a held deletion the host refuses on resend', async ({
      browser,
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
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        await local.nodes.deleteNode(String(olderId))
        await expectEveryTab([local], original)
        await expect
          .poll(() => draftPromptTexts(local.page), { timeout: 15_000 })
          .toContainEqual(texts)
        const subscribesBefore = socket.subscribeCount()

        await socket.beginAgentOutage()
        socket.dropHeldClientOps()
        await local.page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(local.page)
        await expect
          .poll(() => openGraphIsSubgraph(local.page), { timeout: 30_000 })
          .toBe(true)
        await expectEveryTab([local], original)

        // The host turns the resent deletion away.
        socket.rejectHumanBatches(1)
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

        await expectEveryTab([local, peer], before)
        expect(promptTexts(host.projection())).toEqual(
          [...texts, 'older peer'].sort(),
        )
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#pullrequestreview-6543670378
    // The output a refused deletion's prompt fed is found by its id, not by
    // the slot index the document recorded before this tab edited its outputs.
    // The second case deletes the twin prompt, which load renumbers because
    // root node 12 also holds its document id.
    for (const { prompt, feeder, text, others } of [
      {
        prompt: 'prompt',
        feeder: OUTPUT_PROMPT_ID,
        text: OUTPUT_PROMPT_TEXT,
        others: [AGENT_SUBGRAPH_INITIAL_TEXT, AGENT_SUBGRAPH_TWIN_TEXT],
      },
      {
        prompt: 'renumbered prompt',
        feeder: 12,
        text: AGENT_SUBGRAPH_TWIN_TEXT,
        others: [AGENT_SUBGRAPH_INITIAL_TEXT, OUTPUT_PROMPT_TEXT],
      },
    ])
      for (const { change, names, fed, removed, expected } of [
        {
          change: 'an earlier output was removed',
          names: ['spare', 'chosen'],
          fed: 1,
          removed: 'spare',
          expected: [{ name: 'chosen', from: [text] }],
        },
        {
          change: 'the output it fed was removed',
          names: ['chosen', 'spare'],
          fed: 0,
          removed: 'chosen',
          expected: [{ name: 'spare', from: [] }],
        },
      ])
        test(`a refused held deletion reconnects only the output its ${prompt} fed when ${change}`, async ({
          browser,
          agentFlagEnabled,
        }) => {
          test.setTimeout(240000)
          const saved = seedWithPromptOutputs(names, fed, feeder)
          const host = agentSubgraphHostDocFor(saved)
          const live = await openTwoTabs(browser, agentFlagEnabled, host, saved)
          try {
            const [local] = live.tabs
            const [socket] = live.sockets
            await expect
              .poll(() => outputFeeds(local.page), { timeout: 15_000 })
              .toEqual(
                names.map((name, index) => ({
                  name,
                  from: index === fed ? [text] : [],
                })),
              )
            const liveId = (await promptIdsByText(local.page))[text]
            await deleteThenReloadOffline(local, socket, Number(liveId), others)
            await local.page.evaluate((name) => {
              const graph = window.app!.canvas.graph!
              const subgraph = graph.rootGraph.subgraphs.get(graph.id)!
              subgraph.removeOutput(
                subgraph.outputs.find((output) => output.name === name)!,
              )
            }, removed)

            // The host turns the resent deletion away.
            socket.rejectHumanBatches(1)
            await reattach(local, socket)

            await expect
              .poll(() => livePromptTexts(local.page), { timeout: 30_000 })
              .toEqual(
                [
                  AGENT_SUBGRAPH_INITIAL_TEXT,
                  AGENT_SUBGRAPH_TWIN_TEXT,
                  OUTPUT_PROMPT_TEXT,
                ].sort((a, b) => a.localeCompare(b)),
              )
            await expect
              .poll(() => outputFeeds(local.page), { timeout: 15_000 })
              .toEqual(expected)
          } finally {
            await live.close()
          }
        })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079
    // Load renumbers the twin prompt because root node 12 also holds its
    // document id. Deleting it while it feeds a subgraph output sent no
    // deletion at all: the tab lost the prompt, the peer and the document kept
    // it. The deletion must name document id 12 and leave its twin prompt, the
    // output and root node 12 in place on both canvases, after the peer
    // reconnects and after each tab reloads.
    test('deleting a renumbered prompt that feeds a subgraph output removes only it on both tabs', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(300000)
      const saved = seedWithPromptOutputs(['chosen'], 0, 12)
      const host = agentSubgraphHostDocFor(saved)
      const live = await openTwoTabs(browser, agentFlagEnabled, host, saved)
      const rootSources = (page: Page) =>
        page.evaluate(() =>
          window
            .app!.graph.nodes.filter((n) => n.type === 'AgentClipSource')
            .map((n) => String(n.id))
            .sort(),
        )
      const remaining = [AGENT_SUBGRAPH_INITIAL_TEXT, OUTPUT_PROMPT_TEXT]
      const expectSurvivors = async ({ page }: Tab) => {
        await expect
          .poll(() => livePromptTexts(page), { timeout: 30_000 })
          .toEqual(remaining)
        await expect
          .poll(() => outputFeeds(page), { timeout: 15_000 })
          .toEqual([{ name: 'chosen', from: [] }])
        expect(await rootSources(page)).toEqual(['10', '12'])
      }
      const reloadAndReattach = async (
        tab: Tab,
        tabSocket: AgentFollowerHostSocket,
      ) => {
        await tabSocket.beginAgentOutage()
        await tab.page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(tab.page)
        await expect
          .poll(() => openGraphIsSubgraph(tab.page), { timeout: 30_000 })
          .toBe(true)
        await reattach(tab, tabSocket)
      }
      const fedByTwin = [{ name: 'chosen', from: [AGENT_SUBGRAPH_TWIN_TEXT] }]
      try {
        const [local, peer] = live.tabs
        const [socket, peerSocket] = live.sockets
        await expect
          .poll(() => outputFeeds(local.page), { timeout: 15_000 })
          .toEqual(fedByTwin)
        await expect
          .poll(() => outputFeeds(peer.page), { timeout: 15_000 })
          .toEqual(fedByTwin)
        const liveId = (await promptIdsByText(local.page))[
          AGENT_SUBGRAPH_TWIN_TEXT
        ]
        expect(liveId).not.toBe('12')

        await local.nodes.deleteNode(liveId)
        // The host applies whatever the tab sends; the peer sees the result.
        await expect
          .poll(
            () => {
              socket.releaseEveryHeldClientOp()
              return livePromptTexts(peer.page)
            },
            { timeout: 15_000 },
          )
          .toEqual(remaining)
        await expectSurvivors(local)
        await expectSurvivors(peer)
        expect(
          socket
            .clientDocFrames()
            .flatMap((frame) => frame.ops)
            .filter((op) => op.startsWith('delete_node')),
        ).toEqual(['delete_node:12'])
        expect(promptTexts(host.projection())).toEqual(remaining)
        const hostSources = host
          .projection()
          .nodes.filter((n) => n.type === 'AgentClipSource')
          .map((n) => String(n.id))
        expect(hostSources).toEqual(expect.arrayContaining(['10', '12']))
        expect(hostSources).toHaveLength(2)

        // The peer reconnects, then each tab reloads.
        await peerSocket.beginAgentOutage()
        await reattach(peer, peerSocket)
        await expectSurvivors(peer)
        await reloadAndReattach(local, socket)
        await reloadAndReattach(peer, peerSocket)
        await expectSurvivors(local)
        await expectSurvivors(peer)
        expect(promptTexts(host.projection())).toEqual(remaining)
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079
    // While the reloaded tab holds its deletion, a second tab replaces the
    // same prompt under the same document id. When the host refuses the
    // resend, the prompt that comes back must be the peer's replacement, built
    // once, on both canvases and in the saved draft, never the deleted copy.
    const peerReplacements = [
      {
        variant: 'ops',
        pos: [1300, 1300] as [number, number],
        replaceOn: (host: HostDoc, socket: AgentFollowerHostSocket) => {
          socket.send(
            host.apply([
              {
                op: 'delete_node',
                path: [HOST_ID],
                node_id: olderId,
                removed_links: [],
              },
            ]),
          )
          socket.send(
            host.apply([addPrompt(olderId, [1300, 1300], 'peer replacement')]),
          )
        },
      },
      {
        // A whole-definition replacement keeps the canvas position, which is
        // layout state outside the shared document.
        variant: 'definition',
        pos: REPLACEMENT_POS,
        replaceOn: (host: HostDoc, socket: AgentFollowerHostSocket) => {
          socket.send(
            host.seedDefinition(
              withRetitledInterior(host, olderId, 'peer replacement'),
            ),
          )
        },
      },
    ]
    for (const { variant, pos: replacedPos, replaceOn } of peerReplacements)
      test(`a refused held deletion rebuilds a peer replacement of the same prompt (${variant})`, async ({
        browser,
        agentFlagEnabled,
      }, testInfo) => {
        test.setTimeout(240000)
        const note = async (name: string, value: unknown) => {
          await testInfo.attach(`${name}.json`, {
            body: JSON.stringify(value, null, 2),
            contentType: 'application/json',
          })
        }
        const host = agentSubgraphHostDocFor(seed)
        addOlderAndRestoreSeed(host)
        const original = [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        ]
        const before = [...original, at(REPLACEMENT_POS, 'older peer')]
        const replaced = [...original, at(replacedPos, 'peer replacement')]
        const texts = [AGENT_SUBGRAPH_INITIAL_TEXT, AGENT_SUBGRAPH_TWIN_TEXT]
        const live = await openTwoTabs(browser, agentFlagEnabled, host)
        try {
          await expectEveryTab(live.tabs, before)
          const [local, peer] = live.tabs
          const [socket, peerSocket] = live.sockets
          const heldOpId = await deleteThenReloadOffline(local, socket, olderId)
          await expectEveryTab([local], original)

          // The second tab replaces the same prompt while the first is away.
          replaceOn(host, peerSocket)
          await expectEveryTab([peer], replaced)

          socket.rejectHumanBatches(1, { held: true })
          const framesBefore = socket.clientDocFrames().length
          await reattach(local, socket)
          await expect
            .poll(() => socket.heldRejectionCount(), { timeout: 30_000 })
            .toBe(1)
          expect(sendsOf(socket, heldOpId, framesBefore)).toBe(1)
          await note('held-local', await prompts(local.page))

          socket.releaseRejections()
          await expect(
            local.page
              .locator(toastSelector('error'))
              .filter({ hasText: enMessages.agent.editRejected.generic }),
          ).toBeVisible({ timeout: 15_000 })
          await expectEveryTab([local, peer], replaced)
          expect(promptTexts(host.projection())).toEqual(
            [...texts, 'peer replacement'].sort(),
          )
          // Saved identity: the draft holds the replacement once, under the
          // id the peer's canvas uses for it.
          const ids = await Promise.all(
            [local, peer].map(({ page }) => promptIdsByText(page)),
          )
          await note('live-ids', ids)
          await expect
            .poll(() => draftPromptIds(local.page), { timeout: 15_000 })
            .toContainEqual(ids[0])
          await note('drafts', await draftPromptIds(local.page))
          expect(ids[0]).toEqual(ids[1])
        } finally {
          await live.close()
        }
      })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079
    // As above, but the second tab edits its replacement again, retitling it
    // and feeding it to the sampler, before the host refuses the resend. The
    // refusal must bring back that latest edit, and reopening both tabs from
    // the saved workflow must keep the text, the link and the document id.
    const LATEST_TEXT = 'peer latest'
    const LATEST_LINK_ID = 40
    for (const { variant, pos: replacedPos, replaceOn } of peerReplacements)
      test(`a refused held deletion keeps a peer's later edit of its replacement through undo and redo and reopen (${variant})`, async ({
        browser,
        agentFlagEnabled,
      }, testInfo) => {
        test.setTimeout(360000)
        const note = async (name: string, value: unknown) => {
          await testInfo.attach(`${name}.json`, {
            body: JSON.stringify(value, null, 2),
            contentType: 'application/json',
          })
        }
        const host = agentSubgraphHostDocFor(seed)
        addOlderAndRestoreSeed(host)
        const original = [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        ]
        const before = [...original, at(REPLACEMENT_POS, 'older peer')]
        const replaced = [...original, at(replacedPos, 'peer replacement')]
        const latest = [...original, at(replacedPos, LATEST_TEXT, true)]
        const documentId = String(olderId)
        let saved: typeof seed
        const live = await openTwoTabs(browser, agentFlagEnabled, host)
        try {
          await expectEveryTab(live.tabs, before)
          const [local, peer] = live.tabs
          const [socket, peerSocket] = live.sockets
          const heldOpId = await deleteThenReloadOffline(local, socket, olderId)
          await expectEveryTab([local], original)

          replaceOn(host, peerSocket)
          await expectEveryTab([peer], replaced)
          // The second peer edit, after the replacement and before the
          // refusal: new text, and the replacement now feeds the sampler.
          peerSocket.send(setText(host, olderId, LATEST_TEXT))
          peerSocket.send(
            host.apply([
              {
                op: 'connect',
                path: [HOST_ID],
                link_id: LATEST_LINK_ID,
                from_node: olderId,
                from_slot: 0,
                to_node: 11,
                to_slot: 1,
                link_type: 'CONDITIONING',
              },
            ]),
          )
          await expectEveryTab([peer], latest)

          socket.rejectHumanBatches(1, { held: true })
          const framesBefore = socket.clientDocFrames().length
          await reattach(local, socket)
          await expect
            .poll(() => socket.heldRejectionCount(), { timeout: 30_000 })
            .toBe(1)
          expect(sendsOf(socket, heldOpId, framesBefore)).toBe(1)
          await note('held-local', await prompts(local.page))

          socket.releaseRejections()
          await expect(
            local.page
              .locator(toastSelector('error'))
              .filter({ hasText: enMessages.agent.editRejected.generic }),
          ).toBeVisible({ timeout: 15_000 })
          await expectEveryTab([local, peer], latest)
          expect(promptTexts(host.projection())).toEqual(
            [
              AGENT_SUBGRAPH_INITIAL_TEXT,
              AGENT_SUBGRAPH_TWIN_TEXT,
              LATEST_TEXT,
            ].sort((a, b) => a.localeCompare(b)),
          )
          const ids = await Promise.all(
            [local, peer].map(({ page }) => promptIdsByText(page)),
          )
          // Give history a visible local edit after reload. A no-op pair
          // would otherwise pass even if the history stack were empty.
          const marker = 'Local history marker'
          const sibling = ids[0][AGENT_SUBGRAPH_INITIAL_TEXT]
          const title = local.nodes
            .getNodeLocator(sibling)
            .getByTestId('node-title')
          await local.nodes.renameNode(sibling, marker)
          await expect(title).toHaveText(marker)
          // The rename is committed with Enter in the title input; the
          // keyboard Undo right after it must step back over that rename only.
          await local.page.keyboard.press('Control+z')
          await expect(title).toBeVisible()
          await expect(title).not.toHaveText(marker)
          const afterUndo = await prompts(local.page)
          await note('after-undo', afterUndo)
          expect.soft(afterUndo).toEqual(latest)
          await local.page.keyboard.press('Control+y')
          await expect.soft(title).toHaveText(marker)
          expect.soft(await prompts(local.page)).toEqual(latest)
          expect.soft(await prompts(peer.page)).toEqual(latest)
          expect.soft(await promptIdsByText(local.page)).toEqual(ids[0])
          expect.soft(await positiveLinkId(local.page)).toBe(LATEST_LINK_ID)
          await note('live-ids', ids)
          expect(ids.map((byText) => byText[LATEST_TEXT])).toEqual([
            documentId,
            documentId,
          ])
          await expect.soft
            .poll(() => draftPromptIds(local.page), { timeout: 15_000 })
            .toContainEqual(ids[0])
          // The saved draft, read separately from the canvas: one workflow
          // keeps both the redone rename and the peer's latest replacement.
          await expect
            .poll(
              async () =>
                (await draftSubgraphNodes(local.page)).some(
                  (nodes) =>
                    nodes.some(
                      (n) => String(n.id) === sibling && n.title === marker,
                    ) &&
                    nodes.some(
                      (n) =>
                        String(n.id) === documentId &&
                        (n.widgets_values as unknown[] | undefined)?.[0] ===
                          LATEST_TEXT,
                    ),
                ),
              { timeout: 15_000 },
            )
            .toBe(true)
          await note('drafts', await draftSubgraphNodes(local.page))
          saved = await local.page.evaluate(
            ([seed]) => window.app!.graph.serialize() as unknown as typeof seed,
            [seed],
          )
        } finally {
          await live.close()
        }

        // Reopen both tabs from the workflow the refused tab saved.
        const reopened = await openTwoTabs(
          browser,
          agentFlagEnabled,
          host,
          saved,
        )
        try {
          await expectEveryTab(reopened.tabs, latest)
          const ids = await Promise.all(
            reopened.tabs.map(({ page }) => promptIdsByText(page)),
          )
          expect(
            await Promise.all(
              reopened.tabs.map(({ page }) => positiveLinkId(page)),
            ),
          ).toEqual([LATEST_LINK_ID, LATEST_LINK_ID])
          await note('reopened-ids', ids)
          expect(ids.map((byText) => byText[LATEST_TEXT])).toEqual([
            documentId,
            documentId,
          ])
          expect(ids[0]).toEqual(ids[1])
        } finally {
          await reopened.close()
        }
      })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079
    // As above through Redo, then the refused tab saves, is closed and comes
    // back as a fresh tab of the same browser, and the peer reconnects. The
    // fresh tab must show what was saved: the replacement under its document
    // id with the peer's latest text and cable, the redone title, no trace of
    // the cable the replacement superseded, and no history entry twice.
    const ORIGINAL_POSITIVE_LINK_ID = 13
    for (const { variant, pos: replacedPos, replaceOn } of peerReplacements)
      test(`a save after redo keeps a peer replacement, the redone title and its cable in a fresh tab after the peer reconnects (${variant})`, async ({
        browser,
        agentFlagEnabled,
      }, testInfo) => {
        test.setTimeout(420000)
        const note = async (name: string, value: unknown) => {
          await testInfo.attach(`${name}.json`, {
            body: JSON.stringify(value, null, 2),
            contentType: 'application/json',
          })
        }
        const host = agentSubgraphHostDocFor(seed)
        addOlderAndRestoreSeed(host)
        const original = [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        ]
        const before = [...original, at(REPLACEMENT_POS, 'older peer')]
        const replaced = [...original, at(replacedPos, 'peer replacement')]
        const latest = [...original, at(replacedPos, LATEST_TEXT, true)]
        const documentId = String(olderId)
        const marker = 'Local history marker'
        const expectLatestCable = (links: LinkRow[]) => {
          expect(links.map((l) => l.id)).not.toContain(
            ORIGINAL_POSITIVE_LINK_ID,
          )
          expect(
            links.filter((l) => l.target === 'sampler' && l.slot === 1),
          ).toEqual([
            {
              id: LATEST_LINK_ID,
              origin: documentId,
              target: 'sampler',
              slot: 1,
            },
          ])
        }
        const live = await openTwoTabs(browser, agentFlagEnabled, host)
        try {
          await expectEveryTab(live.tabs, before)
          const [local, peer] = live.tabs
          const [socket, peerSocket] = live.sockets
          const heldOpId = await deleteThenReloadOffline(local, socket, olderId)
          await expectEveryTab([local], original)

          replaceOn(host, peerSocket)
          await expectEveryTab([peer], replaced)
          peerSocket.send(setText(host, olderId, LATEST_TEXT))
          peerSocket.send(
            host.apply([
              {
                op: 'connect',
                path: [HOST_ID],
                link_id: LATEST_LINK_ID,
                from_node: olderId,
                from_slot: 0,
                to_node: 11,
                to_slot: 1,
                link_type: 'CONDITIONING',
              },
            ]),
          )
          await expectEveryTab([peer], latest)

          socket.rejectHumanBatches(1, { held: true })
          const framesBefore = socket.clientDocFrames().length
          await reattach(local, socket)
          await expect
            .poll(() => socket.heldRejectionCount(), { timeout: 30_000 })
            .toBe(1)
          expect(sendsOf(socket, heldOpId, framesBefore)).toBe(1)
          socket.releaseRejections()
          await expect(
            local.page
              .locator(toastSelector('error'))
              .filter({ hasText: enMessages.agent.editRejected.generic }),
          ).toBeVisible({ timeout: 15_000 })
          await expectEveryTab([local, peer], latest)
          const ids = await promptIdsByText(local.page)
          expect(ids[LATEST_TEXT]).toBe(documentId)
          const sibling = ids[AGENT_SUBGRAPH_INITIAL_TEXT]
          const title = local.nodes
            .getNodeLocator(sibling)
            .getByTestId('node-title')

          // Rename, Undo, Redo with the keyboard.
          await local.nodes.renameNode(sibling, marker)
          await expect(title).toHaveText(marker)
          const afterRename = await historyOf(local.page)
          await local.page.keyboard.press('Control+z')
          await expect(title).not.toHaveText(marker)
          await local.page.keyboard.press('Control+y')
          await expect(title).toHaveText(marker)
          await expectEveryTab([local], latest)
          const afterRedo = await historyOf(local.page)
          await note('history-local', {
            afterRename: afterRename.undo.length,
            afterRedo: afterRedo.undo.length,
            redo: afterRedo.redo.length,
          })
          // Redo puts back the one rename entry Undo took, and no other.
          expect(afterRedo.redo).toEqual([])
          expect(afterRedo.undo).toEqual(afterRename.undo)
          expect(hasAdjacentDuplicate(afterRedo.undo)).toBe(false)
          expectLatestCable(await liveSubgraphLinks(local.page))

          // Save the redone state, then take the peer offline.
          const canvas = local.page.locator('#graph-canvas')
          await canvas.focus()
          const saveResponse = local.page.waitForResponse(
            (response) =>
              response.request().method() === 'POST' &&
              /\/api\/userdata\/workflows(%2F|\/)/i.test(response.url()),
            { timeout: 15_000 },
          )
          await canvas.press('ControlOrMeta+s')
          const dialog = local.page.getByRole('dialog')
          await expect(dialog).toBeVisible()
          await dialog.getByRole('textbox').press('Enter')
          const response = await saveResponse
          expect(response.ok()).toBe(true)
          const saved = response.request().postDataJSON() as typeof seed
          const savedBody = response.request().postData() ?? '{}'
          const savedPath = decodeURIComponent(
            new URL(response.url()).pathname.split('/userdata/')[1],
          )
          const savedName = savedPath.slice(
            'workflows/'.length,
            -'.json'.length,
          )
          await note('saved-links', savedSubgraphLinks(saved))
          const savedNodes = saved.definitions.subgraphs[0].nodes as DraftNode[]
          expect(savedNodes.find((n) => String(n.id) === sibling)?.title).toBe(
            marker,
          )
          expect(
            savedNodes
              .filter((n) => n.type === 'CLIPTextEncode')
              .map((n) => String(n.id)),
          ).toEqual(expect.arrayContaining([documentId]))
          expect(
            (
              savedNodes.find((n) => String(n.id) === documentId)
                ?.widgets_values as unknown[] | undefined
            )?.[0],
          ).toBe(LATEST_TEXT)
          expect(promptTexts(saved)).toEqual(
            [
              AGENT_SUBGRAPH_INITIAL_TEXT,
              AGENT_SUBGRAPH_TWIN_TEXT,
              LATEST_TEXT,
            ].sort((a, b) => a.localeCompare(b)),
          )
          expectLatestCable(savedSubgraphLinks(saved))
          await peerSocket.beginAgentOutage()

          // Close the refused tab and open a fresh one in the same browser.
          const context = local.page.context()
          live.sockets.splice(live.sockets.indexOf(socket), 1)
          await local.page.close()
          let servedGets = 0
          const freshPage = await context.newPage()
          const freshSocket = new AgentFollowerHostSocket(
            freshPage,
            AGENT_SUBGRAPH_WORKFLOW_ID,
            host,
            'hold',
            live.broadcast,
          )
          live.sockets.push(freshSocket)
          await freshSocket.install()
          await freshPage.setViewportSize({ width: 1920, height: 1280 })
          await bootAgentApp(freshPage, agentFlagEnabled, {
            onboardingCompleted: true,
            settings: { 'Comfy.VueNodes.Enabled': true },
            objectInfo: agentSubgraphNodeDefs,
            beforeNavigate: async (page) => {
              await mockAgentTurnApi(page, {
                message_id: '25905557-0000-4000-8000-000000000009',
                thread_id: '25905557-0000-4000-8000-000000000019',
                workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
              })
              await mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID)
              await serveSavedWorkflow(page, savedPath, savedBody, () => {
                servedGets += 1
              })
            },
          })
          const fresh: Tab = {
            page: freshPage,
            nodes: new VueNodeHelpers(freshPage),
          }
          // Open the saved file from the Workflows sidebar; save removed
          // the draft, so only the server copy can restore it.
          const workflows = new WorkflowsSidebarTab(freshPage)
          await workflows.open()
          await workflows.root
            .locator('.comfyui-workflows-browse .node-label')
            .getByText(savedName, { exact: true })
            .click()
          await expect.poll(() => servedGets).toBeGreaterThan(0)
          await workflows.tabButton.click()
          // The saved file opens at the root graph.
          await expect.poll(() => openGraphIsSubgraph(freshPage)).toBe(false)
          await expect(fresh.nodes.getNodeLocator(HOST_ID)).toBeVisible()
          await fresh.nodes.enterSubgraph(HOST_ID)
          await expectEveryTab([fresh], latest)
          const freshPanel = new AgentPanel(freshPage)
          await freshPanel.open()
          const freshComposer = freshPage.getByRole('textbox', {
            name: 'Describe what you want to create',
          })
          const freshSend = freshPage.getByRole('button', { name: 'Send' })
          // The closed tab's thread is restored from shared storage and stays
          // in restoration under this harness, as in `reattach`; a new chat
          // follows the visible workflow instead.
          await freshPage.getByRole('button', { name: 'New chat' }).click()
          await expect(async () => {
            await freshComposer.fill('Edit inside the subgraph after reload')
            await expect(freshSend).toBeEnabled({ timeout: 2_000 })
          }).toPass({ timeout: 30_000 })
          await freshSend.click()
          await freshSocket.waitForSubscribe()

          // The peer reconnects.
          await reattach(peer, peerSocket)
          await expectEveryTab([fresh, peer], latest)

          const freshIds = await promptIdsByText(freshPage)
          await note('fresh-ids', freshIds)
          expect(freshIds[LATEST_TEXT]).toBe(documentId)
          expect(freshIds).toEqual(await promptIdsByText(peer.page))
          await expect(
            fresh.nodes
              .getNodeLocator(freshIds[AGENT_SUBGRAPH_INITIAL_TEXT])
              .getByTestId('node-title'),
          ).toHaveText(marker)
          expect(await positiveLinkId(freshPage)).toBe(LATEST_LINK_ID)
          expect(await positiveLinkId(peer.page)).toBe(LATEST_LINK_ID)
          const freshLinks = await liveSubgraphLinks(freshPage)
          await note('fresh-links', freshLinks)
          expectLatestCable(freshLinks)
          expectLatestCable(await liveSubgraphLinks(peer.page))
          const freshHistory = await historyOf(freshPage)
          await note('history-fresh', {
            undo: freshHistory.undo.length,
            redo: freshHistory.redo.length,
          })
          expect(hasAdjacentDuplicate(freshHistory.undo)).toBe(false)
          expect(freshHistory.redo).toEqual([])
          // Nothing the fresh tab restored is a local edit it can undo.
          await freshPage.locator('#graph-canvas').focus()
          await freshPage.keyboard.press('Control+z')
          await expect(
            fresh.nodes
              .getNodeLocator(freshIds[AGENT_SUBGRAPH_INITIAL_TEXT])
              .getByTestId('node-title'),
          ).toHaveText(marker)
          await expectEveryTab([fresh], latest)
          expect(await promptIdsByText(freshPage)).toEqual(freshIds)
          expectLatestCable(await liveSubgraphLinks(freshPage))
        } finally {
          await live.close()
        }
      })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5062437836
    // The host applied the deletion but its result never reached the tab.
    // After a reload the restored send is already a resend, so the host's
    // skip may be that lost first send and the tab must say so.
    test('a reloaded tab reports a held deletion skipped on its first resend as unconfirmed', async ({
      browser,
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
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local] = live.tabs
        const [socket] = live.sockets
        await local.nodes.deleteNode(String(olderId))
        await expect
          .poll(() => draftPromptTexts(local.page), { timeout: 15_000 })
          .toContainEqual(texts)
        const [held] = socket.heldClientOps()
        expect(held).toMatchObject({ op: 'delete_node' })

        await socket.beginAgentOutage()
        host.applyWire(socket.dropHeldClientOps())
        await local.page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(local.page)
        await expect
          .poll(() => openGraphIsSubgraph(local.page), { timeout: 30_000 })
          .toBe(true)
        await expectEveryTab([local], original)

        const framesBefore = socket.clientDocFrames().length
        await reattach(local, socket)
        await expect
          .poll(() => sendsOf(socket, held.op_id, framesBefore), {
            timeout: 30_000,
          })
          .toBe(1)
        socket.releaseEveryHeldClientOp()

        await expect(
          local.page
            .locator(toastSelector('error'))
            .filter({ hasText: enMessages.agent.editRejected.unconfirmed }),
        ).toBeVisible({ timeout: 15_000 })
        await expectEveryTab([local], original)
        expect(promptTexts(host.projection())).toEqual(texts)
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5062437835
    // A stored deletion without its stamp cannot be resent. It must not be
    // held either, or the catch-up never puts the prompt back.
    test('a reloaded tab does not hold a stored deletion it cannot resend', async ({
      browser,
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
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        // Runs first on the reloaded page, before the app reads its holds.
        await local.page.addInitScript(() => {
          const key = 'Comfy.Agent.HeldHumanOps'
          const stored = sessionStorage.getItem(key)
          if (!stored) return
          const held = JSON.parse(stored) as Record<
            string,
            { ops: Record<string, unknown>[] }[]
          >
          for (const entries of Object.values(held))
            for (const entry of entries)
              for (const op of entry.ops) delete op.stamp
          sessionStorage.setItem(key, JSON.stringify(held))
        })
        const heldOpId = await deleteThenReloadOffline(local, socket, olderId)

        const framesBefore = socket.clientDocFrames().length
        await reattach(local, socket)
        await expectEveryTab([local, peer], before)
        expect(sendsOf(socket, heldOpId, framesBefore)).toBe(0)
        expect(promptTexts(host.projection())).toEqual(
          [...texts, 'older peer'].sort(),
        )
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
    // The hold names one document interior. A same-type prompt a peer added
    // while the tab was away arrives in the same catch-up and is still built.
    test('a reloaded tab holds only its own deletion while a peer prompt arrives', async ({
      browser,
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
      const later = [1300, 1300]
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        await local.nodes.deleteNode(String(olderId))
        await expectEveryTab([local], original)
        await expect
          .poll(() => draftPromptTexts(local.page), { timeout: 15_000 })
          .toContainEqual(texts)
        const [held] = socket.heldClientOps()
        const subscribesBefore = socket.subscribeCount()

        await socket.beginAgentOutage()
        socket.dropHeldClientOps()
        await local.page.reload({ waitUntil: 'domcontentloaded' })
        await waitForCloudApp(local.page)
        await expect
          .poll(() => openGraphIsSubgraph(local.page), { timeout: 30_000 })
          .toBe(true)
        await expectEveryTab([local], original)

        // A peer adds a same-type prompt the reloaded tab has never seen.
        // Only the peer is attached; the reloaded tab gets it in catch-up.
        live.sockets[1].send(
          host.apply([addPrompt(laterId, later, 'later peer')]),
        )
        await expectEveryTab([peer], [...before, at(later, 'later peer')])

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
        await expect
          .poll(() => socket.heldClientOps().map((op) => op.op_id), {
            timeout: 30_000,
          })
          .toContain(held.op_id)

        // Unjudged: the deleted prompt stays gone, the peer prompt is built.
        await expectEveryTab([local], [...original, at(later, 'later peer')])

        socket.releaseEveryHeldClientOp()
        await expectEveryTab(
          [local, peer],
          [...original, at(later, 'later peer')],
        )
        expect(promptTexts(host.projection())).toEqual(
          [...texts, 'later peer'].sort(),
        )
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5058775521
    // The host never answers the resent deletion. The op is kept for the next
    // resend, so the prompt the user deleted must stay off the canvas.
    test('a reloaded tab keeps a held deletion off the canvas while its resend goes unanswered', async ({
      browser,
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
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local] = live.tabs
        const [socket] = live.sockets
        const held = await deleteThenReloadOffline(local, socket, olderId)

        // Both the resend and its retry are lost in transit.
        socket.leaveHumanBatchesUnanswered(2)
        const framesBefore = socket.clientDocFrames().length
        await reattach(local, socket)
        await expect
          .poll(() => sendsOf(socket, held, framesBefore), { timeout: 60_000 })
          .toBe(2)
        // Checked once the retry's result timeout has passed, so the sender
        // has given up on the resend and kept the op for the next one.
        const settledBy = Date.now() + RESULT_TIMEOUT_MS + 2_000
        await expect
          .poll(
            async () => ({
              settled: Date.now() > settledBy,
              canvas: await prompts(local.page),
            }),
            { timeout: RESULT_TIMEOUT_MS + 15_000, intervals: [1_000] },
          )
          .toEqual({ settled: true, canvas: original })
        expect(promptTexts(host.projection())).toContain('older peer')
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5058775528
    // The host refuses the resent deletion after the user has switched to a
    // copy of the workflow. The prompt is rebuilt on the workflow it belongs
    // to when the user returns, never on the copy.
    test('a refused held deletion is rebuilt on its own workflow after a switch', async ({
      browser,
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
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local] = live.tabs
        const [socket] = live.sockets
        await deleteThenReloadOffline(local, socket, olderId)

        socket.rejectHumanBatches(1, { held: true })
        await reattach(local, socket)
        await expect
          .poll(() => socket.heldRejectionCount(), { timeout: 30_000 })
          .toBe(1)
        await expectEveryTab([local], original)

        // The user opens a copy, then the host refuses the resend.
        const originalPath = await activeWorkflowPath(local.page)
        await runCommand(local.page, 'Comfy.DuplicateWorkflow')
        await expect
          .poll(() => openWorkflowCount(local.page), { timeout: 15_000 })
          .toBe(2)
        const copyPath = await activeWorkflowPath(local.page)
        expect(copyPath).not.toBe(originalPath)
        socket.releaseRejections()
        await expectCopyUnchangedAfterRefusal(local.page, texts, copyPath)

        // Back on its own workflow the refused prompt is built again; the copy
        // never gains it.
        await runCommand(local.page, 'Workspace.PreviousOpenedWorkflow')
        await expect
          .poll(() => livePromptTexts(local.page), { timeout: 15_000 })
          .toEqual([...texts, 'older peer'].sort())
        await runCommand(local.page, 'Workspace.NextOpenedWorkflow')
        await expect
          .poll(() => livePromptTexts(local.page), { timeout: 15_000 })
          .toEqual(texts)
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5062437829
    // While the resent deletion awaits judgement the user feeds the peer's
    // sampler from another prompt. Rebuilding the refused prompt must not
    // take that input back: the newer connection is still out, and its echo
    // is skipped as this tab's own. Peer-added ids load unchanged, so the
    // tab can address both ends of the new connection.
    test('a refused held deletion is rebuilt without replacing a newer connection into its input', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const host = agentSubgraphHostDocFor(seed)
      addOlderAndRestoreSeed(host)
      const samplerId = 2 ** 41 + 60
      const sourceId = 2 ** 41 + 61
      const sampler = structuredClone(record(11))
      host.apply([
        addPrompt(sourceId, [1300, 1500], 'newer source'),
        {
          op: 'add_node',
          path: [HOST_ID],
          node_id: samplerId,
          class_type: 'KSampler',
          pos: [1800, 900],
          node: {
            ...sampler,
            id: samplerId,
            pos: [1800, 900],
            inputs: sampler.inputs.map((input) => ({ ...input, link: null })),
            outputs: sampler.outputs.map((output) => ({
              ...output,
              links: [],
            })),
          },
        },
      ])
      host.apply([
        {
          op: 'connect',
          path: [HOST_ID],
          link_id: 70,
          from_node: olderId,
          from_slot: 0,
          to_node: samplerId,
          to_slot: 1,
          link_type: 'CONDITIONING',
        },
      ])
      /** The text of the prompt feeding the peer sampler's positive input. */
      const feeder = (page: Page) =>
        page.evaluate((id) => {
          const graph = window.app!.canvas.graph!
          const link = graph
            .getNodeById(id)
            ?.inputs.find((i) => i.name === 'positive')?.link
          const origin =
            link == null ? undefined : graph.links.get(link)?.origin_id
          const node = origin == null ? null : graph.getNodeById(origin)
          return node ? String(node.widgets?.[0]?.value) : null
        }, toNodeId(samplerId))
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        await expect
          .poll(() => Promise.all([feeder(local.page), feeder(peer.page)]), {
            timeout: 15_000,
          })
          .toEqual(['older peer', 'older peer'])
        await deleteThenReloadOffline(local, socket, olderId, [
          AGENT_SUBGRAPH_INITIAL_TEXT,
          'newer source',
          AGENT_SUBGRAPH_TWIN_TEXT,
        ])
        await expect
          .poll(() => livePromptTexts(local.page), { timeout: 15_000 })
          .not.toContain('older peer')

        socket.rejectHumanBatches(1, { held: true })
        await reattach(local, socket)
        await expect
          .poll(() => socket.heldRejectionCount(), { timeout: 30_000 })
          .toBe(1)

        // The user feeds the sampler from the newer prompt. That connection
        // waits behind the resend, so the host has not seen it.
        await local.page.evaluate(
          ({ from, to }) => {
            const graph = window.app!.canvas.graph!
            const target = graph.getNodeById(to)!
            graph.getNodeById(from)!.connect(0, target, 'positive')
          },
          { from: toNodeId(sourceId), to: toNodeId(samplerId) },
        )
        await expect
          .poll(() => feeder(local.page), { timeout: 15_000 })
          .toBe('newer source')

        // The refused prompt comes back; the newer connection stays.
        socket.releaseRejections()
        await expect
          .poll(() => livePromptTexts(local.page), { timeout: 15_000 })
          .toContain('older peer')
        await expect
          .poll(() => feeder(local.page), { timeout: 15_000 })
          .toBe('newer source')
        expect(await feeder(peer.page)).toBe('older peer')
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079#discussion_r5059230612
    // Naming the held deletion before the catch-up applied must not pair the
    // subgraph for it. The restored seed was renumbered on load, moved here
    // and edited by a peer, so only the reopen pairing still knows it is the
    // same prompt; any other pairing builds it a second time.
    test('a reloaded tab keeps its moved renumbered prompt single while a deletion is held', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(240000)
      const host = agentSubgraphHostDocFor(seed)
      addOlderAndRestoreSeed(host)
      const before = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
        at(REPLACEMENT_POS, 'older peer'),
      ]
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        const restored = await local.page.evaluate(
          ([x, y]) =>
            String(
              window.app!.canvas.graph!.nodes.find(
                (n) => n.pos[0] === x && n.pos[1] === y,
              )?.id,
            ),
          SECOND_POS,
        )
        expect(restored).not.toBe('12')
        const header = local.page.locator(
          `[data-node-id="${restored}"] .lg-node-header`,
        )
        await expect(header).toBeVisible()
        const box = (await header.boundingBox())!
        const [x, y] = [box.x + box.width / 2, box.y + box.height / 2]
        await local.page.mouse.move(x, y)
        await local.page.mouse.down()
        await local.page.mouse.move(x, y + 300, { steps: 10 })
        await local.page.mouse.up()
        const twinPos = async () =>
          (await prompts(local.page)).find(
            (p) => p.text === AGENT_SUBGRAPH_TWIN_TEXT,
          )?.pos
        await expect.poll(twinPos, { timeout: 15_000 }).not.toEqual(SECOND_POS)
        const moved = (await twinPos())!
        await deleteThenReloadOffline(local, socket, olderId)
        await expectEveryTab(
          [local],
          [
            at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
            at(moved, AGENT_SUBGRAPH_TWIN_TEXT),
          ],
        )

        // While the reloaded tab is away a peer edits the restored prompt.
        live.sockets[1].send(setText(host, 12, 'peer edit'))
        await expectEveryTab(
          [peer],
          [
            at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
            at(SECOND_POS, 'peer edit'),
            at(REPLACEMENT_POS, 'older peer'),
          ],
        )

        socket.rejectHumanBatches(1, { held: true })
        await reattach(local, socket)
        // One prompt takes the edit where this tab moved it; the deleted
        // prompt stays off the canvas while its resend is out.
        await expectEveryTab(
          [local],
          [at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT), at(moved, 'peer edit')],
        )

        // Settle after switching away from the stale draft. Only the original
        // should regain the refused prompt, alongside the peer's edit.
        await expect
          .poll(() => socket.heldRejectionCount(), { timeout: 30_000 })
          .toBe(1)
        const originalPath = await activeWorkflowPath(local.page)
        await runCommand(local.page, 'Comfy.DuplicateWorkflow')
        await expect
          .poll(() => openWorkflowCount(local.page), { timeout: 15_000 })
          .toBe(2)
        const copyPath = await activeWorkflowPath(local.page)
        expect(copyPath).not.toBe(originalPath)
        socket.releaseRejections()
        const edited = [AGENT_SUBGRAPH_INITIAL_TEXT, 'peer edit']
        await expectCopyUnchangedAfterRefusal(local.page, edited, copyPath)
        await runCommand(local.page, 'Workspace.PreviousOpenedWorkflow')
        await expect
          .poll(() => livePromptTexts(local.page), { timeout: 15_000 })
          .toEqual([...edited, 'older peer'].sort((a, b) => a.localeCompare(b)))
        await runCommand(local.page, 'Workspace.NextOpenedWorkflow')
        await expect
          .poll(() => livePromptTexts(local.page), { timeout: 15_000 })
          .toEqual(edited.sort((a, b) => a.localeCompare(b)))
      } finally {
        await live.close()
      }
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/25924
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26079
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26082#discussion_r5058972241
    // The reloaded tab saves again after the host's stale catch-up, while
    // its resent deletion is still unjudged. That save, the acknowledgement
    // after it, and a reopen or independent import of the save all keep the
    // deleted prompt gone, and a prompt a peer adds later arrives once.
    test('a save after a stale catch-up keeps a held deletion through a second reconnect', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(300000)
      const host = agentSubgraphHostDocFor(seed)
      addOlderAndRestoreSeed(host)
      const original = [
        at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
        at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
      ]
      const before = [...original, at(REPLACEMENT_POS, 'older peer')]
      const texts = [AGENT_SUBGRAPH_INITIAL_TEXT, AGENT_SUBGRAPH_TWIN_TEXT]
      const later = [1300, 1300]
      const finalTexts = [...texts, 'updated peer'].sort()
      const finalCanvas = [...original, at(later, 'updated peer')]
      const after = [...original, at(later, 'later peer')]
      const live = await openTwoTabs(browser, agentFlagEnabled, host)
      let saved: typeof seed
      try {
        await expectEveryTab(live.tabs, before)
        const [local, peer] = live.tabs
        const [socket] = live.sockets
        const held = await deleteThenReloadOffline(local, socket, olderId)
        await expectEveryTab([local], original)

        await reattach(local, socket)
        // The stale catch-up has landed and the resend is still unjudged.
        await expect
          .poll(() => socket.heldClientOps().map((op) => op.op_id), {
            timeout: 30_000,
          })
          .toContain(held)
        await expectEveryTab([local], original)
        expect(promptTexts(host.projection())).toEqual(
          [...texts, 'older peer'].sort(),
        )

        async function saveWorkflow(temporary: boolean) {
          const canvas = local.page.locator('#graph-canvas')
          await canvas.focus()
          await expect(canvas).toBeFocused()
          const save = local.page.waitForResponse(
            (response) =>
              response.request().method() === 'POST' &&
              /\/api\/userdata\/workflows(%2F|\/)/i.test(response.url()),
            { timeout: 15_000 },
          )
          await canvas.press('ControlOrMeta+s')
          if (temporary) {
            const dialog = local.page.getByRole('dialog')
            await expect(dialog).toBeVisible()
            await dialog.getByRole('textbox').press('Enter')
          }
          const response = await save
          expect(response.ok()).toBe(true)
          return response.request().postDataJSON() as typeof seed
        }

        // Name the temporary workflow while the deletion is unjudged.
        saved = await saveWorkflow(true)
        expect(promptTexts(saved)).toEqual(texts)
        await expectEveryTab([local], original)

        // The host acknowledges the resent deletion after the save; only the
        // peer's canvas changes on that.
        socket.releaseEveryHeldClientOp()
        await expectEveryTab([peer], original)
        expect(promptTexts(host.projection())).toEqual(texts)

        // A peer prompt sent after the acknowledgement reaches the local tab
        // only once that tab has processed everything before it, so the local
        // checks below are taken after the acknowledgement has settled.
        live.broadcast(host.apply([addPrompt(laterId, later, 'later peer')]))
        await expectEveryTab([local, peer], after)
        await expect
          .poll(() => draftPromptTexts(local.page), { timeout: 15_000 })
          .toContainEqual([...texts, 'later peer'].sort())
        expect((await draftPromptTexts(local.page)).flat()).not.toContain(
          'older peer',
        )

        // Only the peer sees this edit during the second outage. Wait for
        // catch-up on the local canvas before saving the named workflow.
        await socket.beginAgentOutage()
        live.sockets[1].send(setText(host, laterId, 'updated peer'))
        await expectEveryTab([peer], finalCanvas)
        await expectEveryTab([local], after)
        await reattach(local, socket)
        await expectEveryTab([local], finalCanvas)

        saved = await saveWorkflow(false)
        expect(promptTexts(saved)).toEqual(finalTexts)
      } finally {
        await live.close()
      }

      const reopened = await openTwoTabs(browser, agentFlagEnabled, host, saved)
      try {
        await expectEveryTab(reopened.tabs, finalCanvas)
      } finally {
        await reopened.close()
      }

      const independent = agentSubgraphHostDocFor(saved)
      const imported = await openTwoTabs(
        browser,
        agentFlagEnabled,
        independent,
        saved,
      )
      try {
        await expectEveryTab(imported.tabs, finalCanvas)
      } finally {
        await imported.close()
      }
    })

    test('dropping a nested definition preserves its sibling and local additions', async ({
      browser,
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
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host, saved)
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
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const saved = structuredClone(seed)
      const second = saved.definitions.subgraphs[0].nodes.find(
        (n) => n.id === 12,
      )!
      second.widgets_values = structuredClone(record(10).widgets_values)
      const host = agentSubgraphHostDocFor(saved)
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host, saved)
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
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = agentSubgraphHostDocFor(seed)
      // Load remaps sampler 11 to 13 and the first prompt 10 to 14.
      host.apply([addPrompt(14, REPLACEMENT_POS, 'peer')])
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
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
        browser,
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
        const fresh = await openTwoTabs(browser, agentFlagEnabled, host, saved)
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
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = hostWithPeerReplacement()
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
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
      browser,
      agentFlagEnabled,
    }) => {
      test.fail()
      test.setTimeout(60000)
      const fresh = await openTwoTabs(
        browser,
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
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = agentSubgraphHostDocFor(seed)
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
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
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const host = agentSubgraphHostDocFor(seed)
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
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
      browser,
      agentFlagEnabled,
    }) => {
      test.fail()
      test.setTimeout(90000)
      const host = agentSubgraphHostDocFor(seed)
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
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
    test('a peer link deletion removes the intended link after load renumbers it', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
      const saved = seedWithCollidingLinkId()
      const host = agentSubgraphHostDocFor(saved)
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host, saved)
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
  },
)
