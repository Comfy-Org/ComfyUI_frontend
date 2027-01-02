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

// The followed workflow wires link 9001 from node 1 to node 2. Before the
// configure repair replays that link, one endpoint (target node 2 or origin
// node 1) is deleted and its id is reused by a node of another type. A second
// workflow with the same ids and link id (wired 2 -> 1) stays open and
// untouched.
const WORKFLOW_ID = '0b7c6a2e-61f7-4d5e-9b0a-1638a0ad0001'
const THREAD_ID = '0b7c6a2e-61f7-4d5e-9b0a-1638a0ad0002'
const MESSAGE_ID = '0b7c6a2e-61f7-4d5e-9b0a-1638a0ad0003'
const LOCAL_ID = '11111111-1111-4111-8111-111111111638'
const PASS_TYPE = 'TestImagePass'
const SINK_TYPE = 'TestImageSink'
const MASK_TYPE = 'TestMaskPass'
const RELAY_TYPE = 'TestImageRelay'
const LINK_ID = 9001

function def(name: string, input: string, output: string | null): ComfyNodeDef {
  return {
    name,
    display_name: name,
    description: '',
    category: 'test',
    python_module: 'test',
    output_node: output === null,
    output: output === null ? [] : [output],
    output_is_list: output === null ? [] : [false],
    output_name: output === null ? [] : [output],
    input: { required: { image: [input, {}] } },
    input_order: { required: ['image'] },
  }
}

const slots: Record<string, { input: string; output: string | null }> = {
  [PASS_TYPE]: { input: 'IMAGE', output: 'IMAGE' },
  // Same input name and type as the deleted node, but another class.
  [SINK_TYPE]: { input: 'IMAGE', output: null },
  // Same input name as the deleted node, but an incompatible type.
  [MASK_TYPE]: { input: 'MASK', output: 'MASK' },
  // Same slot names and types as the deleted node, but another class.
  [RELAY_TYPE]: { input: 'IMAGE', output: 'IMAGE' },
}

const defs = Object.fromEntries(
  Object.entries(slots).map(([name, { input, output }]) => [
    name,
    def(name, input, output),
  ]),
)

const catalog: WidgetCatalog = {
  types: Object.fromEntries(
    Object.keys(defs).map((type) => [type, { widget_order: [] }]),
  ),
}

type ReuseType = typeof SINK_TYPE | typeof MASK_TYPE | typeof RELAY_TYPE

function node(id: number, title: string, x: number, type: string) {
  const { input, output } = slots[type]
  return {
    id,
    title,
    type,
    pos: [x, 0] as [number, number],
    size: [210, 60] as [number, number],
    flags: {},
    order: id - 1,
    mode: 0,
    inputs: [{ name: 'image', type: input, link: null as number | null }],
    outputs: (output === null ? [] : [output]).map((out) => ({
      name: out,
      type: out,
      links: [] as number[],
    })),
    properties: {},
    widgets_values: [],
  }
}

/** A two-node graph whose only link, LINK_ID, runs `from` -> `to`. */
function wired(prefix: string, from: 1 | 2, to: 1 | 2) {
  const nodes = [
    node(1, `${prefix} 1`, 0, PASS_TYPE),
    node(2, `${prefix} 2`, 400, PASS_TYPE),
  ]
  nodes[from - 1].outputs[0].links = [LINK_ID]
  nodes[to - 1].inputs[0].link = LINK_ID
  return {
    nodes,
    links: [[LINK_ID, from, 0, to, 0, 'IMAGE']],
    groups: [],
    config: {},
    extra: {},
    version: 0.4,
  }
}

const seed = wired('Shared', 1, 2) as unknown as WorkflowJSON

function localWorkflow(id: string): ComfyWorkflowJSON {
  return {
    ...(wired('Local', 2, 1) as unknown as ComfyWorkflowJSON),
    id,
    last_node_id: 2,
    last_link_id: LINK_ID,
  }
}

/** `saved` with node `id` deleted and its id reused by an unlinked `type` node. */
function withReused(
  saved: ComfyWorkflowJSON,
  id: 1 | 2,
  type: ReuseType,
): ComfyWorkflowJSON {
  const copy = structuredClone(saved)
  copy.links = []
  copy.nodes = copy.nodes.map((existing) => {
    if (String(existing.id) !== String(id)) {
      for (const input of existing.inputs ?? []) input.link = null
      for (const output of existing.outputs ?? []) output.links = []
      return existing
    }
    return {
      ...(node(id, `Reused ${id}`, 0, type) as unknown as typeof existing),
      pos: existing.pos,
    }
  })
  return copy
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

  /** Document links as `[id, origin, target]`. */
  links(): Array<[number, number, number]> {
    return this.doc.projection().links.map((raw) => {
      const [id, origin, , target] = raw as number[]
      return [id, origin, target]
    })
  }

  /** Document nodes as `[id, type]`. */
  nodes(): Array<[string, string]> {
    return this.doc
      .projection()
      .nodes.map((n): [string, string] => [String(n.id), n.type])
      .sort((a, b) => a[0].localeCompare(b[0]))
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
  const socket = await host.attach(page)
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
  return { context, page, socket }
}

async function bindShared(page: Page, host: SharedHost) {
  host.broadcast({
    type: 'agent_active_tab',
    data: { workflow_id: WORKFLOW_ID, name: 'Shared workflow' },
  })
  await expect(sharedTab(page)).toHaveAttribute('aria-selected', 'true')
  await Promise.all(host.sockets.map((socket) => socket.waitForSubscribe()))
  await expect.poll(() => graphLinks(page)).toEqual(FORWARD)
  // A real binding comes with a chat; a blank chat unbinds on return.
  const panel = new AgentPanel(page)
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

/** Opens the local copy in a new tab and returns the id it was loaded under. */
async function openLocal(page: Page, workflow: ComfyWorkflowJSON) {
  await page.evaluate(async (data) => {
    await window.app!.loadGraphData(data, true, true, 'Local copy')
  }, workflow)
  await expect(localTab(page)).toHaveAttribute('aria-selected', 'true')
  return String((await savedWorkflow(page)).id)
}

const localTab = (page: Page) => page.getByRole('tab', { name: /Local copy/ })
const sharedTab = (page: Page) =>
  page.getByRole('tab', { name: /Shared workflow/ })

async function select(tab: ReturnType<typeof localTab>) {
  await tab.click()
  await expect(tab).toHaveAttribute('aria-selected', 'true')
}

/** Deletes node 2 through the canvas: select it, press Delete. */
async function deleteNode2(page: Page) {
  const canvas = page.locator('#graph-canvas')
  // The panel covers the right of the canvas; fit both nodes into view first.
  await canvas.focus()
  await page.keyboard.press('Period')
  await page.locator('[data-node-id="2"] .lg-node-header').click()
  await canvas.focus()
  await page.keyboard.press('Delete')
  await expect(page.locator('[data-node-id="2"]')).toHaveCount(0)
}

type Wire = [number, string, number, string, number]
const FORWARD: Wire[] = [[LINK_ID, '1', 0, '2', 0]]
const REVERSED: Wire[] = [[LINK_ID, '2', 0, '1', 0]]

/** Live graph links as `[id, origin, originSlot, target, targetSlot]`. */
async function graphLinks(page: Page): Promise<Wire[]> {
  return page.evaluate(() =>
    [...window.app!.graph.links.values()].map(
      (link): [number, string, number, string, number] => [
        Number(link.id),
        String(link.origin_id),
        link.origin_slot,
        String(link.target_id),
        link.target_slot,
      ],
    ),
  )
}

/** A live node's class, its input's link and its output's links. */
async function liveNode(page: Page, id: 1 | 2) {
  return page.evaluate((id) => {
    const live = window.app!.graph.getNodeById(id)
    return live
      ? {
          type: live.type,
          input: live.inputs[0]?.link ?? null,
          output: live.outputs[0]?.links ?? [],
        }
      : null
  }, toNodeId(id))
}

const unwired = (type: string) => ({ type, input: null, output: [] })

/** The exported graph's links plus each node's slot bookkeeping. */
async function exported(page: Page) {
  const workflow = await savedWorkflow(page)
  return {
    links: (workflow.links ?? []).map((raw) =>
      Array.isArray(raw)
        ? raw.slice(0, 5).map(String)
        : [
            raw.id,
            raw.origin_id,
            raw.origin_slot,
            raw.target_id,
            raw.target_slot,
          ].map(String),
    ),
    nodes: workflow.nodes
      .map((n) => ({
        id: String(n.id),
        type: n.type,
        title: n.title,
        input: n.inputs?.[0]?.link ?? null,
        output: n.outputs?.[0]?.links ?? [],
      }))
      .sort((a, b) => a.id.localeCompare(b.id)),
  }
}

/** Rendered slot dots that show a connection, per node. */
async function cables(page: Page) {
  const read = async (id: string) => {
    const el = page.locator(`[data-node-id="${id}"]`)
    await expect(el).toBeVisible()
    return {
      in: await el.locator('.lg-slot--input.lg-slot--connected').count(),
      out: await el.locator('.lg-slot--output.lg-slot--connected').count(),
    }
  }
  return { '1': await read('1'), '2': await read('2') }
}

const REVERSED_CABLES = { '1': { in: 1, out: 0 }, '2': { in: 0, out: 1 } }
const NO_CABLES = { '1': { in: 0, out: 0 }, '2': { in: 0, out: 0 } }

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

/** The untouched local workflow alone on its own page, reloaded unchanged. */
async function localControl(browser: Browser, localId: string) {
  const tab = await openTab(browser, new SharedHost())
  try {
    expect(await openLocal(tab.page, localWorkflow(localId))).toBe(localId)
    await expect.poll(() => graphLinks(tab.page)).toEqual(REVERSED)
    const initial = await exported(tab.page)
    await reloadInPlace(tab.page, await savedWorkflow(tab.page))
    return {
      initial,
      reloaded: await exported(tab.page),
      links: await graphLinks(tab.page),
      cables: await cables(tab.page),
    }
  } finally {
    await tab.context.close()
  }
}

/** The local copy beside the followed one matches its own-page control. */
async function expectLocalUntouched(
  page: Page,
  control: Awaited<ReturnType<typeof localControl>>,
) {
  await select(localTab(page))
  await expect.poll(() => graphLinks(page)).toEqual(control.links)
  expect(await cables(page)).toEqual(control.cables)
  expect(await exported(page)).toEqual(control.initial)
  await reloadInPlace(page, await savedWorkflow(page))
  // A configure repair runs inside the awaited load, so no wait.
  expect(await graphLinks(page)).toEqual(control.links)
  expect(await cables(page)).toEqual(control.cables)
  expect(await exported(page)).toEqual(control.reloaded)
}

const reuseCases = [
  { end: 'target', id: 2, type: SINK_TYPE, why: 'same input name and type' },
  {
    end: 'target',
    id: 2,
    type: MASK_TYPE,
    why: 'same input name, incompatible type',
  },
  {
    end: 'origin',
    id: 1,
    type: RELAY_TYPE,
    why: 'same output name and type',
  },
  {
    end: 'origin',
    id: 1,
    type: MASK_TYPE,
    why: 'same output slot, incompatible type',
  },
] as const

test.describe(
  `Link ${LINK_ID} replay after an endpoint id is reused by another type`,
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

    for (const reuse of reuseCases) {
      test(`a reload that reuses ${reuse.end} node ${reuse.id} as ${reuse.type} (${reuse.why}) is not wired to the old link`, async ({
        browser,
      }) => {
        test.setTimeout(180_000)
        const host = new SharedHost()
        const tab = await openTab(browser, host)
        const { page } = tab
        try {
          await bindShared(page, host)
          const control = await localControl(browser, LOCAL_ID)
          expect(control.reloaded).toEqual(control.initial)
          expect(control.links).toEqual(REVERSED)
          expect(control.cables).toEqual(REVERSED_CABLES)
          expect(await openLocal(page, localWorkflow(LOCAL_ID))).toBe(LOCAL_ID)

          await test.step(`the followed workflow reloads with node ${reuse.id} reused as ${reuse.type}`, async () => {
            await select(sharedTab(page))
            await expect.poll(() => graphLinks(page)).toEqual(FORWARD)
            const saved = await savedWorkflow(page)
            await reloadInPlace(page, withReused(saved, reuse.id, reuse.type))
            await expect
              .poll(() => liveNode(page, reuse.id))
              .toEqual(unwired(reuse.type))
            // The document still says link 9001 runs between two TestImagePass nodes.
            expect(host.links()).toEqual([[LINK_ID, 1, 2]])
            expect(host.nodes()).toEqual([
              ['1', PASS_TYPE],
              ['2', PASS_TYPE],
            ])
            expect(await graphLinks(page)).toEqual([])
            expect(await cables(page)).toEqual(NO_CABLES)
            expect((await exported(page)).links).toEqual([])
            // The document link is still off the graph, so the follower says so.
            expect(await staleCause(page)).toBe('projection_failed')
          })

          await test.step('the untouched second workflow is unchanged, before and on its own reload', async () => {
            await expectLocalUntouched(page, control)
          })

          await test.step('returning to the followed workflow still leaves the reused node unwired', async () => {
            await select(sharedTab(page))
            await expect
              .poll(() => liveNode(page, reuse.id))
              .toEqual(unwired(reuse.type))
            expect(await graphLinks(page)).toEqual([])
            expect(await cables(page)).toEqual(NO_CABLES)
          })
        } finally {
          await tab.context.close()
        }
      })
    }

    test('deleting node 2 on the canvas, then reusing its id as another type, replays nothing', async ({
      browser,
    }) => {
      test.setTimeout(180_000)
      const host = new SharedHost()
      const tab = await openTab(browser, host)
      const { page } = tab
      try {
        await bindShared(page, host)
        const control = await localControl(browser, LOCAL_ID)
        expect(await openLocal(page, localWorkflow(LOCAL_ID))).toBe(LOCAL_ID)

        await test.step('deleting node 2 removes it and link 9001 from the document', async () => {
          await select(sharedTab(page))
          await deleteNode2(page)
          await expect.poll(() => host.links()).toEqual([])
          await expect.poll(() => host.nodes()).toEqual([['1', PASS_TYPE]])
          expect(await graphLinks(page)).toEqual([])
        })

        await test.step(`a reload that reuses id 2 as ${SINK_TYPE} stays unwired`, async () => {
          const saved = await savedWorkflow(page)
          const reused = withReused(saved, 2, SINK_TYPE)
          reused.nodes.push(node(2, 'Reused 2', 400, SINK_TYPE))
          await reloadInPlace(page, reused)
          await expect.poll(() => liveNode(page, 2)).toEqual(unwired(SINK_TYPE))
          expect(await graphLinks(page)).toEqual([])
          expect(host.links()).toEqual([])
          expect(await staleCause(page)).toBe('none')
        })

        await test.step('the untouched second workflow is unchanged, before and on its own reload', async () => {
          await expectLocalUntouched(page, control)
        })
      } finally {
        await tab.context.close()
      }
    })
  },
)
