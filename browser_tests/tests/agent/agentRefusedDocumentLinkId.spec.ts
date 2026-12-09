/**
 * An agent document link whose id is already held by a link inside a
 * subgraph definition must be refused, not given a new live id.
 *
 * Fix: https://github.com/Comfy-Org/ComfyUI_frontend/pull/20877
 * Unit coverage: https://github.com/Comfy-Org/ComfyUI_frontend/pull/24999
 * Linear: https://linear.app/comfyorg/issue/FRONT-3580
 *
 * Before #20877 the follower reminted the colliding link under a fresh live
 * id. That drew a wire the document does not have at that id, and a later
 * local delete of its target sent the reminted id back to the host, which
 * deleted an unrelated document link. These cases drive the real follower
 * and assert what the canvas shows.
 */
import { expect } from '@playwright/test'

import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

import {
  BLANK_WORKFLOW,
  agentTest as test,
  bootAgentApp,
  loadIntoBootWorkflow,
  mockAgentTurnApi,
  mockWorkflowPersistence
} from '@e2e/fixtures/agentPanelFixture'
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import { AgentFollowerHostSocket } from '@e2e/fixtures/agentFollowerHostSocket'
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'

const SOURCE_TYPE = 'AgentLinkIdSource'
const SINK_TYPE = 'AgentLinkIdSink'
const SUBGRAPH_ID = '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e01'

const REFUSED_SOURCE = 1
const REFUSED_SINK = 2
const FREE_SOURCE = 3
const FREE_SINK = 4
const SUBGRAPH_HOST = 5
const INTERIOR_SOURCE = 101
const INTERIOR_SINK = 102
const MARKER_NODE = 6

/** Held by the interior link, so the agent's root link with this id collides. */
const OCCUPIED_LINK_ID = 1
const FREE_LINK_ID = 2

const nodeDefs: Record<string, ComfyNodeDef> = {
  [SOURCE_TYPE]: {
    name: SOURCE_TYPE,
    display_name: 'Agent Link Id Source',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: false,
    output: ['IMAGE'],
    output_is_list: [false],
    output_name: ['IMAGE'],
    input: {},
    input_order: {}
  },
  [SINK_TYPE]: {
    name: SINK_TYPE,
    display_name: 'Agent Link Id Sink',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: true,
    output: [],
    output_is_list: [],
    output_name: [],
    input: { required: { image: ['IMAGE', {}] } },
    input_order: { required: ['image'] }
  }
}

const catalog: WidgetCatalog = {
  types: {
    [SOURCE_TYPE]: { widget_order: [] },
    [SINK_TYPE]: { widget_order: [] }
  }
}

function sourceNode(id: number, pos: [number, number], links: number[] = []) {
  return {
    id,
    type: SOURCE_TYPE,
    pos,
    size: [240, 60] as [number, number],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [],
    outputs: [{ name: 'IMAGE', type: 'IMAGE', links }],
    properties: {},
    widgets_values: []
  }
}

function sinkNode(
  id: number,
  pos: [number, number],
  link: number | null = null
) {
  return {
    id,
    type: SINK_TYPE,
    pos,
    size: [240, 60] as [number, number],
    flags: {},
    order: 1,
    mode: 0,
    inputs: [{ name: 'image', type: 'IMAGE', link }],
    outputs: [],
    properties: {},
    widgets_values: []
  }
}

const seed: WorkflowJSON = {
  nodes: [
    sourceNode(REFUSED_SOURCE, [80, 80]),
    sinkNode(REFUSED_SINK, [480, 80]),
    sourceNode(FREE_SOURCE, [80, 280]),
    sinkNode(FREE_SINK, [480, 280]),
    {
      id: SUBGRAPH_HOST,
      type: SUBGRAPH_ID,
      pos: [880, 180],
      size: [240, 80],
      flags: {},
      order: 2,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: []
    }
  ],
  links: [],
  groups: [],
  definitions: {
    subgraphs: [
      {
        id: SUBGRAPH_ID,
        version: 1,
        state: {
          lastGroupId: 0,
          lastNodeId: INTERIOR_SINK,
          lastLinkId: OCCUPIED_LINK_ID,
          lastRerouteId: 0
        },
        revision: 0,
        config: {},
        name: 'Link Id Holder',
        inputNode: { id: -10, bounding: [0, 200, 120, 60] },
        outputNode: { id: -20, bounding: [900, 200, 120, 60] },
        inputs: [],
        outputs: [],
        widgets: [],
        nodes: [
          sourceNode(INTERIOR_SOURCE, [200, 200], [OCCUPIED_LINK_ID]),
          sinkNode(INTERIOR_SINK, [560, 200], OCCUPIED_LINK_ID)
        ],
        groups: [],
        links: [
          {
            id: OCCUPIED_LINK_ID,
            origin_id: INTERIOR_SOURCE,
            origin_slot: 0,
            target_id: INTERIOR_SINK,
            target_slot: 0,
            type: 'IMAGE'
          }
        ],
        extra: {}
      }
    ]
  },
  config: {},
  extra: {},
  version: 0.4
}

const connect = (
  linkId: number,
  from: number,
  to: number
): Parameters<HostDoc['apply']>[0][number] => ({
  op: 'connect',
  link_id: linkId,
  from_node: from,
  from_slot: 0,
  to_node: to,
  to_slot: 0,
  link_type: 'IMAGE'
})

const addMarker = (): Parameters<HostDoc['apply']>[0][number] => ({
  op: 'add_node',
  node_id: MARKER_NODE,
  class_type: SOURCE_TYPE,
  pos: [80, 480],
  node: sourceNode(MARKER_NODE, [80, 480])
})

async function bootFollower(
  page: Parameters<typeof bootAgentApp>[0],
  agentFlagEnabled: boolean,
  ids: { workflow: string; thread: string; message: string }
) {
  const host = new HostDoc(ids.workflow, seed, catalog)
  const hostSocket = new AgentFollowerHostSocket(
    page,
    ids.workflow,
    host,
    'apply'
  )
  await hostSocket.install()
  await page.setViewportSize({ width: 1920, height: 1280 })
  await bootAgentApp(page, agentFlagEnabled, {
    objectInfo: nodeDefs,
    settings: {
      'Comfy.VueNodes.Enabled': true,
      'Comfy.Graph.CanvasInfo': false
    },
    beforeNavigate: async (page) => {
      await mockAgentTurnApi(page, {
        thread_id: ids.thread,
        message_id: ids.message,
        workflow_id: ids.workflow
      })
      await mockWorkflowPersistence(page, ids.workflow)
    }
  })
  await loadIntoBootWorkflow(page, BLANK_WORKFLOW)

  const agentPanel = new AgentPanel(page)
  await agentPanel.open()
  await agentPanel.sendMessage('wire the sources into the sinks')
  await hostSocket.waitForSubscribe()

  const vueNodes = new VueNodeHelpers(page)
  for (const id of SEED_NODES)
    await expect(vueNodes.getNodeLocator(String(id))).toBeVisible({
      timeout: 30_000
    })

  const inputWired = (nodeId: number) =>
    vueNodes.isSlotConnected(vueNodes.getInputSlotRow(String(nodeId), 0))
  const docOps = () =>
    hostSocket
      .clientDocFrames()
      .filter((frame) => frame.type === 'doc_ops')
      .flatMap((frame) => frame.ops)

  return { host, hostSocket, vueNodes, inputWired, docOps }
}

const SEED_NODES = [
  REFUSED_SOURCE,
  REFUSED_SINK,
  FREE_SOURCE,
  FREE_SINK,
  SUBGRAPH_HOST
]

test.describe(
  'Agent follower refuses a document link whose id a subgraph link holds',
  { tag: ['@cloud', '@agent', '@canvas', '@vue-nodes'] },
  () => {
    test('does not draw the colliding link, before or after a reconnect, and keeps the subgraph wire', async ({
      page,
      agentFlagEnabled
    }) => {
      test.setTimeout(120_000)
      const { host, hostSocket, vueNodes, inputWired, docOps } =
        await bootFollower(page, agentFlagEnabled, {
          workflow: '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e10',
          thread: '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e11',
          message: '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e12'
        })

      await test.step('the agent wires a link whose id the subgraph link holds, then a free one', async () => {
        hostSocket.send(
          host.apply([connect(OCCUPIED_LINK_ID, REFUSED_SOURCE, REFUSED_SINK)])
        )
        // A marker node behind the colliding link: once it renders, the
        // link ahead of it on the same channel has been applied or refused.
        hostSocket.send(host.apply([addMarker()]))
        await expect(vueNodes.getNodeLocator(String(MARKER_NODE))).toBeVisible({
          timeout: 30_000
        })
      })

      await test.step('the colliding link is not drawn under another id', async () => {
        expect(await inputWired(REFUSED_SINK)).toBe(false)
      })

      await test.step('a reconnect catch-up keeps every node and still does not draw it', async () => {
        const subscribes = () =>
          hostSocket
            .clientDocFrames()
            .filter((frame) => frame.type === 'doc_subscribe').length
        const before = subscribes()
        await hostSocket.beginAgentOutage()
        hostSocket.endAgentOutage()
        await expect
          .poll(subscribes, { timeout: 30_000 })
          .toBeGreaterThan(before)
        for (const id of [...SEED_NODES, MARKER_NODE])
          await expect(vueNodes.getNodeLocator(String(id))).toBeVisible()
        expect(await inputWired(REFUSED_SINK)).toBe(false)
      })

      await test.step('a later free link is still drawn', async () => {
        hostSocket.send(
          host.apply([connect(FREE_LINK_ID, FREE_SOURCE, FREE_SINK)])
        )
        await expect
          .poll(() => inputWired(FREE_SINK), { timeout: 30_000 })
          .toBe(true)
        expect(await inputWired(REFUSED_SINK)).toBe(false)
      })

      await test.step('the follower wrote nothing back and the host still holds the link', () => {
        expect(docOps()).toEqual([])
        expect(host.link(OCCUPIED_LINK_ID)).toEqual([
          OCCUPIED_LINK_ID,
          REFUSED_SOURCE,
          0,
          REFUSED_SINK,
          0,
          'IMAGE'
        ])
      })

      await test.step('inside the subgraph, the wire holding the id is intact', async () => {
        await vueNodes.enterSubgraph(String(SUBGRAPH_HOST))
        await expect(
          vueNodes.getNodeLocator(String(INTERIOR_SINK))
        ).toBeVisible()
        await expect
          .poll(() => inputWired(INTERIOR_SINK), { timeout: 15_000 })
          .toBe(true)
      })
    })

    test("deleting the refused link's target does not remove an unrelated wire", async ({
      page,
      agentFlagEnabled
    }) => {
      test.setTimeout(120_000)
      const { host, hostSocket, vueNodes, inputWired, docOps } =
        await bootFollower(page, agentFlagEnabled, {
          workflow: '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e20',
          thread: '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e21',
          message: '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e22'
        })

      await test.step('the agent wires the colliding link', async () => {
        hostSocket.send(
          host.apply([connect(OCCUPIED_LINK_ID, REFUSED_SOURCE, REFUSED_SINK)])
        )
        hostSocket.send(host.apply([addMarker()]))
        await expect(vueNodes.getNodeLocator(String(MARKER_NODE))).toBeVisible({
          timeout: 30_000
        })
        expect(await inputWired(REFUSED_SINK)).toBe(false)
      })

      // The host accepts a second link the page has not received yet, the
      // way a link lands while a user is mid-edit.
      const freeLinkFrame = host.apply([
        connect(FREE_LINK_ID, FREE_SOURCE, FREE_SINK)
      ])

      await test.step("meanwhile the user deletes the refused link's target node", async () => {
        await vueNodes.deleteNode(String(REFUSED_SINK))
        await expect(vueNodes.getNodeLocator(String(REFUSED_SINK))).toHaveCount(
          0
        )
        await expect
          .poll(docOps, { timeout: 15_000 })
          .toContain(`delete_node:${REFUSED_SINK}`)
      })

      await test.step('the unrelated link survives in the document', () => {
        expect(host.link(OCCUPIED_LINK_ID)).toBeUndefined()
        expect(host.link(FREE_LINK_ID)).toEqual([
          FREE_LINK_ID,
          FREE_SOURCE,
          0,
          FREE_SINK,
          0,
          'IMAGE'
        ])
      })

      await test.step('and is drawn once it reaches the page', async () => {
        hostSocket.send(freeLinkFrame)
        await expect
          .poll(() => inputWired(FREE_SINK), { timeout: 30_000 })
          .toBe(true)
      })
    })
  }
)
