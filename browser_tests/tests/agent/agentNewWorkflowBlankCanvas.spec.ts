import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { DocResetFrame } from '@comfyorg/ingest-types'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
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
  AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDoc,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { TestIds } from '@e2e/fixtures/selectors'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { WorkspaceStore } from '@e2e/types/globals'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const ORIGINAL_NAME = 'original1619'
const BLANK_NAME = 'local1619'
const HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)
const INTERIOR_ID = String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID)
const SUBGRAPH_ID = subgraphWorkflow.definitions.subgraphs[0].id
const LEAVING_NODE_ID = 71
const AWAY_NODE_ID = 72
const LATE_NODE_ID = 73

/**
 * What the visible tab holds: its root node types, the subgraph definitions
 * its graph has registered, and the ones it would save.
 */
function tabContents(page: Page) {
  return page.evaluate(() => {
    const root = window.app!.rootGraph
    const saved = root.serialize()
    return {
      nodes: root.nodes.map((node) => node.type).sort(),
      definitions: [...root.subgraphs.keys()],
      savedDefinitions: (saved.definitions?.subgraphs ?? []).map((s) => s.id),
    }
  })
}

function rootTexts(page: Page, ids: number[]) {
  return page.evaluate(
    (ids) =>
      ids.map(
        (id) => window.app!.rootGraph.getNodeById(id)?.widgets?.[0]?.value,
      ),
    ids.map(toNodeId),
  )
}

/**
 * Saves each workflow under a fresh cloud id, as the server does, so a saved
 * blank tab is never listed under the followed workflow's id.
 */
async function persistUnderDistinctIds(
  page: Page,
  host: ReturnType<typeof agentSubgraphHostDoc>,
  bodies = new Map<string, string>(),
) {
  const ids = new Map<string, string>()
  await page.route('**/api/userdata?*', (route) => {
    const url = new URL(route.request().url())
    if (
      route.request().method() !== 'GET' ||
      url.searchParams.get('dir') !== 'workflows'
    )
      return route.fallback()
    return route.fulfill({
      json: [...bodies].map(([path, body]) => ({
        path: path.slice('workflows/'.length),
        modified: Date.now(),
        size: body.length,
      })),
    })
  })
  await page.route('**/api/userdata/*', (route) => {
    const request = route.request()
    const path = decodeURIComponent(
      new URL(request.url()).pathname.split('/userdata/')[1],
    )
    if (!path.startsWith('workflows/')) return route.fallback()
    if (request.method() === 'GET') {
      // Reopen the followed workflow from the host, including any human
      // edits that were incorrectly routed there while its tab was closed.
      if (path === `workflows/${ORIGINAL_NAME}.json`)
        return route.fulfill({ json: host.projection() })
      const body = bodies.get(path)
      if (body === undefined) return route.fallback()
      return route.fulfill({ contentType: 'application/json', body })
    }
    if (request.method() !== 'POST') return route.fallback()
    const name = path.slice('workflows/'.length, -'.json'.length)
    if (!ids.has(name))
      ids.set(
        name,
        name === ORIGINAL_NAME
          ? AGENT_SUBGRAPH_WORKFLOW_ID
          : `16180000-0000-4000-8000-00000000000${ids.size + 1}`,
      )
    const body = request.postData() ?? '{}'
    bodies.set(path, body)
    return route.fulfill({
      json: { path, modified: Date.now(), size: body.length },
    })
  })
  await page.route(/\/api\/workflows(?:\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        data: Array.from(ids, ([name, id]) => ({
          name,
          id,
          created_at: '2026-09-01T00:00:00Z',
          updated_at: '2026-09-01T00:00:00Z',
          created_by: 'test-user-e2e',
          latest_version: 1,
        })),
        pagination: {
          has_more: false,
          limit: 100,
          offset: 0,
          total: ids.size,
        },
      },
    }),
  )
}

type Persist = (
  page: Page,
  host: ReturnType<typeof agentSubgraphHostDoc>,
) => Promise<void>

/**
 * Boots the app with the Agent following the subgraph workflow in the first
 * tab and one confirmed agent edit applied inside it.
 */
async function followSubgraphWorkflow(
  page: Page,
  agentFlagEnabled: boolean,
  persist: Persist = (page) =>
    mockWorkflowPersistence(page, AGENT_SUBGRAPH_WORKFLOW_ID),
  humanOps: 'hold' | 'apply' = 'hold',
) {
  const host = agentSubgraphHostDoc()
  const socket = new AgentFollowerHostSocket(
    page,
    AGENT_SUBGRAPH_WORKFLOW_ID,
    host,
    humanOps,
  )
  await socket.install()
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    onboardingCompleted: true,
    settings: { 'Comfy.VueNodes.Enabled': true },
    objectInfo: agentSubgraphNodeDefs,
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        message_id: '25406300-0000-4000-8000-000000001615',
        thread_id: '25406300-0000-4000-8000-000000011615',
        workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
      })
      await persist(page, host)
    },
  })
  await loadSeedIntoActiveTab(page, subgraphWorkflow)
  const panel = new AgentPanel(page)
  await panel.open()
  await panel.sendMessage('Edit inside the subgraph')
  await socket.waitForSubscribe()
  const nodes = new VueNodeHelpers(page)
  await expect(nodes.getNodeLocator(HOST_ID)).toBeVisible()

  await test.step('the followed workflow applies an agent edit', async () => {
    await nodes.enterSubgraph(HOST_ID)
    socket.send(
      host.apply([
        {
          op: 'set_widget',
          node_id: Number(INTERIOR_ID),
          widget: 'text',
          inner_widget: 'text',
          value: 'confirmed inside',
          path: [HOST_ID, INTERIOR_ID],
        },
      ]),
    )
    await expect
      .poll(() =>
        page.evaluate(
          (id) =>
            window.app!.canvas.graph!.getNodeById(id)?.widgets?.[0]?.value,
          toNodeId(INTERIOR_ID),
        ),
      )
      .toBe('confirmed inside')
  })

  return { host, socket, nodes }
}

function addNode(
  host: ReturnType<typeof agentSubgraphHostDoc>,
  id: number,
  text: string,
) {
  return host.apply([
    {
      op: 'add_node',
      node_id: id,
      class_type: 'CLIPTextEncode',
      pos: [900, 100 + id * 3],
      node: {
        id,
        type: 'CLIPTextEncode',
        pos: [900, 100 + id * 3],
        size: [400, 200],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [
          { name: 'clip', type: 'CLIP', link: null },
          {
            name: 'text',
            type: 'STRING',
            widget: { name: 'text' },
            link: null,
          },
        ],
        outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING', links: [] }],
        properties: {},
        widgets_values: [text],
      },
    },
  ])
}

function activeIdentity(page: Page) {
  return page.evaluate(() => {
    const store = (window.app!.extensionManager as WorkspaceStore).workflow
    const active = store.activeWorkflow
    return {
      path: active?.path ?? null,
      temporary: active?.isTemporary ?? null,
    }
  })
}

async function holdOriginalSave(page: Page, failFirst: boolean) {
  let attempts = 0
  let release!: () => void
  const released = new Promise<void>((resolve) => (release = resolve))
  let held!: () => void
  const holding = new Promise<void>((resolve) => (held = resolve))
  await page.route('**/api/userdata/*', async (route) => {
    const request = route.request()
    const path = decodeURIComponent(
      new URL(request.url()).pathname.split('/userdata/')[1],
    )
    if (
      request.method() !== 'POST' ||
      path !== `workflows/${ORIGINAL_NAME}.json`
    )
      return route.fallback()
    attempts++
    if (failFirst && attempts === 1)
      return route.fulfill({ status: 500, json: { error: 'synthetic' } })
    held()
    await released
    return route.fallback()
  })
  return { holding, release, attempts: () => attempts }
}

const BLANK = { nodes: [], definitions: [], savedDefinitions: [] }

function closedSaveSettled(page: Page, path: string) {
  return page.evaluate((path) => {
    const store = (window.app!.extensionManager as WorkspaceStore).workflow
    const workflow = store.getWorkflowByPath(path)
    return Boolean(
      workflow?.isPersisted && !workflow.isModified && !store.isBusy,
    )
  }, path)
}

async function saveTab(
  page: Page,
  topbar: Topbar,
  index: number,
  name: string,
) {
  await topbar.getTab(index).click()
  await expect(topbar.getTab(index).and(topbar.getActiveTab())).toBeVisible()
  const saved = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      decodeURIComponent(request.url()).includes(
        `/userdata/workflows/${name}.json`,
      ),
  )
  await topbar.saveWorkflow(name)
  const body = (await saved).postDataJSON()
  await expect(topbar.getActiveTab()).toContainText(name)
  return body as {
    nodes: Array<{ id: number; type: string; widgets_values?: unknown[] }>
    links?: unknown[]
    definitions?: { subgraphs?: Array<{ id: string }> }
  }
}

async function showTab(topbar: Topbar, name: string) {
  await topbar.getWorkflowTab(name).click()
  await expect(
    topbar.getWorkflowTab(name).and(topbar.getActiveTab()),
  ).toBeVisible()
}

async function saveBlankTab(page: Page, topbar: Topbar, index: number) {
  const data = await saveTab(page, topbar, index, `blank1617-${index}`)
  expect(data.nodes).toEqual([])
  expect(data.links ?? []).toEqual([])
  expect(data.definitions?.subgraphs ?? []).toEqual([])
  await expect.poll(() => tabContents(page)).toEqual(BLANK)
}

async function expectFollowedTab(
  page: Page,
  topbar: Topbar,
  edits: Record<number, string>,
) {
  const ids = Object.keys(edits).map(Number)
  await topbar.getTab(0).click()
  await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
  await expect.poll(() => rootTexts(page, ids)).toEqual(Object.values(edits))
  await expect
    .poll(() => tabContents(page))
    .toEqual({
      nodes: [...ids.map(() => 'CLIPTextEncode'), SUBGRAPH_ID].sort(),
      definitions: [SUBGRAPH_ID],
      savedDefinitions: [SUBGRAPH_ID],
    })
}

/** Shows a blank tab, delivers `frame` while it is shown, and checks it stays empty. */
async function expectBlankTab(
  page: Page,
  topbar: Topbar,
  socket: AgentFollowerHostSocket,
  frame: Parameters<AgentFollowerHostSocket['send']>[0],
  index: number,
) {
  await topbar.getTab(index).click()
  await expect(topbar.getTab(index).and(topbar.getActiveTab())).toBeVisible()
  socket.send(frame)
  await socket.waitForDelivery()
  await expect
    .poll(() => tabContents(page), { message: `blank tab ${index}` })
    .toEqual(BLANK)
}

const SAME_ID = 1

/** Follows the subgraph workflow with an agent node `SAME_ID` on its saved root. */
async function followWithSameIdNode(
  page: Page,
  agentFlagEnabled: boolean,
  bodies: Map<string, string>,
) {
  const followed = await followSubgraphWorkflow(
    page,
    agentFlagEnabled,
    (page, host) => persistUnderDistinctIds(page, host, bodies),
    'apply',
  )
  const { host, socket } = followed
  const topbar = new Topbar(page)
  await page.getByTestId(TestIds.breadcrumb.back).click()
  socket.send(addNode(host, SAME_ID, 'agent original'))
  await socket.waitForDelivery()
  await expect
    .poll(() => rootTexts(page, [SAME_ID]))
    .toEqual(['agent original'])
  await saveTab(page, topbar, 0, ORIGINAL_NAME)
  const docText = () => {
    const values = host
      .projection()
      .nodes.find((node) => Number(node.id) === SAME_ID)?.widgets_values
    return Array.isArray(values) ? values[0] : undefined
  }
  return { ...followed, topbar, docText }
}

/**
 * Opens New Workflow and holds it after the new tab's graph is on the canvas
 * but before it becomes the active workflow, while the Agent binding still
 * reads as active.
 */
async function holdNewWorkflowBeforeAdoption(page: Page, topbar: Topbar) {
  await page.evaluate(() => {
    const w = window as unknown as Record<string, unknown>
    w.__holdAdoption = new Promise<void>((r) => (w.__releaseAdoption = r))
    window.app!.registerExtension({
      name: 'e2e.holdNewWorkflowAdoption',
      async afterConfigureGraph() {
        const hold = w.__holdAdoption as Promise<void> | null
        if (!hold) return
        w.__holdAdoption = null
        w.__heldAdoption = true
        await hold
      },
    })
  })
  await topbar.newWorkflowButton.click()
  await page.waitForFunction(
    () => (window as unknown as Record<string, unknown>).__heldAdoption,
  )
  await expect
    .poll(() =>
      page.evaluate(() => ({
        active: (window.app!.extensionManager as WorkspaceStore).workflow
          .activeWorkflow?.path,
        nodes: window.app!.rootGraph.nodes.length,
      })),
    )
    .toEqual({ active: `workflows/${ORIGINAL_NAME}.json`, nodes: 0 })
  return async () => {
    await page.evaluate(() =>
      (
        (window as unknown as Record<string, unknown>)
          .__releaseAdoption as () => void
      )(),
    )
    await expect(topbar.tabs).toHaveCount(2)
    await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
  }
}

function addTextNode(page: Page, presetId?: number) {
  return page.evaluate(
    (presetId) => {
      const node = window.LiteGraph!.createNode('CLIPTextEncode')!
      if (presetId !== undefined) node.id = presetId
      node.pos = [300, 300]
      window.app!.rootGraph.add(node)
      return Number(node.id)
    },
    presetId === undefined ? undefined : toNodeId(presetId),
  )
}

const HELD_TEXT = 'sent during adoption'

/** Root nodes on the visible canvas whose first widget reads `text`. */
function nodesWithText(page: Page, text: string) {
  return page.evaluate(
    (text) =>
      window
        .app!.rootGraph.nodes.filter(
          (node) => node.widgets?.[0]?.value === text,
        )
        .map((node) => Number(node.id)),
    text,
  )
}

/**
 * Drops the followed workflow's retained graph while it is in the
 * background, so returning to it reloads the tab: the workflow becomes
 * active before it adopts its new graph. With a retained graph the graph is
 * presented first and the workflow is activated second.
 */
function releaseRetainedGraph(page: Page, path: string) {
  return page.evaluate((path) => {
    const store = (window.app!.extensionManager as WorkspaceStore).workflow
    const workflow = store.getWorkflowByPath(path) as unknown as {
      releaseGraph(): void
    }
    workflow.releaseGraph()
  }, path)
}

type ReturnOrder = 'graph ready first' | 'workflow active first'
type AwayControl = 'none' | 'disconnect' | 'lineage reset'
type AwayContext = {
  socket: AgentFollowerHostSocket
  hosts: { current: ReturnType<typeof agentSubgraphHostDoc> }
}

const ORIGINAL_PATH = `workflows/${ORIGINAL_NAME}.json`

/** Ways the followed workflow's host changes while its tab is in the background. */
const AWAY_CONTROLS: Record<AwayControl, (ctx: AwayContext) => Promise<void>> =
  {
    none: async () => {},
    // The socket drops and reconnects; returning resubscribes from the
    // follower's state vector, which already holds the edit.
    disconnect: async ({ socket }) => {
      const connections = socket.connectionCount()
      await socket.disconnect()
      await expect
        .poll(() => socket.connectionCount(), { timeout: 15000 })
        .toBeGreaterThan(connections)
    },
    // The host starts a new lineage that already contains the edit; the
    // collected frame must not be applied on top of the reseeded document.
    'lineage reset': async ({ socket, hosts }) => {
      hosts.current = agentSubgraphHostDocFor(hosts.current.projection(), {
        lineageSeq: 2,
      })
      socket.addWorkflow(AGENT_SUBGRAPH_WORKFLOW_ID, hosts.current)
      socket.send({
        type: 'doc_reset',
        data: {
          v: 1,
          workflow_id: AGENT_SUBGRAPH_WORKFLOW_ID,
          seq: 1,
          lineage_seq: 2,
          actor: 'system:mint',
        },
      } satisfies DocResetFrame)
      await socket.waitForDelivery()
    },
  }

const PREPARE_RETURN: Record<ReturnOrder, (page: Page) => Promise<void>> = {
  'graph ready first': async () => {},
  'workflow active first': (page) => releaseRetainedGraph(page, ORIGINAL_PATH),
}

const HELD_EDIT_CASES = (
  [
    ['graph ready first', 'none'],
    ['workflow active first', 'none'],
    ['graph ready first', 'lineage reset'],
    ['workflow active first', 'lineage reset'],
    ['graph ready first', 'disconnect'],
    ['workflow active first', 'disconnect'],
  ] as Array<[ReturnOrder, AwayControl]>
).map(([order, control]) => ({
  order,
  control,
  title:
    `shows an edit received before New Workflow adoption once on return, ${order}` +
    (control === 'none' ? '' : `, after a ${control} while away`),
}))

/** Returns to the followed tab, checks the held edit is there once, then leaves again. */
async function returnAndExpectHeldEditOnce(
  page: Page,
  topbar: Topbar,
  nodes: VueNodeHelpers,
  visit: string,
) {
  await test.step(`the ${visit} return shows the edit once`, async () => {
    await showTab(topbar, ORIGINAL_NAME)
    await expect
      .poll(() => nodesWithText(page, HELD_TEXT))
      .toEqual([AWAY_NODE_ID])
    await expect(nodes.getNodeLocator(String(AWAY_NODE_ID))).toHaveCount(1)
    await expect
      .poll(() => rootTexts(page, [SAME_ID, AWAY_NODE_ID]))
      .toEqual(['agent original', HELD_TEXT])
    expect(await activeIdentity(page)).toEqual({
      path: ORIGINAL_PATH,
      temporary: false,
    })
  })

  await test.step(`the new tab stays blank after the ${visit} return`, async () => {
    await topbar.getTab(1).click()
    await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
    await expect.poll(() => tabContents(page)).toEqual(BLANK)
  })
}

test.describe(
  'Agent New Workflow after following a workflow',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096
    test('isolates local edits in a new tab after both workflows reopen', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const bodies = new Map<string, string>()
      const { host, socket, nodes } = await followSubgraphWorkflow(
        page,
        agentFlagEnabled,
        (page, host) => persistUnderDistinctIds(page, host, bodies),
        'apply',
      )
      const topbar = new Topbar(page)
      const originalSave = await saveTab(page, topbar, 0, ORIGINAL_NAME)
      expect(originalSave.nodes.map((node) => node.type)).toEqual([SUBGRAPH_ID])
      expect(originalSave.definitions?.subgraphs?.map((s) => s.id)).toEqual([
        SUBGRAPH_ID,
      ])
      // Reopening uses the live host projection, so check the stored bytes separately.
      const originalPath = `workflows/${ORIGINAL_NAME}.json`
      const stored = bodies.get(originalPath)
      expect(JSON.parse(stored ?? 'null')).toEqual(originalSave)
      await topbar.newWorkflowButton.click()
      await topbar.closeWorkflowTab(ORIGINAL_NAME)
      await expect(topbar.tabs).toHaveCount(1)
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
      await expect.poll(() => tabContents(page)).toEqual(BLANK)
      const id = await page.evaluate(() => {
        const node = window.LiteGraph!.createNode('CLIPTextEncode')!
        node.pos = [300, 300]
        window.app!.rootGraph.add(node)
        return String(node.id)
      })
      const text = nodes.getNodeLocator(id).locator('textarea').first()
      await text.fill('only local')
      await text.blur()
      socket.send(addNode(host, AWAY_NODE_ID, 'only original'))
      await socket.waitForDelivery()
      const local = await saveTab(page, topbar, 0, BLANK_NAME)
      expect(local.definitions?.subgraphs ?? []).toEqual([])
      expect(local.nodes.map((n) => n.widgets_values?.[0])).toEqual([
        'only local',
      ])
      await page.evaluate(async (path) => {
        const store = (window.app!.extensionManager as WorkspaceStore).workflow
        await store.syncWorkflows()
        const original = store.getWorkflowByPath(path)
        if (!original) throw new Error('Saved original missing')
        await store.openWorkflow(original)
      }, originalPath)
      await showTab(topbar, ORIGINAL_NAME)
      await expect
        .poll(() => rootTexts(page, [AWAY_NODE_ID]))
        .toEqual(['only original'])
      await expect.poll(() => nodes.getNodeCount()).toBe(2)
      await showTab(topbar, BLANK_NAME)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(topbar.tabs).toHaveCount(2, { timeout: 30000 })
      await showTab(topbar, BLANK_NAME)
      await expect(text).toHaveValue('only local')
      await expect
        .poll(() => tabContents(page))
        .toEqual({ ...BLANK, nodes: ['CLIPTextEncode'] })
      await showTab(topbar, ORIGINAL_NAME)
      await expect
        .poll(() => rootTexts(page, [AWAY_NODE_ID]))
        .toEqual(['only original'])
      await expect
        .poll(() => tabContents(page))
        .toEqual({
          nodes: ['CLIPTextEncode', SUBGRAPH_ID].sort(),
          definitions: [SUBGRAPH_ID],
          savedDefinitions: [SUBGRAPH_ID],
        })
      expect(bodies.get(originalPath)).toBe(stored)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096
    test('keeps a restored blank tab clear across two reconnects with a pending background node', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, socket, nodes } = await followSubgraphWorkflow(
        page,
        agentFlagEnabled,
        persistUnderDistinctIds,
      )
      const topbar = new Topbar(page)
      await saveTab(page, topbar, 0, ORIGINAL_NAME)
      const pending = addNode(host, AWAY_NODE_ID, 'background only')
      await topbar.newWorkflowButton.click()
      await expect(topbar.tabs).toHaveCount(2)
      await saveBlankTab(page, topbar, 1)
      const blank = 'blank1617-1'
      const expectEmpty = async () => {
        await expect(topbar.getActiveTab()).toContainText(blank)
        await expect.poll(() => tabContents(page)).toEqual(BLANK)
        await expect.poll(() => nodes.getNodeCount()).toBe(0)
      }

      const beforeReload = socket.connectionCount()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(topbar.tabs).toHaveCount(2, { timeout: 30000 })
      await expectEmpty()
      await expect
        .poll(() => socket.connectionCount())
        .toBeGreaterThan(beforeReload)
      const reconnectAndReplay = async () => {
        const before = socket.connectionCount()
        await socket.disconnect()
        await expect
          .poll(() => socket.connectionCount(), { timeout: 15000 })
          .toBeGreaterThan(before)
        const received = await page.evaluate(
          () => window.__agentFramesReceived ?? 0,
        )
        socket.send(pending)
        await page.waitForFunction(
          (before) => (window.__agentFramesReceived ?? 0) > before,
          received,
        )
        await expectEmpty()
      }
      await reconnectAndReplay()
      await reconnectAndReplay()
      await showTab(topbar, ORIGINAL_NAME)
      await expectFollowedTab(page, topbar, {
        [AWAY_NODE_ID]: 'background only',
      })
      await showTab(topbar, blank)
      await expectEmpty()
    })

    // A followed workflow's document must never be projected onto the blank
    // tab New Workflow opens, while edits the agent makes in the meantime
    // still reach the followed workflow when the user returns to it.
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26050#discussion_r5059561033
    test('keeps the blank tab empty and catches the followed workflow up on return', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const { host, socket, nodes } = await followSubgraphWorkflow(
        page,
        agentFlagEnabled,
      )

      const topbar = new Topbar(page)

      await test.step('user opens New Workflow while the agent keeps editing', async () => {
        const leaving = addNode(host, LEAVING_NODE_ID, 'sent while leaving')
        await topbar.newWorkflowButton.click()
        socket.send(leaving)
        await expect(topbar.tabs).toHaveCount(2)
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        socket.send(addNode(host, AWAY_NODE_ID, 'sent while away'))
        await socket.waitForDelivery()
        await expect.poll(() => tabContents(page)).toEqual(BLANK)
      })

      await test.step('the followed workflow catches up on return', async () => {
        await topbar.getTab(0).click()
        await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
        await expect
          .poll(() => rootTexts(page, [LEAVING_NODE_ID, AWAY_NODE_ID]))
          .toEqual(['sent while leaving', 'sent while away'])
        await expect
          .poll(() => tabContents(page))
          .toEqual({
            nodes: ['CLIPTextEncode', 'CLIPTextEncode', SUBGRAPH_ID].sort(),
            definitions: [SUBGRAPH_ID],
            savedDefinitions: [SUBGRAPH_ID],
          })
      })

      await test.step('the blank tab still holds nothing from it', async () => {
        await topbar.getTab(1).click()
        await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
        await expect.poll(() => nodes.getNodeCount()).toBe(0)
        socket.send(addNode(host, LATE_NODE_ID, 'sent after the return'))
        await socket.waitForDelivery()
        expect(await tabContents(page)).toEqual(BLANK)
      })
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096
    test('keeps two rapidly opened blank tabs empty across a delayed edit', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, socket } = await followSubgraphWorkflow(
        page,
        agentFlagEnabled,
        persistUnderDistinctIds,
      )
      const topbar = new Topbar(page)

      await test.step('a held edit arrives after two New Workflow clicks', async () => {
        const delayed = addNode(host, AWAY_NODE_ID, 'sent while away')
        await topbar.newWorkflowButton.click()
        await topbar.newWorkflowButton.click()
        await expect(topbar.tabs).toHaveCount(3)
        await expect(topbar.getTab(2).and(topbar.getActiveTab())).toBeVisible()
        socket.send(delayed)
        await socket.waitForDelivery()
        await expect.poll(() => tabContents(page)).toEqual(BLANK)
      })

      await test.step('each blank tab saves empty under its own name', async () => {
        await saveBlankTab(page, topbar, 2)
        await saveBlankTab(page, topbar, 1)
      })

      await test.step('cycling through every tab leaves the blank tabs empty', async () => {
        await expectFollowedTab(page, topbar, {
          [AWAY_NODE_ID]: 'sent while away',
        })
        await expectBlankTab(
          page,
          topbar,
          socket,
          addNode(host, LATE_NODE_ID, 'late 1'),
          1,
        )
        await expectBlankTab(
          page,
          topbar,
          socket,
          addNode(host, LATE_NODE_ID + 1, 'late 2'),
          2,
        )
        await expectFollowedTab(page, topbar, {
          [AWAY_NODE_ID]: 'sent while away',
          [LATE_NODE_ID]: 'late 1',
          [LATE_NODE_ID + 1]: 'late 2',
        })
      })
    })

    const lateSaves = [
      {
        label: 'retried',
        failFirst: true,
        attempts: 2,
        before: async (
          topbar: Topbar,
          save: Awaited<ReturnType<typeof holdOriginalSave>>,
          bodies: Map<string, string>,
        ) => {
          await test.step('the first save fails', async () => {
            await topbar.submitSaveDialog(ORIGINAL_NAME)
            await expect.poll(() => save.attempts()).toBe(1)
            expect(bodies.has(`workflows/${ORIGINAL_NAME}.json`)).toBe(false)
          })
        },
      },
      {
        label: 'single',
        failFirst: false,
        attempts: 1,
        before: async () => {},
      },
    ]
    for (const { label, failFirst, attempts, before } of lateSaves) {
      test(`keeps the blank tab clear when a ${label} save lands after its source closes`, async ({
        page,
        agentFlagEnabled,
      }) => {
        test.setTimeout(150_000)
        const bodies = new Map<string, string>()
        let save!: Awaited<ReturnType<typeof holdOriginalSave>>
        const { host, socket } = await followSubgraphWorkflow(
          page,
          agentFlagEnabled,
          async (page, host) => {
            await persistUnderDistinctIds(page, host, bodies)
            save = await holdOriginalSave(page, failFirst)
          },
        )
        const topbar = new Topbar(page)
        const originalPath = `workflows/${ORIGINAL_NAME}.json`
        await before(topbar, save, bodies)

        await test.step('the save is retried and its acknowledgement held', async () => {
          await topbar.getTab(0).click()
          await topbar.submitSaveDialog(ORIGINAL_NAME)
          await save.holding
          expect(save.attempts()).toBe(attempts)
          expect(bodies.has(originalPath)).toBe(false)
        })

        await test.step('the source closes behind a new blank tab', async () => {
          await topbar.newWorkflowButton.click()
          await expect(topbar.tabs).toHaveCount(2)
          await topbar.closeWorkflowTab(ORIGINAL_NAME)
          await page.getByRole('button', { name: 'Close anyway' }).click()
          await expect(topbar.tabs).toHaveCount(1)
          await expect.poll(() => tabContents(page)).toEqual(BLANK)
        })

        const blankIdentity = await activeIdentity(page)
        const blankName = (await topbar.getTabNames())[0]
        expect(blankIdentity.temporary, 'blank tab is unsaved').toBe(true)
        expect(blankIdentity.path, 'blank tab has its own path').not.toBe(
          originalPath,
        )
        expect(blankName, 'blank tab has its own name').not.toContain(
          ORIGINAL_NAME,
        )

        await test.step('the late acknowledgement leaves the blank tab clear', async () => {
          save.release()
          await expect.poll(() => bodies.has(originalPath)).toBe(true)
          await expect
            .poll(() => closedSaveSettled(page, originalPath), {
              message: 'the closed workflow takes the late save',
            })
            .toBe(true)
          const stored = JSON.parse(bodies.get(originalPath)!)
          expect(stored.nodes.map((n: { type: string }) => n.type)).toEqual([
            SUBGRAPH_ID,
          ])
          socket.send(addNode(host, AWAY_NODE_ID, 'sent after the save'))
          await socket.waitForDelivery()
          await expect.poll(() => tabContents(page)).toEqual(BLANK)
          await expect.poll(() => activeIdentity(page)).toEqual(blankIdentity)
          await expect.poll(() => topbar.getTabNames()).toEqual([blankName])
        })

        const savedBlank = {
          path: 'workflows/blank1617-0.json',
          temporary: false,
        }

        await test.step('the blank tab saves empty under its own name', async () => {
          await saveBlankTab(page, topbar, 0)
          expect(bodies.has(savedBlank.path), 'blank tab is stored').toBe(true)
          await expect.poll(() => activeIdentity(page)).toEqual(savedBlank)
        })

        await test.step('reload reopens the saved blank tab clear', async () => {
          await page.reload({ waitUntil: 'domcontentloaded' })
          await expect(topbar.tabs).toHaveCount(1, { timeout: 30000 })
          await expect.poll(() => topbar.getTabNames()).toEqual(['blank1617-0'])
          await expect.poll(() => tabContents(page)).toEqual(BLANK)
          await expect.poll(() => activeIdentity(page)).toEqual(savedBlank)
        })
      })
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096
    test('keeps the blank tab empty when the followed workflow is closed', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(120_000)
      const { host, socket } = await followSubgraphWorkflow(
        page,
        agentFlagEnabled,
      )
      const topbar = new Topbar(page)
      await topbar.newWorkflowButton.click()
      await expect(topbar.tabs).toHaveCount(2)
      const followedName = (await topbar.getTabNames())[0]
      await topbar.getTab(0).click()
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()

      await topbar.closeWorkflowTab(followedName)
      await page.getByRole('button', { name: 'Close anyway' }).click()
      await expect(topbar.tabs).toHaveCount(1)
      socket.send(addNode(host, AWAY_NODE_ID, 'sent after close'))
      await socket.waitForDelivery()
      await expect.poll(() => tabContents(page)).toEqual(BLANK)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096#discussion_r5060225075
    test('keeps a same-id edit made on a new tab before adoption out of the followed workflow', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180_000)
      const bodies = new Map<string, string>()
      const { socket, nodes, topbar, docText } = await followWithSameIdNode(
        page,
        agentFlagEnabled,
        bodies,
      )
      const framesBefore = socket.clientDocFrames().length
      const release = await holdNewWorkflowBeforeAdoption(page, topbar)
      expect(await addTextNode(page, SAME_ID)).toBe(SAME_ID)
      const text = nodes
        .getNodeLocator(String(SAME_ID))
        .locator('textarea')
        .first()
      await text.fill('blank local')
      await text.blur()
      await release()
      await socket.waitForDelivery()

      const minted = socket
        .clientDocFrames()
        .slice(framesBefore)
        .flatMap((frame) => frame.ops)
      expect(minted, 'no op minted from the new tab').toEqual([])
      expect(docText()).toBe('agent original')
      const local = await saveTab(page, topbar, 1, BLANK_NAME)
      expect(local.nodes.map((n) => [n.id, n.widgets_values?.[0]])).toEqual([
        [SAME_ID, 'blank local'],
      ])
      await showTab(topbar, ORIGINAL_NAME)
      await expect
        .poll(() => rootTexts(page, [SAME_ID]))
        .toEqual(['agent original'])

      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(topbar.tabs).toHaveCount(2, { timeout: 30000 })
      await showTab(topbar, BLANK_NAME)
      await expect
        .poll(() => rootTexts(page, [SAME_ID]))
        .toEqual(['blank local'])
      await showTab(topbar, ORIGINAL_NAME)
      await expect
        .poll(() => rootTexts(page, [SAME_ID]))
        .toEqual(['agent original'])
      expect(docText()).toBe('agent original')
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096#discussion_r5060225075
    test('numbers a node added to a new tab before adoption as an ordinary local node', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180_000)
      const bodies = new Map<string, string>()
      const { socket, topbar, docText } = await followWithSameIdNode(
        page,
        agentFlagEnabled,
        bodies,
      )
      const framesBefore = socket.clientDocFrames().length
      const release = await holdNewWorkflowBeforeAdoption(page, topbar)
      const heldId = await addTextNode(page)
      await release()
      const adoptedId = await addTextNode(page)
      await socket.waitForDelivery()

      expect(
        socket
          .clientDocFrames()
          .slice(framesBefore)
          .flatMap((frame) => frame.ops),
      ).toEqual([])
      expect({ heldId, adoptedId }).toEqual({ heldId: 1, adoptedId: 2 })
      const local = await saveTab(page, topbar, 1, BLANK_NAME)
      expect(local.nodes.map((n) => n.id)).toHaveLength(2)
      expect(local.nodes.map((n) => n.id)).toEqual(
        expect.arrayContaining([1, 2]),
      )
      await showTab(topbar, ORIGINAL_NAME)
      await expect
        .poll(() => rootTexts(page, [SAME_ID]))
        .toEqual(['agent original'])
      expect(docText()).toBe('agent original')
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096#discussion_r5060663575
    test('isolates a held promoted edit from a blank tab allocating the same id', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, socket, nodes } = await followSubgraphWorkflow(
        page,
        agentFlagEnabled,
        persistUnderDistinctIds,
        'apply',
      )
      const topbar = new Topbar(page)
      await page.getByTestId(TestIds.breadcrumb.back).click()
      await saveTab(page, topbar, 0, ORIGINAL_NAME)
      const originalText = () => {
        const values = host
          .projection()
          .nodes.find((n) => String(n.id) === HOST_ID)?.widgets_values
        return Array.isArray(values) ? values[0] : undefined
      }
      const before = originalText()
      expect(before).toEqual(expect.any(String))
      let vector = ''
      socket.answerSubscribesWith((state) => {
        vector = state
        return []
      })
      await socket.disconnect()
      await expect.poll(() => vector, { timeout: 15000 }).not.toBe('')
      const text = nodes.getNodeLocator(HOST_ID).locator('textarea').first()
      await text.fill('pending original')
      await text.blur()
      const release = await holdNewWorkflowBeforeAdoption(page, topbar)
      // Simulate a local graph whose first ten nodes have been deleted.
      await page.evaluate((id) => {
        window.app!.rootGraph.last_node_id = id - 1
      }, AGENT_SUBGRAPH_HOST_ID)
      expect(await addTextNode(page)).toBe(AGENT_SUBGRAPH_HOST_ID)
      await text.fill('blank local')
      await text.blur()
      expect(originalText()).toBe(before)
      socket.send(host.subscribed())
      socket.send(host.catchUp(vector))
      await socket.waitForDelivery()
      await expect.poll(originalText).toBe('pending original')
      await release()
      const local = await saveTab(page, topbar, 1, BLANK_NAME)
      expect(local.nodes.map((n) => [n.id, n.widgets_values?.[0]])).toEqual([
        [AGENT_SUBGRAPH_HOST_ID, 'blank local'],
      ])
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(topbar.tabs).toHaveCount(2, { timeout: 30000 })
      await showTab(topbar, BLANK_NAME)
      await expect(text).toHaveValue('blank local')
      await expect
        .poll(() => tabContents(page))
        .toEqual({ ...BLANK, nodes: ['CLIPTextEncode'] })
      await showTab(topbar, ORIGINAL_NAME)
      await expect(text).toHaveValue('pending original')
      expect(originalText()).toBe('pending original')
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26096#discussion_r5069274001
    for (const { order, control, title } of HELD_EDIT_CASES) {
      test(title, async ({ page, agentFlagEnabled }) => {
        test.setTimeout(180_000)
        const { host, socket, nodes, topbar } = await followWithSameIdNode(
          page,
          agentFlagEnabled,
          new Map(),
        )
        const hosts = { current: host }
        socket.answerSubscribesWith((stateVector) => [
          hosts.current.subscribed(),
          hosts.current.catchUp(stateVector),
        ])

        await test.step('the agent edit arrives while the new tab is held', async () => {
          const release = await holdNewWorkflowBeforeAdoption(page, topbar)
          socket.send(addNode(host, AWAY_NODE_ID, HELD_TEXT))
          await socket.waitForDelivery()
          await release()
          await expect.poll(() => tabContents(page)).toEqual(BLANK)
          expect(await nodesWithText(page, HELD_TEXT)).toEqual([])
        })

        await test.step(`while away: ${control}`, async () => {
          await AWAY_CONTROLS[control]({ socket, hosts })
          await expect.poll(() => tabContents(page)).toEqual(BLANK)
          await PREPARE_RETURN[order](page)
        })

        await returnAndExpectHeldEditOnce(page, topbar, nodes, 'first')
        await returnAndExpectHeldEditOnce(page, topbar, nodes, 'second')
      })
    }

    test('mints a bound same-id edit into the followed workflow', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { nodes, docText } = await followWithSameIdNode(
        page,
        agentFlagEnabled,
        new Map(),
      )
      const text = nodes
        .getNodeLocator(String(SAME_ID))
        .locator('textarea')
        .first()
      await text.fill('bound edit')
      await text.blur()
      await expect.poll(docText).toBe('bound edit')
    })
  },
)
