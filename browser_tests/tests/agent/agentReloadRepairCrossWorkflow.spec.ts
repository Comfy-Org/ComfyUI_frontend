import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'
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

// A second workflow reuses both endpoint IDs of the shared one.
const WORKFLOW_ID = '0b7c6a2e-61f7-4d5e-9b0a-1617a0ad0001'
const THREAD_ID = '0b7c6a2e-61f7-4d5e-9b0a-1617a0ad0002'
const MESSAGE_ID = '0b7c6a2e-61f7-4d5e-9b0a-1617a0ad0003'
const SOURCE_TYPE = 'TestImageSource'
const SINK_TYPE = 'TestImageSink'
const SOURCE_ID = 1
const SINK_ID = 2
const LINK_ID = 9001
const SETTLE_TIMEOUT = 30_000

const sourceDef: ComfyNodeDef = {
  name: SOURCE_TYPE,
  display_name: 'Test Image Source',
  description: '',
  category: 'test',
  python_module: 'test',
  output_node: false,
  output: ['IMAGE'],
  output_is_list: [false],
  output_name: ['IMAGE'],
  input: { required: {} },
  input_order: { required: [] },
}

const sinkDef: ComfyNodeDef = {
  ...sourceDef,
  name: SINK_TYPE,
  display_name: 'Test Image Sink',
  output: [],
  output_is_list: [],
  output_name: [],
  input: { required: { image: ['IMAGE', {}] } },
  input_order: { required: ['image'] },
}

const catalog: WidgetCatalog = {
  types: {
    [SOURCE_TYPE]: { widget_order: [] },
    [SINK_TYPE]: { widget_order: [] },
  },
}

const seed: WorkflowJSON = {
  nodes: [
    {
      id: SOURCE_ID,
      title: 'Shared source',
      type: SOURCE_TYPE,
      pos: [0, 0],
      size: [210, 60],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [LINK_ID] }],
      properties: {},
      widgets_values: [],
    },
    {
      id: SINK_ID,
      title: 'Shared sink',
      type: SINK_TYPE,
      pos: [400, 0],
      size: [210, 60],
      flags: {},
      order: 1,
      mode: 0,
      inputs: [{ name: 'image', type: 'IMAGE', link: LINK_ID }],
      outputs: [],
      properties: {},
      widgets_values: [],
    },
  ],
  links: [[LINK_ID, SOURCE_ID, 0, SINK_ID, 0, 'IMAGE']],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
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

  broadcast(frame: HostFrame | Parameters<AgentFollowerHostSocket['send']>[0]) {
    for (const socket of this.sockets) socket.send(frame)
  }

  /** Document links that end at the sink's input, as `[id, origin]` pairs. */
  sinkLinks(): Array<[number, number]> {
    return this.doc
      .projection()
      .links.flatMap((raw): Array<[number, number]> => {
        const [id, origin, , target] = raw as number[]
        return target === SINK_ID ? [[id, origin]] : []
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
  const socket = await host.attach(page)
  await mockAgentTurnApi(page, {
    thread_id: THREAD_ID,
    message_id: MESSAGE_ID,
    workflow_id: WORKFLOW_ID,
  })
  await bootAgentApp(page, true, {
    features: { 'Comfy.Agent.CrdtDebug': true },
    objectInfo: { [SOURCE_TYPE]: sourceDef, [SINK_TYPE]: sinkDef },
    vueNodes: true,
  })
  await new AgentPanel(page).open()
  return { context, page, socket }
}

function withoutLink(workflow: ComfyWorkflowJSON): ComfyWorkflowJSON {
  const copy = structuredClone(workflow)
  copy.links = (copy.links ?? []).filter((raw) =>
    Array.isArray(raw) ? raw[0] !== LINK_ID : raw.id !== LINK_ID,
  ) as typeof copy.links
  clearSlotReferences(copy)
  return copy
}

function clearSlotReferences(copy: ComfyWorkflowJSON) {
  for (const node of copy.nodes)
    for (const input of node.inputs ?? [])
      if (input.link === LINK_ID) input.link = null
  for (const node of copy.nodes)
    for (const output of node.outputs ?? [])
      output.links = (output.links ?? []).filter((id) => id !== LINK_ID)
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

async function failNextSourceConnect(page: Page) {
  await page.evaluate((sourceId) => {
    const node = window.app!.graph.getNodeById(sourceId)!
    let owner: object = node
    while (!Object.hasOwn(owner, 'connect'))
      owner = Object.getPrototypeOf(owner)
    const proto = owner as { connect: (...args: unknown[]) => unknown }
    const connect = proto.connect
    proto.connect = function (this: { id: unknown }, ...args: unknown[]) {
      if (String(this.id) === String(sourceId)) {
        proto.connect = connect
        throw new Error('Injected reload repair failure')
      }
      return connect.apply(this, args)
    }
  }, toNodeId(SOURCE_ID))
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

/** The sink input's origin and the origin of every live link into the sink. */
async function sinkState(page: Page) {
  return page.evaluate((sinkId) => {
    const graph = window.app!.graph
    const node = graph.getNodeById(sinkId)
    const links = [...graph.links.values()]
      .filter((link) => String(link.target_id) === String(sinkId))
      .map((link) => String(link.origin_id))
    const link = node?.getInputLink(0)
    return {
      origin: link ? String(link.origin_id) : null,
      links,
    }
  }, toNodeId(SINK_ID))
}

test.describe(
  'A reload repair recovers when another tab restores the missing endpoint',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test('repair stays in the shared workflow across retry and reopen', async ({
      browser,
    }) => {
      test.setTimeout(150_000)
      test.info().annotations.push(
        {
          type: 'issue',
          description: 'https://linear.app/comfyorg/issue/FRONT-2682',
        },
        {
          type: 'regression',
          description:
            'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#discussion_r5057958446',
        },
      )
      const host = new SharedHost()
      const a = await openTab(browser, host)
      const b = await openTab(browser, host)
      try {
        host.broadcast({
          type: 'agent_active_tab',
          data: { workflow_id: WORKFLOW_ID, name: 'Shared workflow' },
        })
        await Promise.all(
          [a, b].map((tab) =>
            expect(
              tab.page.getByRole('tab', { name: /Shared workflow/ }),
            ).toHaveAttribute('aria-selected', 'true'),
          ),
        )
        await Promise.all(
          host.sockets.map((socket) => socket.waitForSubscribe()),
        )
        const linked = { origin: String(SOURCE_ID), links: [String(SOURCE_ID)] }
        const bothSinks = () =>
          Promise.all([a, b].map((tab) => sinkState(tab.page)))
        await expect.poll(bothSinks).toEqual([linked, linked])
        // A real binding comes with a chat. Without one, returning to the tab
        // opens its blank chat, which unbinds the document by design.
        const panelA = new AgentPanel(a.page)
        await panelA.sendMessage('Keep this shared workflow open')
        await panelA.expectUserMessages(['Keep this shared workflow open'])

        // Each tab's own saved workflow, with the document link dropped.
        const [savedA, savedB] = await Promise.all(
          [a, b].map(async (tab) =>
            withoutLink(
              await tab.page.evaluate(
                async () => (await window.app!.graphToPrompt()).workflow,
              ),
            ),
          ),
        )

        await test.step('tab A fails to repair, and a retry without the source fails too', async () => {
          await failNextSourceConnect(a.page)
          await reloadInPlace(a.page, savedA)
          await expect
            .poll(() => staleCause(a.page), { timeout: SETTLE_TIMEOUT })
            .toBe('projection_failed')
          const missingSource = structuredClone(savedA)
          missingSource.nodes = missingSource.nodes.filter(
            (node) => String(node.id) !== String(SOURCE_ID),
          )
          await reloadInPlace(a.page, missingSource)
          expect(await sinkState(a.page)).toEqual({ origin: null, links: [] })
          expect(await staleCause(a.page)).toBe('projection_failed')
        })

        const unrelated = structuredClone(savedA)
        unrelated.id = '11111111-1111-4111-8111-111111111618'
        unrelated.nodes = unrelated.nodes.map((node) => ({
          ...node,
          title: 'Local ' + node.id,
        }))
        await a.page.evaluate(async (data) => {
          await window.app!.loadGraphData(data, true, true, 'Unrelated')
        }, unrelated)
        const localTab = a.page.getByRole('tab', { name: /Unrelated/ })
        const sharedTab = a.page.getByRole('tab', { name: /Shared workflow/ })
        const localGraph = () =>
          a.page.evaluate(async () => {
            const { id, nodes, links } = (await window.app!.graphToPrompt())
              .workflow
            return { id, nodes, links }
          })
        await expect(localTab).toHaveAttribute('aria-selected', 'true')
        const baseline = await localGraph()
        expect(baseline.id).toBe(unrelated.id)
        expect(baseline.links).toEqual([])
        expect(baseline.nodes).toHaveLength(2)
        expect(baseline.nodes.map((n) => [n.id, n.title])).toEqual(
          expect.arrayContaining([
            [SOURCE_ID, 'Local 1'],
            [SINK_ID, 'Local 2'],
          ]),
        )
        const checkLocal = async () => {
          await expect(localTab).toHaveAttribute('aria-selected', 'true')
          expect(await sinkState(a.page)).toEqual({ origin: null, links: [] })
          expect(await localGraph()).toEqual(baseline)
        }
        await checkLocal()

        await test.step('B restores the endpoint while A views reused IDs', async () => {
          await b.page.evaluate((id) => {
            window.app!.graph.getNodeById(id)!.title = 'Restored in B'
          }, toNodeId(SOURCE_ID))
          await expect
            .poll(
              () =>
                host.doc
                  .projection()
                  .nodes.find((node) => node.id === SOURCE_ID)?.title,
            )
            .toBe('Restored in B')
          await checkLocal()
          await reloadInPlace(a.page, unrelated)
          await checkLocal()
          await sharedTab.click()
          await expect(sharedTab).toHaveAttribute('aria-selected', 'true')
          expect(await staleCause(b.page)).toBe('none')
        })

        await test.step('both tabs reopen and each holds the link exactly once', async () => {
          await reloadInPlace(a.page, savedA)
          await reloadInPlace(b.page, savedB)
          await expect.soft
            .poll(bothSinks, { timeout: SETTLE_TIMEOUT })
            .toEqual([linked, linked])
          await expect.soft
            .poll(
              () => Promise.all([a, b].map((tab) => staleCause(tab.page))),
              { timeout: SETTLE_TIMEOUT },
            )
            .toEqual(['none', 'none'])
          const checkShared = async (page: Page, saved: ComfyWorkflowJSON) => {
            const graph = await page.evaluate(
              async () => (await window.app!.graphToPrompt()).workflow,
            )
            expect.soft(graph.id).toBe(saved.id)
            expect.soft(graph.nodes).toHaveLength(2)
            expect.soft(graph.nodes.map((n) => [n.id, n.title])).toEqual(
              expect.arrayContaining([
                [SOURCE_ID, 'Shared source'],
                [SINK_ID, 'Shared sink'],
              ]),
            )
          }
          await checkShared(a.page, savedA)
          await checkShared(b.page, savedB)
          await localTab.click()
          await checkLocal()
          await reloadInPlace(a.page, unrelated)
          await checkLocal()
          expect(host.sinkLinks()).toEqual([[LINK_ID, SOURCE_ID]])
        })
      } finally {
        await a.context.close()
        await b.context.close()
      }
    })
  },
)
