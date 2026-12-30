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

// A second, unfollowed workflow reuses both endpoint IDs of the followed one.
const WORKFLOW_ID = '0b7c6a2e-61f7-4d5e-9b0a-1653a0ad0001'
const THREAD_ID = '0b7c6a2e-61f7-4d5e-9b0a-1653a0ad0002'
const MESSAGE_ID = '0b7c6a2e-61f7-4d5e-9b0a-1653a0ad0003'
const OTHER_ID = '11111111-1111-4111-8111-111111111653'
const SOURCE_TYPE = 'TestImageSource'
const SINK_TYPE = 'TestImageSink'
const SOURCE_ID = 1
const SINK_ID = 2
const LINK_ID = 9001
const SETTLE_TIMEOUT = 30_000
// Viewing another workflow may pause the follower; it must never read as a
// failed repair of the followed workflow.
const NOT_FAILED = /^(none|tab_inactive)$/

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
  'A reload repair stays on the followed workflow',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test('opening, reloading and switching to another workflow never replays the followed link into it', async ({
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
            'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25931#pullrequestreview-6473516720',
        },
      )
      const host = new SharedHost()
      const { context, page, socket } = await openTab(browser, host)
      try {
        host.broadcast({
          type: 'agent_active_tab',
          data: { workflow_id: WORKFLOW_ID, name: 'Shared workflow' },
        })
        const sharedTab = page.getByRole('tab', { name: /Shared workflow/ })
        await expect(sharedTab).toHaveAttribute('aria-selected', 'true')
        await socket.waitForSubscribe()
        const linked = { origin: String(SOURCE_ID), links: [String(SOURCE_ID)] }
        const unlinked = { origin: null, links: [] }
        await expect.poll(() => sinkState(page)).toEqual(linked)
        const panel = new AgentPanel(page)
        await panel.sendMessage('Keep this shared workflow open')
        await panel.expectUserMessages(['Keep this shared workflow open'])

        const savedShared = withoutLink(
          await page.evaluate(
            async () => (await window.app!.graphToPrompt()).workflow,
          ),
        )
        const other = structuredClone(savedShared)
        other.id = OTHER_ID
        other.nodes = other.nodes.map((node) => ({
          ...node,
          title: 'Other ' + node.id,
        }))
        const otherTab = page.getByRole('tab', { name: /Other workflow/ })
        const visibleGraph = () =>
          page.evaluate(async () => {
            const { id, nodes, links } = (await window.app!.graphToPrompt())
              .workflow
            return {
              id,
              titles: nodes.map((node) => [node.id, node.title]),
              links,
            }
          })
        const expectOtherUntouched = async () => {
          await expect(otherTab).toHaveAttribute('aria-selected', 'true')
          await expect(
            page.locator('[data-node-id]').filter({ hasText: 'Other 1' }),
          ).toBeVisible()
          expect(await sinkState(page)).toEqual(unlinked)
          expect(await visibleGraph()).toEqual({
            id: OTHER_ID,
            titles: expect.arrayContaining([
              [SOURCE_ID, 'Other 1'],
              [SINK_ID, 'Other 2'],
            ]),
            links: [],
          })
        }

        await test.step('opening the other workflow does not receive the followed link', async () => {
          await page.evaluate(async (data) => {
            await window.app!.loadGraphData(data, true, true, 'Other workflow')
          }, other)
          await expectOtherUntouched()
          expect(await staleCause(page)).toMatch(NOT_FAILED)
        })

        await test.step('reloading the other workflow in place leaves it alone', async () => {
          await reloadInPlace(page, other)
          await expectOtherUntouched()
          expect(await staleCause(page)).toMatch(NOT_FAILED)
        })

        await test.step('switching tabs away and back leaves the other workflow alone', async () => {
          await sharedTab.click()
          await expect(sharedTab).toHaveAttribute('aria-selected', 'true')
          // The followed workflow keeps its own live link throughout.
          expect(await sinkState(page)).toEqual(linked)
          expect(await staleCause(page)).toBe('none')
          await otherTab.click()
          await expectOtherUntouched()
          expect(await staleCause(page)).toMatch(NOT_FAILED)
        })

        await test.step('reloading the followed workflow in place restores its link once', async () => {
          await sharedTab.click()
          await expect(sharedTab).toHaveAttribute('aria-selected', 'true')
          await reloadInPlace(page, savedShared)
          await expect
            .poll(() => sinkState(page), { timeout: SETTLE_TIMEOUT })
            .toEqual(linked)
          expect(await staleCause(page)).toBe('none')
          await otherTab.click()
          await expectOtherUntouched()
          expect(host.sinkLinks()).toEqual([[LINK_ID, SOURCE_ID]])
        })
      } finally {
        await context.close()
      }
    })
  },
)
