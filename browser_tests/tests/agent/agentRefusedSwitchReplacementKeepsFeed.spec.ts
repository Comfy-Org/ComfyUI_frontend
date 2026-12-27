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
import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/recordedGraphOperation'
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

/** The points the cable into Switch input `slot` runs through, live. */
function switchRoute(page: Page, slot: number) {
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
    [toNodeId(SWITCH_NODE), slot] as const,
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

async function openFollower(page: Page, agentFlagEnabled: boolean) {
  const host = new HostDoc(WORKFLOW_ID, seed, catalog)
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

test.describe(
  'Agent replacement of a Switch input',
  { tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'] },
  () => {
    // FRONT-5426 https://github.com/Comfy-Org/ComfyUI_frontend/pull/26077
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
