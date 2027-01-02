/**
 * FRONT-5426: an Agent edit that replaces a Switch input with a source the
 * canvas refuses must not leave the input unplugged. The canvas keeps the
 * cable it had, the saved file keeps it, and it is still there on reopen.
 * A valid replacement split across two edits must still land both links.
 * A second refused edit on the same Switch must not cost the first input
 * its cable either: each cable stays until its own replacement lands.
 * https://linear.app/comfyorg/issue/FRONT-5426
 * https://github.com/Comfy-Org/ComfyUI_frontend/pull/26077#discussion_r5058747708
 * A kept cable that ran through reroutes must come back through them, not
 * straight, and must leave no reroute or second cable once replaced.
 * https://github.com/Comfy-Org/ComfyUI_frontend/pull/26077#discussion_r5058747717
 * Putting that route back must not leave an Undo step that changes nothing.
 */
import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import {
  BLANK_WORKFLOW,
  agentTest as test,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
  mockWorkflowPersistence,
} from '@e2e/fixtures/agentPanelFixture'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { setNodeTitle } from '@e2e/fixtures/data/agent/agentRemoteApply'
import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/recordedGraphOperation'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

const WORKFLOW_ID = '5426b3e0-4c1b-4b51-8f0e-7a2f5c9d1e10'
const THREAD_ID = '5426b3e0-4c1b-4b51-8f0e-7a2f5c9d1e11'
const MESSAGE_ID = '5426b3e0-4c1b-4b51-8f0e-7a2f5c9d1e12'

const INT_TYPE = 'AgentFeedInt'
const FLOAT_TYPE = 'AgentFeedFloat'
const STRING_TYPE = 'AgentFeedString'
const SWITCH_TYPE = 'AgentFeedSwitch'
const SWITCH_NODE = 9
const BRANCH_NODE = 10
const SWITCH_INPUTS = ['on_false', 'on_true']
// Sources: 1 and 2 output INT, 3 and 4 output FLOAT, 5 outputs STRING.
const INT_LINKS = [21, 22]

const catalog: WidgetCatalog = {
  types: {
    [INT_TYPE]: { widget_order: [] },
    [FLOAT_TYPE]: { widget_order: [] },
    [STRING_TYPE]: { widget_order: [] },
    [SWITCH_TYPE]: { widget_order: [] },
  },
}

function nodeDef(name: string, output: string): ComfyNodeDef {
  return {
    name,
    display_name: name,
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: false,
    output: [output],
    output_is_list: [false],
    output_name: [output],
    input: {},
    input_order: {},
  }
}

const matchTypeInput: [string, Record<string, unknown>] = [
  'COMFY_MATCHTYPE_V3',
  { template: { template_id: 'switch', allowed_types: '*' } },
]

const nodeDefs: Record<string, ComfyNodeDef> = {
  [INT_TYPE]: nodeDef(INT_TYPE, 'INT'),
  [FLOAT_TYPE]: nodeDef(FLOAT_TYPE, 'FLOAT'),
  [STRING_TYPE]: nodeDef(STRING_TYPE, 'STRING'),
  [SWITCH_TYPE]: {
    ...nodeDef(SWITCH_TYPE, 'COMFY_MATCHTYPE_V3'),
    output_matchtypes: ['switch'],
    input: {
      required: { on_false: matchTypeInput, on_true: matchTypeInput },
    },
    input_order: { required: SWITCH_INPUTS },
  },
}

function sourceNode(id: number, type: string, output: string) {
  const links = INT_LINKS.filter((_, slot) => slot + 1 === id)
  return {
    id,
    type,
    pos: [80, 120 * id],
    size: [200, 60],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [],
    outputs: [{ name: output, type: output, links }],
    properties: {},
    widgets_values: [],
  }
}

const seed: WorkflowJSON = {
  nodes: [
    sourceNode(1, INT_TYPE, 'INT'),
    sourceNode(2, INT_TYPE, 'INT'),
    sourceNode(3, FLOAT_TYPE, 'FLOAT'),
    sourceNode(4, FLOAT_TYPE, 'FLOAT'),
    sourceNode(5, STRING_TYPE, 'STRING'),
    {
      id: SWITCH_NODE,
      type: SWITCH_TYPE,
      pos: [480, 280],
      size: [240, 100],
      flags: {},
      order: 1,
      mode: 0,
      inputs: SWITCH_INPUTS.map((name, slot) => ({
        name,
        type: 'INT',
        link: INT_LINKS[slot],
      })),
      outputs: [{ name: 'output', type: 'INT', links: [] }],
      properties: {},
      widgets_values: [],
    },
  ],
  links: INT_LINKS.map((id, slot) => [
    id,
    slot + 1,
    0,
    SWITCH_NODE,
    slot,
    'INT',
  ]),
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}

function connect(
  linkId: number,
  from: number,
  slot: number,
  linkType = 'FLOAT',
): RecordedGraphOperation {
  return {
    op: 'connect',
    link_id: linkId,
    from_node: from,
    from_slot: 0,
    to_node: SWITCH_NODE,
    to_slot: slot,
    link_type: linkType,
  }
}

/** The source node each Switch input is fed from, as the canvas shows it. */
function switchFeeds(page: Page) {
  return page.evaluate((switchId) => {
    const graph = window.app!.graph
    const node = graph.getNodeById(switchId)
    return (node?.inputs ?? []).map((input) =>
      input.link == null
        ? null
        : Number(graph.links.get(input.link)?.origin_id ?? Number.NaN),
    )
  }, toNodeId(SWITCH_NODE))
}

function savedFeeds(saved: WorkflowJSON) {
  const node = saved.nodes.find(
    (candidate) => String(candidate.id) === String(SWITCH_NODE),
  )
  const links = saved.links as unknown as number[][]
  const inputs = (node?.inputs ?? []) as { link?: number | null }[]
  return inputs.map(
    (input) => links.find((link) => link[0] === input.link)?.[1] ?? null,
  )
}

/** Graph-space points the user bent the `on_true` cable through. */
const ROUTE: [number, number][] = [
  [380, 180],
  [420, 240],
]

/** Bends the cable into Switch input `slot` through {@link ROUTE}. */
function bendSwitchInput(page: Page, slot: number) {
  return page.evaluate(
    ([switchId, inputSlot, points]) => {
      const graph = window.app!.graph
      const node = graph.getNodeById(switchId)!
      const link = graph.links.get(node.inputs[inputSlot].link!)!
      let before: Parameters<typeof graph.createReroute>[1] = link
      // Each reroute goes before the segment made last: input side first.
      for (const point of [...points].reverse())
        before = graph.createReroute(point, before)!
    },
    [toNodeId(SWITCH_NODE), slot, ROUTE] as const,
  )
}

/**
 * Bends the cable into Switch input `slot` the way a user does: Alt-press
 * on the cable and drag the new reroute to `to` (graph space). `segment`
 * picks the part of the cable pressed: the last segment, into the input, or
 * the first one, out of the source.
 */
async function altDragCable(
  page: Page,
  slot: number,
  segment: 'input side' | 'origin side',
  to: [number, number],
) {
  const from = await page.evaluate(
    ([switchId, inputSlot, pressOriginSide]) => {
      const app = window.app!
      const { canvas, graph } = app
      canvas.setDirty(true, true)
      canvas.draw(true, true)
      const link = graph.links.get(
        graph.getNodeById(switchId)!.inputs[inputSlot].link!,
      )!
      let target: { _pos: Float32Array | number[]; path?: Path2D } = link
      if (pressOriginSide) {
        let reroute = graph.reroutes.get(link.parentId!)!
        while (reroute.parentId !== undefined)
          reroute = graph.reroutes.get(reroute.parentId)!
        target = reroute
      }
      // The same stroke test the canvas uses to hit a cable.
      const { ctx, dpr } = canvas
      const lineWidth = ctx.lineWidth
      ctx.lineWidth = canvas.connections_width + 7
      try {
        const [cx, cy] = target._pos
        for (let radius = 24; radius <= 72; radius += 4) {
          for (let step = 0; step < 36; step++) {
            const angle = (step * Math.PI) / 18
            const x = cx + radius * Math.cos(angle)
            const y = cy + radius * Math.sin(angle)
            const clear =
              !graph.getNodeOnPos(x, y) &&
              [...graph.reroutes.values()].every(
                ({ pos }) => Math.hypot(pos[0] - x, pos[1] - y) > 24,
              )
            if (
              clear &&
              target.path &&
              ctx.isPointInStroke(target.path, x * dpr, y * dpr)
            )
              return app.canvasPosToClientPos([x, y])
          }
        }
      } finally {
        ctx.lineWidth = lineWidth
      }
      return null
    },
    [toNodeId(SWITCH_NODE), slot, segment === 'origin side'] as const,
  )
  expect(
    from,
    `a pressable point on the ${segment} of the cable`,
  ).not.toBeNull()
  const end = await page.evaluate(
    (point) => window.app!.canvasPosToClientPos(point),
    to,
  )
  await page.keyboard.down('Alt')
  await page.mouse.move(from![0], from![1])
  await page.mouse.down()
  await page.mouse.move(end[0], end[1], { steps: 8 })
  // Hold still until the new reroute stops moving, so the release records
  // where the user let go and not a point along the way.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const graph = window.app!.graph
        const read = () => {
          const reroutes = [...graph.reroutes.values()]
          const dragged = reroutes.reduce((a, b) => (b.id > a.id ? b : a))
          return `${dragged.pos[0]},${dragged.pos[1]}`
        }
        const before = read()
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        )
        return read() === before
      }),
    )
    .toBe(true)
  await page.mouse.up()
  await page.keyboard.up('Alt')
}

/** The points the cable into Switch input `slot` runs through, live. */
function switchRoute(page: Page, slot: number, node = SWITCH_NODE) {
  return page.evaluate(
    ([switchId, inputSlot]) => {
      const graph = window.app!.graph
      const linkId = graph.getNodeById(switchId)?.inputs[inputSlot]?.link
      const link = linkId == null ? undefined : graph.links.get(linkId)
      const points: number[][] = []
      let id = link?.parentId
      while (id !== undefined) {
        const reroute = graph.reroutes.get(id)
        if (!reroute) break
        points.unshift([reroute.pos[0], reroute.pos[1]])
        id = reroute.parentId
      }
      return points
    },
    [toNodeId(node), slot] as const,
  )
}

/** Every live link and reroute, so a duplicate or an orphan shows. */
function liveLinksAndReroutes(page: Page) {
  return page.evaluate(() => {
    const graph = window.app!.graph
    return {
      links: [...graph.links.values()]
        .map((link) => [Number(link.origin_id), Number(link.target_id)])
        .sort(([a, b], [c, d]) => a - c || b - d),
      reroutes: graph.reroutes.size,
    }
  })
}

/** {@link switchRoute} for a saved file. */
function savedRoute(saved: WorkflowJSON, slot: number) {
  const node = saved.nodes.find(
    (candidate) => String(candidate.id) === String(SWITCH_NODE),
  )
  const inputs = (node?.inputs ?? []) as { link?: number | null }[]
  const linkId = inputs[slot]?.link
  const extra = saved.extra as {
    reroutes?: { id: number; parentId?: number; pos: number[] }[]
    linkExtensions?: { id: number; parentId?: number }[]
  }
  const points: number[][] = []
  let id = extra.linkExtensions?.find((link) => link.id === linkId)?.parentId
  while (id !== undefined) {
    const reroute = extra.reroutes?.find((candidate) => candidate.id === id)
    if (!reroute) break
    points.unshift([reroute.pos[0], reroute.pos[1]])
    id = reroute.parentId
  }
  return points
}

/**
 * Waits until the page has handled every frame sent so far and painted
 * twice, so an unchanged canvas is the result of the frame and not a read
 * taken before it arrived.
 */
async function waitForApplied(page: Page, hostSocket: AgentFollowerHostSocket) {
  await hostSocket.waitForDelivery()
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  )
}

async function refuseReplacements(
  page: Page,
  host: HostDoc,
  hostSocket: AgentFollowerHostSocket,
  edits: RecordedGraphOperation[],
) {
  for (const edit of edits) {
    hostSocket.send(host.apply([edit]))
    await waitForApplied(page, hostSocket)
    await expect.poll(() => switchRoute(page, 1)).toEqual(ROUTE)
    await expect.poll(() => switchFeeds(page)).toEqual([1, 2])
  }
}

async function openFollower(
  page: Page,
  agentFlagEnabled: boolean,
  workflow = seed,
) {
  const host = new HostDoc(WORKFLOW_ID, workflow, catalog)
  const hostSocket = new AgentFollowerHostSocket(page, WORKFLOW_ID, host)
  await hostSocket.install()
  await bootAgentApp(page, agentFlagEnabled, {
    objectInfo: nodeDefs,
    beforeNavigate: async (target) => {
      await mockAgentTurnApi(target, {
        thread_id: THREAD_ID,
        message_id: MESSAGE_ID,
        workflow_id: WORKFLOW_ID,
      })
      await mockWorkflowPersistence(target, WORKFLOW_ID)
    },
  })
  await loadIntoBootWorkflow(page, BLANK_WORKFLOW)
  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('rewire the switch')
  await hostSocket.waitForSubscribe()
  const connectedInputs = page
    .locator(`[data-node-id="${SWITCH_NODE}"]`)
    .locator('.lg-slot--input.lg-slot--connected')
  await expect(connectedInputs).toHaveCount(SWITCH_INPUTS.length)
  await expect.poll(() => switchFeeds(page)).toEqual([1, 2])
  return { host, hostSocket, connectedInputs }
}

async function saveAndReopen(
  page: Page,
  agentFlagEnabled: boolean,
  name?: string,
) {
  const savedRequest = page.waitForRequest(
    (request) =>
      request.method() === 'POST' &&
      decodeURIComponent(new URL(request.url()).pathname).startsWith(
        '/api/userdata/workflows/',
      ),
  )
  if (name === undefined) {
    await page.keyboard.press('ControlOrMeta+s')
  } else {
    await new Topbar(page).saveWorkflowAs(name)
  }
  const saved = (await savedRequest).postDataJSON() as WorkflowJSON

  const reopened = await page.context().newPage()
  await bootAgentApp(reopened, agentFlagEnabled, { objectInfo: nodeDefs })
  await loadIntoBootWorkflow(
    reopened,
    saved as unknown as Parameters<typeof loadIntoBootWorkflow>[1],
  )
  await expect(
    reopened.locator(`[data-node-id="${SWITCH_NODE}"]`),
  ).toBeVisible()
  return { saved, reopened }
}

async function replaceBothFeeds(page: Page, agentFlagEnabled: boolean) {
  const { host, hostSocket, connectedInputs } = await openFollower(
    page,
    agentFlagEnabled,
  )
  hostSocket.send(host.apply([connect(31, 3, 0)]))
  await waitForApplied(page, hostSocket)
  expect(savedFeeds(host.projection())).toEqual([3, 2])
  await expect.poll(() => switchFeeds(page)).toEqual([1, 2])

  hostSocket.send(host.apply([connect(32, 4, 1)]))
  await waitForApplied(page, hostSocket)
  await expect.poll(() => switchFeeds(page)).toEqual([3, 4])
  await expect(connectedInputs).toHaveCount(SWITCH_INPUTS.length)
  return { host, hostSocket }
}

async function expectNextTurn(
  page: Page,
  hostSocket: AgentFollowerHostSocket,
  sequence: number,
  expectedFeeds: (number | null)[] = [3, 4],
) {
  const panel = new AgentPanel(page)
  const ids = { thread_id: THREAD_ID, message_id: MESSAGE_ID }
  hostSocket.send({
    type: 'agent_message_done',
    data: { ...ids, usage: null },
  })
  await panel.expectTurnSettled()
  const next = {
    ...ids,
    message_id: '5426b3e0-4c1b-4b51-8f0e-7a2f5c9d1e13',
  }
  const posted = page.waitForRequest(
    (request) =>
      request.method() === 'POST' && request.url().endsWith('/messages'),
  )
  await mockAgentTurnApi(page, { ...next, workflow_id: WORKFLOW_ID })
  await panel.sendMessage('Which nodes feed the Switch?')
  const request = await posted
  const body: {
    workflow_id: string
    draft?: { doc_seq: number; content: WorkflowJSON }
  } = request.postDataJSON()
  expect(body.workflow_id).toBe(WORKFLOW_ID)
  expect(body.draft?.doc_seq).toBe(sequence)
  if (!body.draft) throw new Error('Missing next-turn draft')
  const feeds = savedFeeds(body.draft.content)
  expect(feeds).toEqual(expectedFeeds)
  await request.response()
  const reply = `Switch inputs come from ${feeds
    .map((feed) => feed ?? 'nothing')
    .join(' and ')}.`
  hostSocket.send({
    type: 'agent_message_delta',
    data: { ...next, delta: reply },
  })
  hostSocket.send({
    type: 'agent_message_done',
    data: { ...next, usage: null },
  })
  await expect(
    panel.root.getByText(
      `Switch inputs come from ${expectedFeeds
        .map((feed) => feed ?? 'nothing')
        .join(' and ')}.`,
    ),
  ).toBeVisible()
}

test.describe(
  'Agent replacement of a Switch input',
  { tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'] },
  () => {
    // FRONT-5426 https://github.com/Comfy-Org/ComfyUI_frontend/pull/26077
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26077#discussion_r5058747716
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26077#discussion_r5059551246
    test('Switch replacements survive reconnect, a local rename and reopen', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket } = await openFollower(page, agentFlagEnabled)
      await new Topbar(page).saveWorkflowAs('sequence-feed')
      hostSocket.send(host.apply([connect(31, 3, 0)]))
      await waitForApplied(page, hostSocket)
      expect(await switchFeeds(page)).toEqual([1, 2])
      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)
      expect(await switchFeeds(page)).toEqual([3, 4])
      const count = hostSocket.subscribeCount()
      await hostSocket.disconnect()
      await expect
        .poll(() => hostSocket.subscribeCount(), { timeout: 30_000 })
        .toBeGreaterThan(count)
      await waitForApplied(page, hostSocket)
      expect(await switchFeeds(page)).toEqual([3, 4])
      const tab = page
        .getByTestId('workflow-tab')
        .filter({ hasText: 'sequence-feed' })
      const dirty = tab.getByTestId('workflow-dirty-indicator')
      await expect(tab).toBeVisible()
      const nodes = new VueNodeHelpers(page)
      await nodes.renameNode('3', 'Local marker')
      await expect(nodes.getNodeLocator('3')).toContainText('Local marker')
      await expect(dirty).toBeVisible()
      const warning = "The Agent hasn't confirmed your edit"
      await expect
        .poll(() => tab.ariaSnapshot(), { timeout: 30_000 })
        .toContain(warning)
      hostSocket.releaseHeldClientOps()
      await waitForApplied(page, hostSocket)
      await expect.poll(() => tab.ariaSnapshot()).not.toContain(warning)
      expect(
        host.projection().nodes.find((n) => Number(n.id) === 3)?.title,
      ).toBe('Local marker')
      const { saved, reopened } = await saveAndReopen(page, agentFlagEnabled)
      await expect(dirty).toHaveCount(0)
      expect(savedFeeds(saved)).toEqual([3, 4])
      expect(saved.links).toHaveLength(2)
      expect(
        saved.nodes
          .filter((n) => n.title === 'Local marker')
          .map((n) => Number(n.id)),
      ).toEqual([3])
      await expect(
        new VueNodeHelpers(reopened).getNodeLocator('3'),
      ).toContainText('Local marker')
      await expect.poll(() => switchFeeds(reopened)).toEqual([3, 4])
      await expect(
        reopened.locator(
          '[data-node-id="9"] .lg-slot--input.lg-slot--connected',
        ),
      ).toHaveCount(2)
    })

    test('next turn receives both Switch replacements without a third frame', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { hostSocket } = await replaceBothFeeds(page, agentFlagEnabled)
      await expectNextTurn(page, hostSocket, 3)
    })

    test('next turn receives both Switch replacements with a third frame', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket } = await replaceBothFeeds(
        page,
        agentFlagEnabled,
      )
      hostSocket.send(host.apply([setNodeTitle(5, 'Replay marker')]))
      await expect(
        page.getByText('Replay marker', { exact: true }),
      ).toBeVisible()
      await expectNextTurn(page, hostSocket, 4)
    })

    test('next turn keeps a Switch input the user unplugged after both replacements', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket } = await replaceBothFeeds(
        page,
        agentFlagEnabled,
      )
      await page.evaluate(
        (switchId) =>
          window.app!.graph.getNodeById(switchId)!.disconnectInput(1),
        toNodeId(SWITCH_NODE),
      )
      await expect.poll(() => switchFeeds(page)).toEqual([3, null])
      await expect(
        page
          .locator(`[data-node-id="${SWITCH_NODE}"]`)
          .locator('.lg-slot--input.lg-slot--connected'),
      ).toHaveCount(1)
      // The host accepts the user's edit and sends it back as a new frame.
      await expect
        .poll(() => hostSocket.heldClientOps().map((op) => op.op))
        .toContain('disconnect')
      hostSocket.releaseHeldClientOps()
      await waitForApplied(page, hostSocket)
      expect(savedFeeds(host.projection())).toEqual([3, null])
      await expect.poll(() => switchFeeds(page)).toEqual([3, null])
      await expectNextTurn(page, hostSocket, 4, [3, null])
      await expect.poll(() => switchFeeds(page)).toEqual([3, null])
    })

    test('saved Switch restores the accepted cable on Undo and reopen', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket, connectedInputs } = await openFollower(
        page,
        agentFlagEnabled,
      )
      const original = await saveAndReopen(
        page,
        agentFlagEnabled,
        'switch-original',
      )
      expect(savedFeeds(original.saved)).toEqual([1, 2])
      await expect.poll(() => switchFeeds(original.reopened)).toEqual([1, 2])
      await original.reopened.close()

      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)
      await expect(connectedInputs).toHaveCount(2)
      await expect.poll(() => switchFeeds(page)).toEqual([1, 2])
      hostSocket.send(host.apply([connect(34, 3, 0)]))
      await waitForApplied(page, hostSocket)
      await expect.poll(() => switchFeeds(page)).toEqual([3, 4])

      const replacement = page.locator('[data-node-id="4"]')
      await replacement.getByTestId('node-title').click()
      await page.keyboard.press('Delete')
      await expect(replacement).toHaveCount(0)
      await expect.poll(() => switchFeeds(page)).toEqual([3, null])
      await page.keyboard.press('ControlOrMeta+z')
      await expect(replacement).toBeVisible()
      await expect(connectedInputs).toHaveCount(2)
      await expect.poll(() => switchFeeds(page)).toEqual([3, 4])

      const { saved, reopened } = await saveAndReopen(page, agentFlagEnabled)
      expect(saved.links).toHaveLength(2)
      expect(savedFeeds(saved)).toEqual([3, 4])
      await expect.poll(() => switchFeeds(reopened)).toEqual([3, 4])
    })

    test('a refused replacement keeps the cable the input had, through save and reopen', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket, connectedInputs } = await openFollower(
        page,
        agentFlagEnabled,
      )

      // INT and FLOAT have no common type, so the canvas refuses FLOAT here.
      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)
      expect(savedFeeds(host.projection())).toEqual([1, 4])

      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([1, 2])
      await expect(connectedInputs).toHaveCount(SWITCH_INPUTS.length)

      const { saved, reopened } = await saveAndReopen(
        page,
        agentFlagEnabled,
        'agent-refused-feed',
      )
      expect(savedFeeds(saved)).toEqual([1, 2])
      await expect.poll(() => switchFeeds(reopened)).toEqual([1, 2])
      await expect(
        reopened
          .locator(`[data-node-id="${SWITCH_NODE}"]`)
          .locator('.lg-slot--input.lg-slot--connected'),
      ).toHaveCount(SWITCH_INPUTS.length)
    })

    test('the kept cable goes once the refused replacement is deleted, through save and reopen', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket } = await openFollower(page, agentFlagEnabled)

      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)
      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([1, 2])

      // The Agent takes the refused edit back; the document now has neither.
      hostSocket.send(
        host.apply([
          { op: 'disconnect', link_id: 32, to_node: SWITCH_NODE, to_slot: 1 },
        ]),
      )
      await waitForApplied(page, hostSocket)
      expect(savedFeeds(host.projection())).toEqual([1, null])

      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([1, null])
      const { saved, reopened } = await saveAndReopen(
        page,
        agentFlagEnabled,
        'agent-refused-feed-deleted',
      )
      expect(savedFeeds(saved)).toEqual([1, null])
      await expect.poll(() => switchFeeds(reopened)).toEqual([1, null])
    })

    test('a valid replacement sent as two edits lands both links on their own branch', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket, connectedInputs } = await openFollower(
        page,
        agentFlagEnabled,
      )

      // After the first edit alone the group is INT/FLOAT and is refused.
      hostSocket.send(host.apply([connect(31, 3, 0)]))
      await waitForApplied(page, hostSocket)
      expect(savedFeeds(host.projection())).toEqual([3, 2])
      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([1, 2])
      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)

      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([3, 4])
      await expect(connectedInputs).toHaveCount(SWITCH_INPUTS.length)

      const { saved, reopened } = await saveAndReopen(
        page,
        agentFlagEnabled,
        'agent-two-edit-feed',
      )
      expect(savedFeeds(saved)).toEqual([3, 4])
      await expect.poll(() => switchFeeds(reopened)).toEqual([3, 4])
    })

    test('a second refused edit keeps both cables until a replacement lands, through save and reopen', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket, connectedInputs } = await openFollower(
        page,
        agentFlagEnabled,
      )

      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)
      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([1, 2])

      // on_true wants FLOAT and on_false now wants STRING: the canvas can hold
      // at most one of them, so neither replacement has landed yet.
      hostSocket.send(host.apply([connect(33, 5, 0, 'STRING')]))
      await waitForApplied(page, hostSocket)
      expect(savedFeeds(host.projection())).toEqual([5, 4])
      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([1, 2])
      await expect(connectedInputs).toHaveCount(SWITCH_INPUTS.length)

      // A FLOAT on_false fits the waiting FLOAT on_true: both now land.
      hostSocket.send(host.apply([connect(34, 3, 0)]))
      await waitForApplied(page, hostSocket)
      expect(savedFeeds(host.projection())).toEqual([3, 4])
      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([3, 4])

      const { saved, reopened } = await saveAndReopen(
        page,
        agentFlagEnabled,
        'agent-second-refusal-feed',
      )
      expect(savedFeeds(saved)).toEqual([3, 4])
      await expect.poll(() => switchFeeds(reopened)).toEqual([3, 4])
    })

    test('a refused replacement keeps the bent cable on its reroutes, through save and reopen', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(150_000)
      const { host, hostSocket } = await openFollower(page, agentFlagEnabled)
      await bendSwitchInput(page, 1)
      await expect.poll(() => switchRoute(page, 1)).toEqual(ROUTE)

      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)
      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([1, 2])
      await expect.poll(() => switchRoute(page, 1)).toEqual(ROUTE)

      // A second refused edit retries the kept cable: it must stay bent.
      hostSocket.send(host.apply([connect(33, 5, 0, 'STRING')]))
      await waitForApplied(page, hostSocket)
      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([1, 2])
      await expect.poll(() => switchRoute(page, 1)).toEqual(ROUTE)
      expect(await liveLinksAndReroutes(page)).toEqual({
        links: [
          [1, SWITCH_NODE],
          [2, SWITCH_NODE],
        ],
        reroutes: ROUTE.length,
      })

      const { saved, reopened } = await saveAndReopen(
        page,
        agentFlagEnabled,
        'agent-refused-bent-feed',
      )
      expect(savedFeeds(saved)).toEqual([1, 2])
      expect(savedRoute(saved, 1)).toEqual(ROUTE)
      await expect.poll(() => switchFeeds(reopened)).toEqual([1, 2])
      await expect.poll(() => switchRoute(reopened, 1)).toEqual(ROUTE)
    })

    for (const [when, between] of [
      ['without', () => Promise.resolve()],
      [
        'after',
        async (page: Page) => {
          const unrelated = page.locator('[data-node-id="3"]')
          await unrelated.getByTestId('node-title').click()
          await page.keyboard.press('Delete')
          await expect(unrelated).toHaveCount(0)
          await page.keyboard.press('ControlOrMeta+z')
          await expect(unrelated).toBeVisible()
        },
      ],
    ] as const) {
      test(`a different refused source ${when} Undo keeps exactly one bent original feed`, async ({
        page,
        agentFlagEnabled,
      }) => {
        test.setTimeout(150_000)
        const { host, hostSocket } = await openFollower(page, agentFlagEnabled)
        const check = async (target: Page) => {
          await expect.poll(() => switchFeeds(target)).toEqual([1, 2])
          await expect.poll(() => switchRoute(target, 1)).toEqual(ROUTE)
          expect(await liveLinksAndReroutes(target)).toEqual({
            links: [
              [1, SWITCH_NODE],
              [2, SWITCH_NODE],
            ],
            reroutes: ROUTE.length,
          })
        }
        await bendSwitchInput(page, 1)
        hostSocket.send(host.apply([connect(32, 4, 1)]))
        await waitForApplied(page, hostSocket)
        await check(page)
        await between(page)
        await check(page)

        hostSocket.send(host.apply([connect(33, 5, 1, 'STRING')]))
        await waitForApplied(page, hostSocket)
        await check(page)
        const { saved, reopened } = await saveAndReopen(
          page,
          agentFlagEnabled,
          `agent-refused-${when}-undo`,
        )
        expect(saved.links).toHaveLength(2)
        expect(savedFeeds(saved)).toEqual([1, 2])
        expect(savedRoute(saved, 1)).toEqual(ROUTE)
        expect(saved.extra?.reroutes).toHaveLength(ROUTE.length)
        await check(reopened)
      })
    }

    // A refusal puts the kept cable's reroutes back origin side first. The
    // user bent this cable input side first, so that changes only the order
    // the reroutes are listed in, and Undo must not count it as an edit.
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26077
    test('first Undo restores the shared bend and keeps both Switch branches wired after refusal', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180_000)
      const { host, hostSocket, connectedInputs } = await openFollower(
        page,
        agentFlagEnabled,
        {
          ...seed,
          nodes: [
            ...seed.nodes,
            {
              id: BRANCH_NODE,
              type: SWITCH_TYPE,
              pos: [480, 520],
              size: [240, 100],
              flags: {},
              order: 2,
              mode: 0,
              inputs: SWITCH_INPUTS.map((name) => ({
                name,
                type: 'INT',
                link: null,
              })),
              outputs: [{ name: 'output', type: 'INT', links: [] }],
              properties: {},
              widgets_values: [],
            },
          ],
        },
      )
      await waitForApplied(page, hostSocket)
      const empty = await page.evaluate(() =>
        window.app!.canvasPosToClientPos([900, 760]),
      )
      await page.mouse.click(empty[0], empty[1])
      await altDragCable(page, 1, 'input side', [340, 290])
      await expect.poll(() => switchRoute(page, 1)).toHaveLength(1)
      const original = await switchRoute(page, 1)
      const from = await page.evaluate(() => {
        const app = window.app!
        const [bend] = app.graph.reroutes.values()
        return app.canvasPosToClientPos([bend.pos[0], bend.pos[1]])
      })
      const branch = page
        .locator(`[data-node-id="${BRANCH_NODE}"] .lg-slot--input`)
        .first()
      const box = (await branch.boundingBox())!
      await page.keyboard.down('Shift')
      await page.mouse.move(from[0], from[1])
      await page.mouse.down()
      await page.mouse.move(box.x + 12, box.y + box.height / 2, { steps: 10 })
      await page.mouse.up()
      await page.keyboard.up('Shift')

      async function expectBranches(target: Page, route: number[][]) {
        await expect.poll(() => switchFeeds(target)).toEqual([1, 2])
        await expect
          .poll(() => liveLinksAndReroutes(target))
          .toEqual({
            links: [
              [1, 9],
              [2, 9],
              [2, 10],
            ],
            reroutes: 1,
          })
        await expect.poll(() => switchRoute(target, 1)).toEqual(route)
        await expect
          .poll(() => switchRoute(target, 0, BRANCH_NODE))
          .toEqual(route)
      }
      await expectBranches(page, original)
      // Move the shared bend last so Undo must change both paths without deleting either.
      await page.mouse.move(from[0], from[1])
      await page.mouse.down()
      await page.mouse.move(from[0] + 30, from[1] + 50, { steps: 10 })
      await page.mouse.up()
      await expect.poll(() => switchRoute(page, 1)).not.toEqual(original)
      const moved = await switchRoute(page, 1)
      await expectBranches(page, moved)
      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)
      expect(savedFeeds(host.projection())).toEqual([1, 4])
      await expectBranches(page, moved)
      await page.keyboard.press('ControlOrMeta+z')
      await expectBranches(page, original)
      await expect(connectedInputs).toHaveCount(2)
      await expect(branch).toHaveClass(/lg-slot--connected/)
      const { reopened } = await saveAndReopen(
        page,
        agentFlagEnabled,
        'shared-bend-undo',
      )
      await expectBranches(reopened, original)
    })

    test('after a refused replacement, Undo and Redo take one press per bend', async ({
      page,
      agentFlagEnabled,
    }) => {
      test.setTimeout(180_000)
      const { host, hostSocket, connectedInputs } = await openFollower(
        page,
        agentFlagEnabled,
      )
      // Click empty canvas so the loaded graph is its own Undo step.
      await waitForApplied(page, hostSocket)
      const empty = await page.evaluate(() =>
        window.app!.canvasPosToClientPos([900, 700]),
      )
      await page.mouse.click(empty[0], empty[1])

      // Bend the cable, then bend it again nearer the source.
      await altDragCable(page, 1, 'input side', ROUTE[1])
      await expect.poll(async () => (await switchRoute(page, 1)).length).toBe(1)
      await altDragCable(page, 1, 'origin side', ROUTE[0])
      await expect.poll(async () => (await switchRoute(page, 1)).length).toBe(2)
      const bent = await switchRoute(page, 1)

      hostSocket.send(host.apply([connect(32, 4, 1)]))
      await waitForApplied(page, hostSocket)
      expect(savedFeeds(host.projection())).toEqual([1, 4])
      await expect.poll(() => switchFeeds(page)).toEqual([1, 2])
      await expect.poll(() => switchRoute(page, 1)).toEqual(bent)

      // Each press takes back one bend, and the cable stays plugged in.
      const bends = async () => (await switchRoute(page, 1)).length
      await page.keyboard.press('ControlOrMeta+z')
      await expect.poll(bends).toBe(1)
      await expect.poll(() => switchFeeds(page)).toEqual([1, 2])
      await page.keyboard.press('ControlOrMeta+z')
      await expect.poll(bends).toBe(0)
      await expect.poll(() => switchFeeds(page)).toEqual([1, 2])
      await expect(connectedInputs).toHaveCount(SWITCH_INPUTS.length)
      await page.keyboard.press('ControlOrMeta+y')
      await expect.poll(bends).toBe(1)
      await page.keyboard.press('ControlOrMeta+y')
      await expect.poll(() => switchRoute(page, 1)).toEqual(bent)
      await expect.poll(() => switchFeeds(page)).toEqual([1, 2])

      // An accepted replacement still takes the bent cable and its reroutes.
      hostSocket.send(host.apply([connect(34, 3, 0)]))
      await waitForApplied(page, hostSocket)
      await expect
        .poll(() => switchFeeds(page), { timeout: 5_000 })
        .toEqual([3, 4])
      expect(await liveLinksAndReroutes(page)).toEqual({
        links: [
          [3, SWITCH_NODE],
          [4, SWITCH_NODE],
        ],
        reroutes: 0,
      })
      await expect(connectedInputs).toHaveCount(SWITCH_INPUTS.length)

      const { saved, reopened } = await saveAndReopen(
        page,
        agentFlagEnabled,
        'agent-refused-bend-undo',
      )
      expect(saved.links).toHaveLength(2)
      expect(savedFeeds(saved)).toEqual([3, 4])
      expect(saved.extra?.reroutes ?? []).toHaveLength(0)
      await expect.poll(() => switchFeeds(reopened)).toEqual([3, 4])
      expect((await liveLinksAndReroutes(reopened)).reroutes).toBe(0)
    })

    for (const edits of [
      [connect(32, 4, 1)],
      [connect(32, 5, 1, 'STRING'), connect(33, 4, 1)],
    ]) {
      test(`an accepted replacement removes the bent cable and its reroutes after ${edits.length} refusal(s)`, async ({
        page,
        agentFlagEnabled,
      }) => {
        test.setTimeout(150_000)
        const { host, hostSocket } = await openFollower(page, agentFlagEnabled)
        await bendSwitchInput(page, 1)

        await refuseReplacements(page, host, hostSocket, edits)
        hostSocket.send(host.apply([connect(34, 3, 0)]))
        await waitForApplied(page, hostSocket)

        await expect
          .poll(() => switchFeeds(page), { timeout: 5_000 })
          .toEqual([3, 4])
        // One cable per input, and the bent cable's reroutes went with it.
        expect(await liveLinksAndReroutes(page)).toEqual({
          links: [
            [3, SWITCH_NODE],
            [4, SWITCH_NODE],
          ],
          reroutes: 0,
        })

        const { saved, reopened } = await saveAndReopen(
          page,
          agentFlagEnabled,
          `agent-bent-feed-replaced-${edits.length}`,
        )
        expect(savedFeeds(saved)).toEqual([3, 4])
        expect(saved.links).toHaveLength(2)
        expect(saved.extra?.reroutes ?? []).toHaveLength(0)
        expect((await liveLinksAndReroutes(reopened)).reroutes).toBe(0)
        await expect.poll(() => switchFeeds(reopened)).toEqual([3, 4])
      })
    }
  },
)
