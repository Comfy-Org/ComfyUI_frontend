import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  agentTest as test,
  bootAgentApp,
  mockAgentTurnApi,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Browser, Page } from '@playwright/test'
import { expect } from '@playwright/test'

// The followed workflow wires link 9001 from source node 1 into input `other`
// (slot 1) of mixer node 2. Source node 3 is unlinked. Each case reloads the
// followed workflow with node 2 replaced by a node of the SAME class whose slot
// identity differs, or whose target input is already occupied by a newer link.
// The document still names 9001 -> 2.other, so a configure repair may run; it
// must restore a genuine persisted endpoint and must never attach the stale
// link to an input that now holds another connection.
const WORKFLOW_ID = '0b7c6a2e-61f7-4d5e-9b0a-1641a0ad0001'
const THREAD_ID = '0b7c6a2e-61f7-4d5e-9b0a-1641a0ad0002'
const MESSAGE_ID = '0b7c6a2e-61f7-4d5e-9b0a-1641a0ad0003'
const SOURCE_TYPE = 'TestSameClassSource'
const MIX_TYPE = 'TestSameClassMix'
const LINK_ID = 9001
const NEWER_LINK_ID = 9002

const defs: Record<string, ComfyNodeDef> = {
  [SOURCE_TYPE]: {
    name: SOURCE_TYPE,
    display_name: SOURCE_TYPE,
    description: '',
    category: 'test',
    python_module: 'test',
    output_node: false,
    output: ['IMAGE', 'IMAGE'],
    output_is_list: [false, false],
    output_name: ['IMAGE', 'PREVIEW'],
    input: { required: {} },
    input_order: { required: [] },
  },
  [MIX_TYPE]: {
    name: MIX_TYPE,
    display_name: MIX_TYPE,
    description: '',
    category: 'test',
    python_module: 'test',
    output_node: true,
    output: [],
    output_is_list: [],
    output_name: [],
    input: { required: { image: ['IMAGE', {}], other: ['IMAGE', {}] } },
    input_order: { required: ['image', 'other'] },
  },
}

const catalog: WidgetCatalog = {
  types: Object.fromEntries(
    Object.keys(defs).map((type) => [type, { widget_order: [] }]),
  ),
}

type Input = { name: string; type: string; link: number | null }

function source(id: 1 | 3, x: number) {
  return {
    id,
    title: `Source ${id}`,
    type: SOURCE_TYPE,
    pos: [x, 0] as [number, number],
    size: [210, 60] as [number, number],
    flags: {},
    order: id - 1,
    mode: 0,
    inputs: [] as Input[],
    outputs: [
      { name: 'IMAGE', type: 'IMAGE', links: [] as number[] },
      { name: 'PREVIEW', type: 'IMAGE', links: [] as number[] },
    ],
    properties: {},
    widgets_values: [],
  }
}

function mix(inputs: Input[]) {
  return {
    id: 2,
    title: 'Mixer 2',
    type: MIX_TYPE,
    pos: [400, 0] as [number, number],
    size: [210, 80] as [number, number],
    flags: {},
    order: 1,
    mode: 0,
    inputs,
    outputs: [],
    properties: {},
    widgets_values: [],
  }
}

const input = (name: string, link: number | null = null): Input => ({
  name,
  type: 'IMAGE',
  link,
})

type Wire = [number, string, number, string, number]

/** A saved graph with node 2's inputs as given and the listed links. */
function graph(inputs: Input[], wires: Wire[]) {
  const nodes = [source(1, 0), mix(inputs), source(3, 0)]
  nodes[2].pos = [0, 200]
  for (const [id, origin, originSlot] of wires)
    nodes
      .find((n) => String(n.id) === origin)!
      .outputs[originSlot].links.push(id)
  return {
    nodes,
    links: wires.map(([id, o, os, t, ts]) => [
      id,
      Number(o),
      os,
      Number(t),
      ts,
      'IMAGE',
    ]),
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
    last_node_id: 3,
    last_link_id: Math.max(LINK_ID, ...wires.map(([id]) => id)),
  }
}

const DOC_WIRE: Wire = [LINK_ID, '1', 0, '2', 1]
const seed = graph(
  [input('image'), input('other', LINK_ID)],
  [DOC_WIRE],
) as unknown as WorkflowJSON

/** The followed workflow's saved JSON with node 2 replaced as described. */
function reopened(
  saved: ComfyWorkflowJSON,
  inputs: Input[],
  wires: Wire[],
): ComfyWorkflowJSON {
  return {
    ...(graph(inputs, wires) as unknown as ComfyWorkflowJSON),
    id: saved.id,
  }
}

class SharedHost {
  readonly doc = new HostDoc(WORKFLOW_ID, seed, catalog)
  readonly sockets: AgentFollowerHostSocket[] = []

  async attach(page: Page): Promise<AgentFollowerHostSocket> {
    const socket = new AgentFollowerHostSocket(
      page,
      WORKFLOW_ID,
      this.doc,
      'apply',
      (frame) => this.broadcast(frame),
    )
    this.sockets.push(socket)
    await socket.install()
    return socket
  }

  broadcast(frame: Parameters<AgentFollowerHostSocket['send']>[0]) {
    for (const socket of this.sockets) socket.send(frame)
  }

  /** Document links as `[id, origin, originSlot, target, targetSlot]`. */
  links(): Wire[] {
    return this.doc.projection().links.map((raw) => {
      const [id, origin, originSlot, target, targetSlot] = raw as number[]
      return [id, String(origin), originSlot, String(target), targetSlot]
    })
  }
}

async function openTab(browser: Browser, host: SharedHost) {
  const context = await browser.newContext({
    permissions: ['clipboard-read', 'clipboard-write'],
  })
  const page = await context.newPage()
  await page.addInitScript(() => {
    localStorage.setItem('Comfy.Agent.CrdtDebug.enabled', 'true')
    localStorage.setItem('Comfy.Agent.CrdtDevPanel.open', 'true')
  })
  await host.attach(page)
  await mockAgentTurnApi(page, {
    thread_id: THREAD_ID,
    message_id: MESSAGE_ID,
    workflow_id: WORKFLOW_ID,
  })
  await bootAgentApp(page, true, {
    features: { 'Comfy.Agent.CrdtDebug': true },
    objectInfo: defs,
    vueNodes: true,
  })
  await new AgentPanel(page).open()
  return { context, page }
}

const sharedTab = (page: Page) =>
  page.getByRole('tab', { name: /Shared workflow/ })

async function bindShared(pages: Page[], host: SharedHost) {
  host.broadcast({
    type: 'agent_active_tab',
    data: { workflow_id: WORKFLOW_ID, name: 'Shared workflow' },
  })
  for (const page of pages)
    await expect(sharedTab(page)).toHaveAttribute('aria-selected', 'true')
  await Promise.all(host.sockets.map((socket) => socket.waitForSubscribe()))
  for (const page of pages)
    await expect.poll(() => graphLinks(page)).toEqual([DOC_WIRE])
  // A real binding comes with a chat; a blank chat unbinds on return.
  const panel = new AgentPanel(pages[0])
  await panel.sendMessage('Keep this shared workflow open')
  await panel.expectUserMessages(['Keep this shared workflow open'])
}

async function reloadInPlace(page: Page, workflow: ComfyWorkflowJSON) {
  await page.evaluate(async (workflow) => {
    const app = window.app!
    const active = (app.extensionManager as WorkspaceStore).workflow
      .activeWorkflow
    if (!active) throw new Error('no active workflow to reload')
    await app.loadGraphData(workflow, true, true, active)
  }, workflow)
}

async function savedWorkflow(page: Page): Promise<ComfyWorkflowJSON> {
  return page.evaluate(async () => (await window.app!.graphToPrompt()).workflow)
}

/** Live graph links as `[id, origin, originSlot, target, targetSlot]`. */
async function graphLinks(page: Page): Promise<Wire[]> {
  return page.evaluate(() =>
    [...window.app!.graph.links.values()]
      .map((link): [number, string, number, string, number] => [
        Number(link.id),
        String(link.origin_id),
        link.origin_slot,
        String(link.target_id),
        link.target_slot,
      ])
      .sort((a, b) => a[0] - b[0]),
  )
}

/** Node 2's inputs as `[name, link]`, read from the live node. */
async function mixInputs(page: Page) {
  return page.evaluate(
    (id) =>
      (window.app!.graph.getNodeById(id)?.inputs ?? []).map(
        (slot): [string, number | null] => [slot.name, slot.link ?? null],
      ),
    toNodeId(2),
  )
}

/** The exported graph's links, as the saved file would carry them. */
async function exportedLinks(page: Page): Promise<Wire[]> {
  const workflow = await savedWorkflow(page)
  return (workflow.links ?? [])
    .map((raw): Wire => {
      const [id, o, os, t, ts] = Array.isArray(raw)
        ? raw
        : [
            raw.id,
            raw.origin_id,
            raw.origin_slot,
            raw.target_id,
            raw.target_slot,
          ]
      return [id, String(o), os, String(t), ts]
    })
    .sort((a, b) => a[0] - b[0])
}

/** Connected input dots rendered on node 2. */
async function connectedInputs(page: Page) {
  const el = page.locator('[data-node-id="2"]')
  await expect(el).toBeVisible()
  return el.locator('.lg-slot--input.lg-slot--connected').count()
}

async function staleCause(page: Page): Promise<string | undefined> {
  await page.evaluate(() => navigator.clipboard.writeText(''))
  await page.getByTestId('crdt-dev-panel-copy-report').click()
  let report = ''
  await expect
    .poll(async () => {
      report = await page.evaluate(() => navigator.clipboard.readText())
      return report.includes('**Stale cause:**')
    })
    .toBe(true)
  return /\*\*Stale cause:\*\* (\S+)/.exec(report)?.[1]
}

type Case = {
  name: string
  /** Node 2's inputs in the reopened graph. */
  inputs: Input[]
  /** Links the reopened graph carries. */
  wires: Wire[]
  /** Live links after the configure repair settles. */
  expected: Wire[]
  /** Node 2's inputs as `[name, link]` after the repair. */
  expectedInputs: Array<[string, number | null]>
}

const cases: Case[] = [
  {
    name: 'a genuine persisted endpoint (same class, same slots, unwired) is repaired',
    inputs: [input('image'), input('other')],
    wires: [],
    expected: [DOC_WIRE],
    expectedInputs: [
      ['image', null],
      ['other', LINK_ID],
    ],
  },
  {
    name: 'same class with reordered slots repairs into the named input, not the old index that is now occupied',
    inputs: [input('other'), input('image', NEWER_LINK_ID)],
    wires: [[NEWER_LINK_ID, '3', 0, '2', 1]],
    // Loading normalizes node 2's inputs back to the class's input order, so
    // the newer link ends on `image` (slot 0) and 9001 must land on `other`.
    expected: [
      [LINK_ID, '1', 0, '2', 1],
      [NEWER_LINK_ID, '3', 0, '2', 0],
    ],
    expectedInputs: [
      ['image', NEWER_LINK_ID],
      ['other', LINK_ID],
    ],
  },
  {
    name: 'same class whose target input is newly occupied by another link keeps that link',
    inputs: [input('image'), input('other', NEWER_LINK_ID)],
    wires: [[NEWER_LINK_ID, '3', 0, '2', 1]],
    expected: [[NEWER_LINK_ID, '3', 0, '2', 1]],
    expectedInputs: [
      ['image', null],
      ['other', NEWER_LINK_ID],
    ],
  },
  {
    // Loading keeps the class's own `other` input and appends the saved
    // `other_b`, which holds the newer link. 9001 may only use the free `other`.
    name: 'same class with an extra renamed input keeps the newer link there and repairs only the free class input',
    inputs: [input('image'), input('other_b', NEWER_LINK_ID)],
    wires: [[NEWER_LINK_ID, '3', 0, '2', 1]],
    expected: [
      [LINK_ID, '1', 0, '2', 1],
      [NEWER_LINK_ID, '3', 0, '2', 2],
    ],
    expectedInputs: [
      ['image', null],
      ['other', LINK_ID],
      ['other_b', NEWER_LINK_ID],
    ],
  },
  {
    name: 'same class whose target input is occupied by a different connection reusing the document link id keeps that connection',
    inputs: [input('image'), input('other', LINK_ID)],
    wires: [[LINK_ID, '3', 0, '2', 1]],
    expected: [[LINK_ID, '3', 0, '2', 1]],
    expectedInputs: [
      ['image', null],
      ['other', LINK_ID],
    ],
  },
  {
    name: 'same class whose target input is fed by another output of the same origin under the document link id keeps that connection',
    inputs: [input('image'), input('other', LINK_ID)],
    wires: [[LINK_ID, '1', 1, '2', 1]],
    expected: [[LINK_ID, '1', 1, '2', 1]],
    expectedInputs: [
      ['image', null],
      ['other', LINK_ID],
    ],
  },
]

test.describe(
  `Link ${LINK_ID} replay into a same-class replacement with changed slot identity`,
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.beforeEach(() => {
      test.info().annotations.push(
        {
          type: 'issue',
          description: 'https://linear.app/comfyorg/issue/FRONT-2682',
        },
        {
          type: 'regression',
          description:
            'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931',
        },
      )
    })

    for (const c of cases) {
      test(c.name, async ({ browser }) => {
        test.setTimeout(240_000)
        const host = new SharedHost()
        const a = await openTab(browser, host)
        const b = await openTab(browser, host)
        try {
          await bindShared([a.page, b.page], host)

          await test.step('tab A reopens the followed workflow with node 2 replaced', async () => {
            const saved = await savedWorkflow(a.page)
            await reloadInPlace(a.page, reopened(saved, c.inputs, c.wires))
            // A configure repair runs inside the awaited load.
            await expect.poll(() => graphLinks(a.page)).toEqual(c.expected)
            expect(await mixInputs(a.page)).toEqual(c.expectedInputs)
            expect(await exportedLinks(a.page)).toEqual(c.expected)
            expect(await connectedInputs(a.page)).toBe(
              c.expectedInputs.filter(([, link]) => link !== null).length,
            )
            // Keeping a live connection is not a failed repair.
            expect(await staleCause(a.page)).toBe('none')
          })

          await test.step('the document and tab B are unchanged by tab A reopening', async () => {
            expect(host.links()).toEqual([DOC_WIRE])
            await expect.poll(() => graphLinks(b.page)).toEqual([DOC_WIRE])
            expect(await mixInputs(b.page)).toEqual([
              ['image', null],
              ['other', LINK_ID],
            ])
          })

          await test.step('tab A reloading its own saved result changes nothing', async () => {
            await reloadInPlace(a.page, await savedWorkflow(a.page))
            expect(await graphLinks(a.page)).toEqual(c.expected)
            expect(await mixInputs(a.page)).toEqual(c.expectedInputs)
            expect(await exportedLinks(a.page)).toEqual(c.expected)
            expect(host.links()).toEqual([DOC_WIRE])
          })

          await test.step('tab B opening the same reopened graph settles the same way', async () => {
            const saved = await savedWorkflow(b.page)
            await reloadInPlace(b.page, reopened(saved, c.inputs, c.wires))
            await expect.poll(() => graphLinks(b.page)).toEqual(c.expected)
            expect(await mixInputs(b.page)).toEqual(c.expectedInputs)
            expect(host.links()).toEqual([DOC_WIRE])
            expect(await graphLinks(a.page)).toEqual(c.expected)
          })
        } finally {
          await a.context.close()
          await b.context.close()
        }
      })
    }
  },
)
