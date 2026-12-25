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
import { AgentPanel } from '@e2e/fixtures/components/AgentPanel'
import {
  AGENT_SUBGRAPH_HOST_ID,
  AGENT_SUBGRAPH_INITIAL_TEXT,
  AGENT_SUBGRAPH_TWIN_TEXT,
  AGENT_SUBGRAPH_WORKFLOW_ID,
  agentSubgraphHostDocFor,
  agentSubgraphNodeDefs,
  agentSubgraphTwinPromptsWorkflow,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import { loadSeedIntoActiveTab } from '@e2e/fixtures/utils/seedActiveTab'
import { VueNodeHelpers } from '@e2e/fixtures/VueNodeHelpers'
import type { Browser, Page } from '@playwright/test'
import { expect } from '@playwright/test'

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

    test('reopening a renumbered canvas keeps a local deletion and adds the later peer prompt once', async ({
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

    test('a peer replacement of the same type keeps its own links and widget values', async ({
      browser,
      agentFlagEnabled,
    }) => {
      test.setTimeout(90000)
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
      const fresh = await openTwoTabs(browser, agentFlagEnabled, host)
      try {
        // The stale second prompt stays: removing a node absent from the
        // document needs a durable seed mapping (the isolated deletion case).
        const expected = (text: string) => [
          at(FIRST_POS, AGENT_SUBGRAPH_INITIAL_TEXT),
          at(SECOND_POS, AGENT_SUBGRAPH_TWIN_TEXT),
          at(REPLACEMENT_POS, text, true),
        ]
        await expectEveryTab(fresh.tabs, expected('replacement prompt'))
        fresh.broadcast(setText(host, 50, 'edited replacement'))
        await expectEveryTab(fresh.tabs, expected('edited replacement'))
      } finally {
        await fresh.close()
      }
    })
  },
)
