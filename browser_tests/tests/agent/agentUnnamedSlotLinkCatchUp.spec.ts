import { readFile } from 'node:fs/promises'

import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import type { AgentConversationHarness } from '@e2e/fixtures/agentConversationFixture'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import { deleteNode } from '@e2e/fixtures/data/agent/agentRemoteApply'
import {
  AGENT_SUBGRAPH_HOST_ID,
  agentSubgraphNodeDefs,
} from '@e2e/fixtures/data/agent/agentSubgraphFollower'
import type { Locator, Page, Request } from '@playwright/test'
import { expect } from '@playwright/test'

import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'

// A saved cable into a custom node's second input must stay on that input
// when the agent canvas rebuilds the node from the shared document, here when
// the node's first input has no name and the second is named ''.
// Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26081#discussion_r5058891462

const NODE_TYPE = 'SyntheticGrowingInputs'
const WORKFLOW_NAME = 'Unnamed Slot Links'

// Declares no inputs, like a custom node that grows inputs on connect: the
// workflow's inputs are the only source of its slots.
const nodeDef: ComfyNodeDef = {
  name: NODE_TYPE,
  display_name: 'Synthetic Growing Inputs',
  description: '',
  category: 'testing',
  python_module: 'browser_tests.agentUnnamedSlotLinkCatchUp',
  output_node: true,
  output: [],
  output_is_list: [],
  output_name: [],
  input: { required: {} },
  input_order: { required: [] },
}

function seedGraph(inputs: unknown[]): Pick<WorkflowJSON, 'nodes' | 'links'> {
  return {
    nodes: [
      {
        id: 1,
        type: 'EmptyLatentImage',
        pos: [0, 0],
        size: [315, 106],
        inputs: [],
        outputs: [{ name: 'LATENT', type: 'LATENT', links: [1] }],
        widgets_values: [512, 512, 1],
      },
      {
        id: 2,
        type: NODE_TYPE,
        pos: [450, 0],
        size: [240, 80],
        inputs,
        outputs: [],
        widgets_values: [],
      },
    ],
    links: [[1, 1, 0, 2, 1, 'LATENT']],
  }
}

type CanvasView = {
  node2: boolean
  inputLinks: (number | null)[]
  links: number[][]
}

function canvas(page: Page): Promise<CanvasView> {
  return page.evaluate(() => {
    const graph = window.app!.graph
    const node = graph.nodes.find((candidate) => String(candidate.id) === '2')
    return {
      node2: node != null,
      inputLinks: node ? node.inputs.map((input) => input.link ?? null) : [],
      links: [...graph.links.values()].map((link) => [
        Number(link.id),
        Number(link.origin_id),
        link.origin_slot,
        Number(link.target_id),
        link.target_slot,
      ]),
    }
  })
}

const CABLE_ON_INPUT_1: CanvasView = {
  node2: true,
  inputLinks: [null, 1],
  links: [[1, 1, 0, 2, 1]],
}

function isWorkflowSave(request: Request): boolean {
  return (
    ['POST', 'PUT'].includes(request.method()) &&
    decodeURIComponent(new URL(request.url()).pathname).startsWith(
      '/api/userdata/workflows/',
    )
  )
}

// A host edit pushed after a catch-up. It renders only once every frame
// before it, the catch-up included, has been applied.
const CATCH_UP_BARRIER = {
  op: 'add_node' as const,
  node_id: 90,
  class_type: 'EmptyLatentImage',
  pos: [0, 300] as [number, number],
  node: {
    id: 90,
    type: 'EmptyLatentImage',
    pos: [0, 300] as [number, number],
    size: [315, 106] as [number, number],
    inputs: [],
    outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
    widgets_values: [512, 512, 1],
  },
}

function canvasHasNode(page: Page, nodeId: number): Promise<boolean> {
  return page.evaluate(
    (id) => window.app!.graph.nodes.some((node) => Number(node.id) === id),
    nodeId,
  )
}

// The saved copy lacks node 2 while the shared document still holds it, so
// only the agent canvas's catch-up can put the node and its cable back.
function withoutNode2(saved: string): string {
  const workflow = JSON.parse(saved) as {
    nodes: { id: number; outputs?: { links?: number[] | null }[] }[]
    links: unknown[]
  }
  workflow.nodes = workflow.nodes.filter((node) => node.id !== 2)
  for (const node of workflow.nodes)
    for (const output of node.outputs ?? []) output.links = []
  workflow.links = []
  return JSON.stringify(workflow)
}

async function rebuildTarget(
  agentConversation: AgentConversationHarness,
  page: Page,
) {
  test.setTimeout(150_000)
  const saves: string[] = []
  page.on('request', (request) => {
    if (isWorkflowSave(request)) saves.push(request.postData() ?? '')
  })
  const reopen = async () => {
    const before = agentConversation.subscribeCount()
    await page.reload({ waitUntil: 'domcontentloaded' })
    await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
    const tab = agentConversation.topbar.getWorkflowTab(WORKFLOW_NAME)
    await expect(tab).toBeVisible({ timeout: 30_000 })
    await tab.click()
    await agentConversation.sendPrompt()
    await expect
      .poll(() => agentConversation.subscribeCount(), { timeout: 30_000 })
      .toBeGreaterThan(before)
  }

  await test.step('bind the workflow and save it', async () => {
    await agentConversation.persistSavedWorkflow()
    await agentConversation.sendPrompt()
    await agentConversation.replayResponse()
    await agentConversation.waitForTurnComplete()
    await expect
      .poll(() => agentConversation.subscribeCount())
      .toBeGreaterThan(0)
    await expect.poll(() => canvas(page)).toEqual(CABLE_ON_INPUT_1)
    await agentConversation.topbar.saveWorkflowAs(WORKFLOW_NAME)
    await expect.poll(() => saves.length).toBeGreaterThan(0)
  })

  await test.step('the agent canvas rebuilds the node from catch-up', async () => {
    const original = saves.at(-1)!
    agentConversation.replaceInSavedWorkflow(original, withoutNode2(original))
    await reopen()
    await expect
      .poll(() => canvas(page), { timeout: 15_000 })
      .toEqual(CABLE_ON_INPUT_1)
  })

  return { saves, reopen }
}

const SUBGRAPH_HOST_ID = String(AGENT_SUBGRAPH_HOST_ID)

// The mixed-input graph beside an unlinked subgraph host, whose deletion a
// second view inside its definition can refuse.
function seedWithSubgraphHost(): Pick<WorkflowJSON, 'nodes' | 'links'> {
  const graph = seedGraph([{ link: null }, { name: '', type: '*', link: 1 }])
  const subgraphHost = structuredClone(subgraphWorkflow.nodes[0])
  subgraphHost.pos = [900, 300]
  return { ...graph, nodes: [...graph.nodes, subgraphHost] }
}

type StuckViewWindow = Window & {
  __stuckView?: LGraphCanvas
  __leaveAttempts?: number
}

// A second canvas inside the host's definition that cannot leave it, so the
// graph refuses to remove the host until that view closes.
function openStuckView(page: Page, hostId: string) {
  return page.evaluate((hostId) => {
    const win = window as StuckViewWindow
    const element = document.createElement('canvas')
    element.style.cssText =
      'position:fixed;bottom:0;right:0;width:320px;pointer-events:none'
    document.body.append(element)
    const view = new window.LGraphCanvas!(element, window.app!.graph, {
      skip_events: true,
    })
    const host = view.graph?.nodes.find((node) => String(node.id) === hostId)
    if (!host?.isSubgraphNode()) throw new Error('Missing subgraph host')
    view.openSubgraph(host.subgraph, host)
    if (view.graph !== host.subgraph) throw new Error('View did not enter')
    win.__leaveAttempts = 0
    view.setGraph = () => {
      win.__leaveAttempts = (win.__leaveAttempts ?? 0) + 1
      throw new Error('Cannot leave')
    }
    win.__stuckView = view
  }, hostId)
}

function stuckViewLeaveAttempts(page: Page) {
  return page.evaluate(() => (window as StuckViewWindow).__leaveAttempts)
}

// Closes the second view the way a disposed canvas does.
function closeStuckView(page: Page) {
  return page.evaluate(() => {
    const win = window as StuckViewWindow
    const view = win.__stuckView!
    delete (view as Partial<LGraphCanvas>).setGraph
    view.stopRendering()
    view.unbindEvents()
    view.graph?.detachCanvas(view)
    view.canvas.remove()
    delete win.__stuckView
  })
}

async function expectConnected(row: Locator) {
  await expect(row).toBeVisible()
  await expect(row).toHaveClass(/lg-slot--connected/)
}

// Node 2's one remaining input shows the cable from node 90; node 1 has none.
async function expectVisibleCables(agent: AgentConversationHarness) {
  const connected = /lg-slot--connected/
  await expect(agent.vueNodes.getInputSlotRow('2', 0)).toHaveClass(connected)
  await expect(agent.vueNodes.getInputSlotRow('2', 1)).toHaveCount(0)
  await expect(agent.vueNodes.getOutputSlotRow('90', 0)).toHaveClass(connected)
  await expect(agent.vueNodes.getOutputSlotRow('1', 0)).not.toHaveClass(
    connected,
  )
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059431151
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059431157
test.describe(
  'Agent canvas with growing mixed inputs',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      extraNodeDefs: { [NODE_TYPE]: nodeDef },
      humanOpsHost: 'apply',
      seedGraph: seedGraph([{ link: null }, { name: '', type: '*', link: 1 }]),
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085
    test.describe('Pending local replacements', () => {
      test.use({ humanOpsHost: 'hold' })

      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5060180966
      test('keeps the shifted blank replacement through catch-up and clears the unrelated cable', async ({
        agentConversation: agent,
        page,
      }) => {
        const { saves, reopen } = await rebuildTarget(agent, page)
        agent.pushHostOps([CATCH_UP_BARRIER])
        await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
        const held = agent.heldHumanOpCount()
        await page.evaluate(() => {
          const nodes = window.app!.graph.nodes
          const sink = nodes.find((n) => Number(n.id) === 2)!
          if (sink.isSubgraphNode()) throw new Error('unexpected subgraph')
          sink.addInput('', '*', { widget: { name: '' } })
          nodes.find((n) => Number(n.id) === 1)!.connect(0, sink, 2)
        })
        await expect.poll(() => agent.heldHumanOpCount()).toBeGreaterThan(held)
        await page.evaluate(() => {
          const nodes = window.app!.graph.nodes
          const sink = nodes.find((n) => Number(n.id) === 2)!
          if (sink.isSubgraphNode()) throw new Error('unexpected subgraph')
          nodes.find((n) => Number(n.id) === 90)!.connect(0, sink, 2)
          sink.removeInput(0)
          sink.addInput('', '*')
          nodes.find((n) => Number(n.id) === 1)!.connect(0, sink, 2)
        })
        const edited = await canvas(page)
        const replacement = edited.inputLinks[1]
        expect(edited.inputLinks).toEqual([
          1,
          expect.any(Number),
          expect.any(Number),
        ])
        // A reset projects the full document and removes absent cables.
        const before = agent.subscribeCount()
        agent.applyOpsOnHostUnsent([
          {
            ...CATCH_UP_BARRIER,
            node_id: 91,
            node: { ...CATCH_UP_BARRIER.node, id: 91 },
          },
        ])
        agent.sendDocumentReset(agent.conversation.workflow.id)
        await expect.poll(() => agent.subscribeCount()).toBeGreaterThan(before)
        await expect.poll(() => canvasHasNode(page, 91)).toBe(true)
        const expected = [
          [1, 1, 0, 2, 0],
          [replacement, 90, 0, 2, 1],
        ]
        await expect
          .poll(() => canvas(page))
          .toEqual({
            node2: true,
            inputLinks: [1, replacement, null],
            links: expected,
          })
        const saved = zComfyWorkflow.parse(
          JSON.parse(await saveWorkflow(page, saves)),
        )
        expect(saved.links.map((link) => link.slice(0, 5))).toEqual(expected)
        // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#issuecomment-8154622400
        await expect
          .poll(() => {
            while (agent.heldHumanOpCount() > 0) agent.releaseHeldHumanOps()
            return agent.hostLinks().map((link) => link.map(Number))
          })
          .toEqual([
            [1, 1, 0, 2, 1],
            [replacement, 90, 0, 2, 2],
          ])
        expect(agent.heldHumanOpCount()).toBe(0)
        await reopen()
        await expect
          .poll(() => canvas(page))
          .toEqual({
            node2: true,
            inputLinks: [1, replacement, null],
            links: expected,
          })
        await expectConnected(agent.vueNodes.getInputSlotRow('2', 0))
        await expectConnected(agent.vueNodes.getInputSlotRow('2', 1))
        await expectConnected(agent.vueNodes.getOutputSlotRow('1', 0))
        await expectConnected(agent.vueNodes.getOutputSlotRow('90', 0))
      })

      test('keeps a deferred replacement on input 1 in both reopened tabs', async ({
        agentConversation: agent,
        page,
      }) => {
        const { saves } = await rebuildTarget(agent, page)
        agent.pushHostOps([CATCH_UP_BARRIER])
        await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
        await page.evaluate(() => {
          const nodes = window.app!.graph.nodes
          const target = nodes.find((node) => Number(node.id) === 2)!
          nodes.find((node) => Number(node.id) === 90)!.connect(0, target, 1)
        })
        await expect
          .poll(() => canvas(page))
          .toEqual({
            node2: true,
            inputLinks: [null, expect.any(Number)],
            links: [[expect.any(Number), 90, 0, 2, 1]],
          })
        await expect.poll(() => agent.heldHumanOpCount()).toBeGreaterThan(0)
        agent.releaseHeldHumanOps()
        expect(agent.heldHumanOpCount()).toBe(0)
        const before = saves.length
        await page.evaluate(() =>
          window.app!.extensionManager.command.execute('Comfy.SaveWorkflow'),
        )
        await expect.poll(() => saves.length).toBeGreaterThan(before)
        await page.evaluate(() =>
          window.app!.extensionManager.command.execute(
            'Comfy.DuplicateWorkflow',
          ),
        )
        await expect(agent.topbar.tabs).toHaveCount(2)
        const copy = 'Mixed Copy'
        await agent.topbar.saveWorkflowAs(copy)
        await expect
          .poll(() => agent.savedWorkflowPath())
          .toBe('workflows/Mixed Copy.json')
        await page.reload({ waitUntil: 'domcontentloaded' })
        const checkReopenedTab = async (name: string) => {
          await agent.topbar.getWorkflowTab(name).click()
          const first = agent.vueNodes.getInputSlotRow('2', 0)
          const second = agent.vueNodes.getInputSlotRow('2', 1)
          await expect(first).toBeVisible()
          await expect(first).not.toHaveClass(/lg-slot--connected/)
          await expect(second).toBeVisible()
          await expect(second).toHaveClass(/lg-slot--connected/)
          const download = page.waitForEvent('download')
          await agent.topbar.exportWorkflow(name)
          const file = test.info().outputPath(name + '.json')
          await (await download).saveAs(file)
          const workflow = zComfyWorkflow.parse(
            JSON.parse(await readFile(file, 'utf8')),
          )
          const target = workflow.nodes.find((node) => node.id === 2)
          expect(target?.inputs).toMatchObject([
            { link: null },
            { name: '', link: expect.any(Number) },
          ])
          expect(workflow.links).toEqual([
            [target?.inputs?.[1].link, 90, 0, 2, 1, 'LATENT'],
          ])
        }
        await checkReopenedTab(WORKFLOW_NAME)
        await checkReopenedTab(copy)
      })

      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085
      test.describe('while an open subgraph view refuses an agent deletion', () => {
        test.use({
          extraNodeDefs: { ...agentSubgraphNodeDefs, [NODE_TYPE]: nodeDef },
          seedGraph: seedWithSubgraphHost(),
          seedPassthrough: { definitions: subgraphWorkflow.definitions },
        })

        test('keeps the shifted blank replacement when the refused deletion replays', async ({
          agentConversation: agent,
          page,
        }) => {
          const { saves, reopen } = await rebuildTarget(agent, page)
          const host = agent.vueNodes.getNodeLocator(SUBGRAPH_HOST_ID)
          await expect(host).toBeVisible()
          agent.pushHostOps([CATCH_UP_BARRIER])
          await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
          await page.evaluate(() => {
            const nodes = window.app!.graph.nodes
            const sink = nodes.find((n) => Number(n.id) === 2)!
            nodes.find((n) => Number(n.id) === 90)!.connect(0, sink, 1)
          })
          await expect.poll(() => agent.heldHumanOpCount()).toBeGreaterThan(0)
          await page.evaluate(() => {
            const sink = window.app!.graph.nodes.find(
              (n) => Number(n.id) === 2,
            )!
            sink.removeInput(0)
          })
          const [replacement] = (await canvas(page)).inputLinks
          expect(replacement).toEqual(expect.any(Number))
          const expected = [[replacement, 90, 0, 2, 0]]
          const settled = {
            node2: true,
            inputLinks: [replacement],
            links: expected,
          }
          await expect.poll(() => canvas(page)).toEqual(settled)

          await test.step('a second view refuses the agent deleting the subgraph host', async () => {
            await openStuckView(page, SUBGRAPH_HOST_ID)
            agent.pushHostOps([deleteNode(AGENT_SUBGRAPH_HOST_ID)])
            await expect.poll(() => stuckViewLeaveAttempts(page)).toBe(2)
            await expect(host).toBeVisible()
            await expect.poll(() => canvas(page)).toEqual(settled)
          })

          await test.step('closing the view replays the deletion and keeps every cable', async () => {
            await closeStuckView(page)
            await expect(host).toBeHidden()
            await expect.poll(() => canvas(page)).toEqual(settled)
            await expectVisibleCables(agent)
          })

          await test.step('the host takes the edits and the reopened workflow shows the same cables', async () => {
            // The document still addresses the cable by its document slot.
            await expect
              .poll(() => {
                agent.releaseHeldHumanOps()
                return agent.hostLinks().map((link) => link.map(Number))
              })
              .toEqual([[replacement, 90, 0, 2, 1]])
            expect(agent.heldHumanOpCount()).toBe(0)
            const saved = zComfyWorkflow.parse(
              JSON.parse(await saveWorkflow(page, saves)),
            )
            expect(
              saved.nodes.map((node) => Number(node.id)).sort((a, b) => a - b),
            ).toEqual([1, 2, 90])
            expect(saved.links.map((link) => link.slice(0, 5))).toEqual(
              expected,
            )
            await reopen()
            await expect(host).toBeHidden()
            await expect.poll(() => canvas(page)).toEqual(settled)
            await expectVisibleCables(agent)
          })
        })
      })
    })

    test('preserves both cables after a local connection grows the node and the workflow reopens', async ({
      agentConversation,
      page,
    }) => {
      const { saves, reopen } = await rebuildTarget(agentConversation, page)
      agentConversation.pushHostOps([CATCH_UP_BARRIER])
      await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
      const beforeOps = agentConversation.humanOps().length
      await page.evaluate(() => {
        const graph = window.app!.graph
        const target = graph.nodes.find((node) => Number(node.id) === 2)!
        const original = target.onConnectionsChange
        target.onConnectionsChange = function (...args) {
          original?.apply(this, args)
          if (args[2] && this.inputs.length === 2) this.addInput('next', '*')
        }
        graph.nodes
          .find((node) => Number(node.id) === 90)!
          .connect(0, target, 0)
      })
      await agentConversation.waitForHumanOps(beforeOps + 1)
      const edited = await canvas(page)
      const local = edited.inputLinks[0]
      expect(local).toEqual(expect.any(Number))
      expect(edited.inputLinks).toEqual([local, 1, null])
      expect(edited.links).toContainEqual([local, 90, 0, 2, 0])
      expect(edited.links).toContainEqual([1, 1, 0, 2, 1])
      const before = saves.length
      await page.evaluate(() =>
        window.app!.extensionManager.command.execute('Comfy.SaveWorkflow'),
      )
      await expect.poll(() => saves.length).toBeGreaterThan(before)
      const saved = saves.at(-1)!
      const tuples: unknown[][] = JSON.parse(saved).links
      expect(tuples.map((tuple) => tuple.slice(0, 5))).toEqual(
        expect.arrayContaining(edited.links),
      )
      await reopen()
      await expect.poll(() => canvas(page), { timeout: 15_000 }).toEqual(edited)
      agentConversation.replaceInSavedWorkflow(saved, withoutNode2(saved))
      await reopen()
      await expect
        .poll(async () => (await canvas(page)).links, { timeout: 15_000 })
        .toEqual(expect.arrayContaining(edited.links))
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#pullrequestreview-6513476386
test.describe(
  'Agent canvas after a custom node shifts its mixed inputs',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      extraNodeDefs: { [NODE_TYPE]: nodeDef },
      humanOpsHost: 'apply',
      seedGraph: seedGraph([{ link: null }, { name: '', type: '*', link: 1 }]),
    })

    test('keeps the original cable when a local cable lands on the appended input', async ({
      agentConversation,
      page,
    }) => {
      const { saves, reopen } = await rebuildTarget(agentConversation, page)
      agentConversation.pushHostOps([CATCH_UP_BARRIER])
      await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
      const slotReports: string[] = []
      page.on('console', (message) => {
        if (message.text().includes('agent_crdt_link_slot_not_in_doc'))
          slotReports.push(message.text())
      })
      await page.evaluate(() => {
        const target = window.app!.graph.nodes.find(
          (node) => Number(node.id) === 2,
        )!
        if (target.isSubgraphNode()) throw new Error('node 2 is a subgraph')
        target.removeInput(0)
        target.addInput('', '*')
      })
      await expect
        .poll(() => canvas(page))
        .toEqual({
          node2: true,
          inputLinks: [1, null],
          links: [[1, 1, 0, 2, 0]],
        })

      const beforeOps = agentConversation.humanOps().length
      await page.evaluate(() => {
        const graph = window.app!.graph
        const target = graph.nodes.find((node) => Number(node.id) === 2)!
        graph.nodes
          .find((node) => Number(node.id) === 90)!
          .connect(0, target, 1)
      })
      await expect
        .poll(
          () =>
            slotReports.length +
            agentConversation.humanOps().length -
            beforeOps,
        )
        .toBeGreaterThan(0)

      const before = saves.length
      await page.evaluate(() =>
        window.app!.extensionManager.command.execute('Comfy.SaveWorkflow'),
      )
      await expect.poll(() => saves.length).toBeGreaterThan(before)
      const saved = saves.at(-1)!
      agentConversation.replaceInSavedWorkflow(saved, withoutNode2(saved))
      await reopen()
      await expect
        .poll(async () => (await canvas(page)).links, { timeout: 15_000 })
        .toContainEqual([1, 1, 0, 2, 1])
    })
  },
)

async function expectInputRows(
  agentConversation: AgentConversationHarness,
  connected: [boolean, boolean],
) {
  for (const [slot, linked] of connected.entries()) {
    const row = agentConversation.vueNodes.getInputSlotRow('2', slot)
    await expect(row).toBeVisible()
    if (linked) await expect(row).toHaveClass(/lg-slot--connected/)
    else await expect(row).not.toHaveClass(/lg-slot--connected/)
  }
}

async function saveWorkflow(page: Page, saves: string[]): Promise<string> {
  const before = saves.length
  await page.evaluate(() =>
    window.app!.extensionManager.command.execute('Comfy.SaveWorkflow'),
  )
  await expect.poll(() => saves.length).toBeGreaterThan(before)
  return saves.at(-1)!
}

const REMOTE_LINK_ID = 9101

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5060415792
test.describe(
  'Agent canvas after a custom node replaces its named input',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      extraNodeDefs: { [NODE_TYPE]: nodeDef },
      humanOpsHost: 'apply',
      seedGraph: seedGraph([
        { link: null },
        { name: 'image', type: '*', link: 1 },
      ]),
    })

    test('lands an agent cable on the replacement input with the same name', async ({
      agentConversation,
      page,
    }) => {
      const { saves, reopen } = await rebuildTarget(agentConversation, page)
      agentConversation.pushHostOps([CATCH_UP_BARRIER])
      await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
      const beforeOps = agentConversation.humanOps().length
      await page.evaluate(() => {
        window
          .app!.graph.nodes.find((node) => Number(node.id) === 2)!
          .disconnectInput(1)
      })
      await expect
        .poll(() => agentConversation.humanOps().slice(beforeOps))
        .toEqual(['disconnect:'])
      await page.evaluate(() => {
        const target = window.app!.graph.nodes.find(
          (node) => Number(node.id) === 2,
        )!
        if (target.isSubgraphNode()) throw new Error('node 2 is a subgraph')
        target.removeInput(1)
        target.addInput('image', '*')
      })
      await expect
        .poll(() => canvas(page))
        .toEqual({ node2: true, inputLinks: [null, null], links: [] })

      agentConversation.pushHostOps([
        {
          op: 'connect',
          link_id: REMOTE_LINK_ID,
          from_node: 90,
          from_slot: 0,
          to_node: 2,
          to_slot: 1,
          link_type: 'LATENT',
        },
      ])
      const landed: CanvasView = {
        node2: true,
        inputLinks: [null, REMOTE_LINK_ID],
        links: [[REMOTE_LINK_ID, 90, 0, 2, 1]],
      }
      await expect.poll(() => canvas(page)).toEqual(landed)
      await expectInputRows(agentConversation, [false, true])

      const saved = JSON.parse(await saveWorkflow(page, saves)) as {
        nodes: { id: number; inputs?: { name?: string; link?: number }[] }[]
        links: unknown[][]
      }
      expect(saved.nodes.find((node) => node.id === 2)?.inputs).toMatchObject([
        { link: null },
        { name: 'image', link: REMOTE_LINK_ID },
      ])
      expect(saved.links.map((link) => link.slice(0, 5))).toEqual(landed.links)
      await reopen()
      await expect.poll(() => canvas(page), { timeout: 15_000 }).toEqual(landed)
      await expectInputRows(agentConversation, [false, true])
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5060415796
test.describe(
  'Agent canvas after a custom node shifts its inputs under a queued disconnect',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      extraNodeDefs: { [NODE_TYPE]: nodeDef },
      humanOpsHost: 'apply',
      seedGraph: seedGraph([{ link: null }, { name: '', type: '*', link: 1 }]),
    })

    test('removes the cable from the shared workflow, not only the canvas', async ({
      agentConversation,
      page,
    }) => {
      const { saves, reopen } = await rebuildTarget(agentConversation, page)
      agentConversation.pushHostOps([CATCH_UP_BARRIER])
      await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
      const slotReports: string[] = []
      page.on('console', (message) => {
        if (message.text().includes('agent_crdt_link_slot_not_in_doc'))
          slotReports.push(message.text())
      })
      const beforeOps = agentConversation.humanOps().length
      // One task: the disconnect is queued when the custom node drops its
      // first input and appends another, so it flushes after the shift.
      await page.evaluate(() => {
        const target = window.app!.graph.nodes.find(
          (node) => Number(node.id) === 2,
        )!
        if (target.isSubgraphNode()) throw new Error('node 2 is a subgraph')
        target.disconnectInput(1)
        target.removeInput(0)
        target.addInput('', '*')
      })
      await expect
        .poll(
          () =>
            slotReports.length +
            agentConversation.humanOps().length -
            beforeOps,
        )
        .toBeGreaterThan(0)
      expect(slotReports).toEqual([])
      expect(agentConversation.humanOps().slice(beforeOps)).toEqual([
        'disconnect:',
      ])
      await expect
        .poll(() => canvas(page))
        .toEqual({ node2: true, inputLinks: [null, null], links: [] })

      // The saved copy lacks node 2, so the reopened canvas shows the cable
      // only if the shared workflow kept it.
      const saved = await saveWorkflow(page, saves)
      agentConversation.replaceInSavedWorkflow(saved, withoutNode2(saved))
      await reopen()
      await expect
        .poll(() => canvas(page), { timeout: 15_000 })
        .toEqual({ node2: true, inputLinks: [null, null], links: [] })
      await expectInputRows(agentConversation, [false, false])
    })
  },
)

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#pullrequestreview-6538103306
// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#pullrequestreview-6539480020
const UNLINKED_MIXED_SEED: Pick<WorkflowJSON, 'nodes' | 'links'> = {
  nodes: seedGraph([]).nodes.map((node) =>
    node.id === 2
      ? {
          ...node,
          inputs: [{ link: null }, { name: '', type: '*', link: null }],
        }
      : { ...node, outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }] },
  ),
  links: [],
}

const SURVIVOR_ONLY: CanvasView = {
  node2: true,
  inputLinks: [null, null],
  links: [],
}

test.describe(
  'Agent canvas after a custom node shifts unlinked mixed inputs from catch-up',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      extraNodeDefs: { [NODE_TYPE]: nodeDef },
      humanOpsHost: 'apply',
      seedGraph: UNLINKED_MIXED_SEED,
    })

    async function rebuildUnlinkedTarget(
      agentConversation: AgentConversationHarness,
      page: Page,
    ) {
      test.setTimeout(150_000)
      const saves: string[] = []
      page.on('request', (request) => {
        if (isWorkflowSave(request)) saves.push(request.postData() ?? '')
      })
      await agentConversation.persistSavedWorkflow()
      await agentConversation.sendPrompt()
      await agentConversation.replayResponse()
      await agentConversation.waitForTurnComplete()
      await agentConversation.topbar.saveWorkflowAs(WORKFLOW_NAME)
      await expect.poll(() => saves.length).toBeGreaterThan(0)
      const original = saves.at(-1)!
      agentConversation.replaceInSavedWorkflow(original, withoutNode2(original))
      const before = agentConversation.subscribeCount()
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
      await agentConversation.topbar.getWorkflowTab(WORKFLOW_NAME).click()
      await agentConversation.sendPrompt()
      await expect
        .poll(() => agentConversation.subscribeCount(), { timeout: 30_000 })
        .toBeGreaterThan(before)
      await expect
        .poll(() => canvas(page), { timeout: 15_000 })
        .toEqual(SURVIVOR_ONLY)
      agentConversation.pushHostOps([CATCH_UP_BARRIER])
      await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
      await page.evaluate(() => {
        const target = window.app!.graph.nodes.find(
          (node) => Number(node.id) === 2,
        )!
        if (target.isSubgraphNode()) throw new Error('node 2 is a subgraph')
        target.removeInput(0)
        target.addInput('', '*')
      })
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_ONLY)
    }

    test('lands an agent cable for the second document input on the surviving input', async ({
      agentConversation,
      page,
    }) => {
      await rebuildUnlinkedTarget(agentConversation, page)
      agentConversation.pushHostOps([
        {
          op: 'connect',
          link_id: REMOTE_LINK_ID,
          from_node: 90,
          from_slot: 0,
          to_node: 2,
          to_slot: 1,
          link_type: 'LATENT',
        },
      ])
      await expect
        .poll(() => canvas(page))
        .toEqual({
          node2: true,
          inputLinks: [REMOTE_LINK_ID, null],
          links: [[REMOTE_LINK_ID, 90, 0, 2, 0]],
        })
      await expectInputRows(agentConversation, [true, false])
    })

    test('sends a local cable on the surviving input to the second document input', async ({
      agentConversation,
      page,
    }) => {
      await rebuildUnlinkedTarget(agentConversation, page)
      await page.evaluate(() => {
        const graph = window.app!.graph
        const target = graph.nodes.find((node) => Number(node.id) === 2)!
        graph.nodes
          .find((node) => Number(node.id) === 90)!
          .connect(0, target, 0)
      })
      await expectInputRows(agentConversation, [true, false])
      await expect
        .poll(() =>
          agentConversation
            .hostLinks()
            .filter((link) => Number(link[1]) === 90)
            .map((link) => link.slice(1).map(Number)),
        )
        .toEqual([[90, 0, 2, 1]])
    })
  },
)

function unlinkedSeed(
  inputs: unknown[],
): Pick<WorkflowJSON, 'nodes' | 'links'> {
  return {
    ...UNLINKED_MIXED_SEED,
    nodes: UNLINKED_MIXED_SEED.nodes.map((node) =>
      node.id === 2 ? { ...node, inputs } : node,
    ),
  }
}

/** Rebuilds the unlinked node 2 from catch-up and waits for that catch-up. */
async function rebuildUnlinked(
  agent: AgentConversationHarness,
  page: Page,
  inputCount: number,
): Promise<{ saves: string[] }> {
  test.setTimeout(180_000)
  const saves: string[] = []
  page.on('request', (request) => {
    if (isWorkflowSave(request)) saves.push(request.postData() ?? '')
  })
  await agent.persistSavedWorkflow()
  await agent.sendPrompt()
  await agent.replayResponse()
  await agent.waitForTurnComplete()
  await agent.topbar.saveWorkflowAs(WORKFLOW_NAME)
  await expect.poll(() => saves.length).toBeGreaterThan(0)
  const original = saves.at(-1)!
  agent.replaceInSavedWorkflow(original, withoutNode2(original))
  await reopenUnlinked(agent, page)
  await expect
    .poll(() => canvas(page), { timeout: 15_000 })
    .toEqual({
      node2: true,
      inputLinks: Array(inputCount).fill(null),
      links: [],
    })
  agent.pushHostOps([CATCH_UP_BARRIER])
  await expect.poll(() => canvasHasNode(page, 90)).toBe(true)
  return { saves }
}

async function reopenUnlinked(
  agent: AgentConversationHarness,
  page: Page,
): Promise<void> {
  const before = agent.subscribeCount()
  await page.reload({ waitUntil: 'domcontentloaded' })
  await expect(agent.panel).toBeVisible({ timeout: 30_000 })
  await agent.topbar.getWorkflowTab(WORKFLOW_NAME).click()
  await agent.sendPrompt()
  await expect
    .poll(() => agent.subscribeCount(), { timeout: 30_000 })
    .toBeGreaterThan(before)
}

/** The custom node drops its first input and, optionally, appends a blank one. */
async function shiftInputs(page: Page, append: boolean): Promise<void> {
  await page.evaluate((appendBlank) => {
    const target = window.app!.graph.nodes.find(
      (node) => Number(node.id) === 2,
    )!
    if (target.isSubgraphNode()) throw new Error('node 2 is a subgraph')
    target.removeInput(0)
    if (appendBlank) target.addInput('', '*')
  }, append)
}

async function recordUndoStep(page: Page): Promise<void> {
  await page.evaluate(() =>
    window.app!.extensionManager.workflow.activeWorkflow!.changeTracker.checkState(),
  )
}

async function undoOnCanvas(page: Page): Promise<void> {
  await page.locator('#graph-canvas').press('Control+KeyZ')
}

function hostLinksFrom90(agent: AgentConversationHarness): number[][] {
  return agent
    .hostLinks()
    .filter((link) => Number(link[1]) === 90)
    .map((link) => link.slice(1).map(Number))
}

function connectFrom90(page: Page, slot: number): Promise<void> {
  return page.evaluate((targetSlot) => {
    const graph = window.app!.graph
    const target = graph.nodes.find((node) => Number(node.id) === 2)!
    graph.nodes
      .find((node) => Number(node.id) === 90)!
      .connect(0, target, targetSlot)
  }, slot)
}

const BARRIER_91 = {
  ...CATCH_UP_BARRIER,
  node_id: 91,
  node: { ...CATCH_UP_BARRIER.node, id: 91, pos: [0, 450] as [number, number] },
}

test.describe(
  'Agent canvas after a reopened or restored node shifts unlinked mixed inputs',
  {
    tag: ['@cloud', '@agent', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description:
        'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5085307234',
    },
  },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      extraNodeDefs: { [NODE_TYPE]: nodeDef },
      humanOpsHost: 'apply',
      seedGraph: UNLINKED_MIXED_SEED,
    })

    const prepare = {
      'a reopen of the saved workflow': async (
        agent: AgentConversationHarness,
        page: Page,
      ) => {
        const { saves } = await rebuildUnlinked(agent, page, 2)
        await saveWorkflow(page, saves)
        await reopenUnlinked(agent, page)
        agent.pushHostOps([BARRIER_91])
        await expect
          .poll(() => canvasHasNode(page, 91), { timeout: 15_000 })
          .toBe(true)
      },
      'an undo of an unrelated move': async (
        agent: AgentConversationHarness,
        page: Page,
      ) => {
        await rebuildUnlinked(agent, page, 2)
        await recordUndoStep(page)
        const node2 = await page.evaluateHandle(() =>
          window.app!.graph.nodes.find((node) => Number(node.id) === 2),
        )
        await page.evaluate(() => {
          const moved = window.app!.graph.nodes.find(
            (node) => Number(node.id) === 90,
          )!
          moved.pos = [0, 600]
        })
        await recordUndoStep(page)
        await undoOnCanvas(page)
        await expect
          .poll(() =>
            page.evaluate(
              () =>
                window.app!.graph.nodes.find((node) => Number(node.id) === 90)
                  ?.pos[1] ?? null,
            ),
          )
          .toBe(300)
        expect(
          await page.evaluate(
            (previous) =>
              window.app!.graph.nodes.find((node) => Number(node.id) === 2) ===
              previous,
            node2,
          ),
        ).toBe(false)
      },
    }

    for (const [label, before] of Object.entries(prepare)) {
      test.describe(`after ${label}`, () => {
        test('lands an agent cable for the second document input on the surviving input', async ({
          agentConversation: agent,
          page,
        }) => {
          await before(agent, page)
          await shiftInputs(page, true)
          await expect.poll(() => canvas(page)).toEqual(SURVIVOR_ONLY)
          agent.pushHostOps([
            {
              op: 'connect',
              link_id: REMOTE_LINK_ID,
              from_node: 90,
              from_slot: 0,
              to_node: 2,
              to_slot: 1,
              link_type: 'LATENT',
            },
          ])
          await expect
            .poll(() => canvas(page))
            .toEqual({
              node2: true,
              inputLinks: [REMOTE_LINK_ID, null],
              links: [[REMOTE_LINK_ID, 90, 0, 2, 0]],
            })
          await expectInputRows(agent, [true, false])
        })

        test('sends a local cable on the surviving input to the second document input', async ({
          agentConversation: agent,
          page,
        }) => {
          await before(agent, page)
          await shiftInputs(page, true)
          await expect.poll(() => canvas(page)).toEqual(SURVIVOR_ONLY)
          await connectFrom90(page, 0)
          await expectInputRows(agent, [true, false])
          await expect
            .poll(() => hostLinksFrom90(agent))
            .toEqual([[90, 0, 2, 1]])
        })
      })
    }
  },
)

const UNDO_CASES = [
  {
    title: 'an unnamed input and an input named empty, shifted by one',
    inputs: [{ link: null }, { name: '', type: '*', link: null }],
    append: true,
    liveCount: 2,
    liveSlot: 0,
    documentSlot: 1,
  },
  {
    title: 'a named input before them, removed',
    inputs: [
      { name: 'c', type: '*', link: null },
      { link: null },
      { name: '', type: '*', link: null },
    ],
    append: false,
    liveCount: 2,
    liveSlot: 1,
    documentSlot: 2,
  },
]

for (const {
  title,
  inputs,
  append,
  liveCount,
  liveSlot,
  documentSlot,
} of UNDO_CASES) {
  test.describe(
    `Agent canvas undoes a local cable on a node with ${title}`,
    {
      tag: ['@cloud', '@agent', '@vue-nodes'],
      annotation: {
        type: 'issue',
        description:
          'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5085307231',
      },
    },
    () => {
      test.use({
        conversationCase: 'agent-rec-text-only-answer',
        extraNodeDefs: { [NODE_TYPE]: nodeDef },
        humanOpsHost: 'apply',
        seedGraph: unlinkedSeed(inputs),
      })

      test('removes the cable from the shared workflow and keeps it gone after a reset', async ({
        agentConversation: agent,
        page,
      }) => {
        await rebuildUnlinked(agent, page, inputs.length)
        await shiftInputs(page, append)
        const unlinked = Array<number | null>(liveCount).fill(null)
        await expect
          .poll(() => canvas(page))
          .toEqual({ node2: true, inputLinks: unlinked, links: [] })
        await recordUndoStep(page)

        await connectFrom90(page, liveSlot)
        await recordUndoStep(page)
        await expect
          .poll(() => hostLinksFrom90(agent))
          .toEqual([[90, 0, 2, documentSlot]])

        await undoOnCanvas(page)
        await expect
          .poll(() => canvas(page))
          .toEqual({ node2: true, inputLinks: unlinked, links: [] })
        await expect.poll(() => hostLinksFrom90(agent)).toEqual([])

        const before = agent.subscribeCount()
        agent.applyOpsOnHostUnsent([BARRIER_91])
        agent.sendDocumentReset(agent.conversation.workflow.id)
        await expect.poll(() => agent.subscribeCount()).toBeGreaterThan(before)
        await expect.poll(() => canvasHasNode(page, 91)).toBe(true)
        expect((await canvas(page)).links).toEqual([])
        expect(hostLinksFrom90(agent)).toEqual([])
      })
    },
  )
}

/** Moves node 1, an edit unrelated to node 2's inputs, and records it. */
async function moveNode1(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.app!.graph.nodes.find((node) => Number(node.id) === 1)!.pos = [
      0, 600,
    ]
  })
  await recordUndoStep(page)
}

async function undoMoveOfNode1(page: Page): Promise<void> {
  await undoOnCanvas(page)
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          window.app!.graph.nodes.find((node) => Number(node.id) === 1)
            ?.pos[1] ?? null,
      ),
    )
    .toBe(0)
}

async function redoOnCanvas(page: Page): Promise<void> {
  await page.locator('#graph-canvas').press('Control+KeyY')
}

function disconnectInput(page: Page, slot: number): Promise<void> {
  return page.evaluate((targetSlot) => {
    window
      .app!.graph.nodes.find((node) => Number(node.id) === 2)!
      .disconnectInput(targetSlot)
  }, slot)
}

/** Applies a document reset and waits until the canvas has rebuilt from it. */
async function resetDocument(agent: AgentConversationHarness, page: Page) {
  const before = agent.subscribeCount()
  agent.applyOpsOnHostUnsent([BARRIER_91])
  agent.sendDocumentReset(agent.conversation.workflow.id)
  await expect.poll(() => agent.subscribeCount()).toBeGreaterThan(before)
  await expect.poll(() => canvasHasNode(page, 91)).toBe(true)
}

const SURVIVOR_LINKED = (linkId: number): CanvasView => ({
  node2: true,
  inputLinks: [linkId, null],
  links: [[linkId, 90, 0, 2, 0]],
})

// "Shift" is the custom node removing input 0 and appending a blank input, so
// the surviving input (document slot 1) and the appended one both read ''.
test.describe(
  'Agent canvas restores a shifted mixed-input node through undo and redo',
  {
    tag: ['@cloud', '@agent', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description:
        'https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5087334597',
    },
  },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      extraNodeDefs: { [NODE_TYPE]: nodeDef },
      humanOpsHost: 'apply',
      seedGraph: UNLINKED_MIXED_SEED,
    })

    async function shifted(agent: AgentConversationHarness, page: Page) {
      await rebuildUnlinked(agent, page, 2)
      await recordUndoStep(page)
      await shiftInputs(page, true)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_ONLY)
      await recordUndoStep(page)
    }

    async function connectSurvivor(
      agent: AgentConversationHarness,
      page: Page,
    ): Promise<number> {
      await connectFrom90(page, 0)
      await recordUndoStep(page)
      await expect.poll(() => hostLinksFrom90(agent)).toEqual([[90, 0, 2, 1]])
      return (await canvas(page)).inputLinks[0]!
    }

    test('an unplug after undoing a move removes the cable from the shared workflow', async ({
      agentConversation: agent,
      page,
    }) => {
      await shifted(agent, page)
      const linkId = await connectSurvivor(agent, page)
      await moveNode1(page)
      await undoMoveOfNode1(page)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_LINKED(linkId))

      await disconnectInput(page, 0)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_ONLY)
      await expect.poll(() => hostLinksFrom90(agent)).toEqual([])

      await resetDocument(agent, page)
      expect((await canvas(page)).links).toEqual([])
      expect(hostLinksFrom90(agent)).toEqual([])
      await expectInputRows(agent, [false, false])
    })

    test('a reset after undoing a move keeps the cable on the surviving input', async ({
      agentConversation: agent,
      page,
    }) => {
      await rebuildUnlinked(agent, page, 2)
      await recordUndoStep(page)
      await connectFrom90(page, 1)
      await recordUndoStep(page)
      await expect.poll(() => hostLinksFrom90(agent)).toEqual([[90, 0, 2, 1]])
      const linkId = (await canvas(page)).inputLinks[1]!
      await shiftInputs(page, true)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_LINKED(linkId))
      await recordUndoStep(page)
      await moveNode1(page)
      await undoMoveOfNode1(page)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_LINKED(linkId))

      await resetDocument(agent, page)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_LINKED(linkId))
      await expectInputRows(agent, [true, false])
      expect(hostLinksFrom90(agent)).toEqual([[90, 0, 2, 1]])
    })

    test('an undo and redo of the cable puts it back on the second document input', async ({
      agentConversation: agent,
      page,
    }) => {
      await shifted(agent, page)
      const linkId = await connectSurvivor(agent, page)

      await undoOnCanvas(page)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_ONLY)
      await expect.poll(() => hostLinksFrom90(agent)).toEqual([])

      await redoOnCanvas(page)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_LINKED(linkId))
      await expect.poll(() => hostLinksFrom90(agent)).toEqual([[90, 0, 2, 1]])
      await expectInputRows(agent, [true, false])
    })

    test('an agent cable after undoing a move lands on the surviving input', async ({
      agentConversation: agent,
      page,
    }) => {
      await shifted(agent, page)
      await moveNode1(page)
      await undoMoveOfNode1(page)
      await expect.poll(() => canvas(page)).toEqual(SURVIVOR_ONLY)

      agent.pushHostOps([
        {
          op: 'connect',
          link_id: REMOTE_LINK_ID,
          from_node: 90,
          from_slot: 0,
          to_node: 2,
          to_slot: 1,
          link_type: 'LATENT',
        },
      ])
      await expect
        .poll(() => canvas(page))
        .toEqual(SURVIVOR_LINKED(REMOTE_LINK_ID))
      await expectInputRows(agent, [true, false])
    })
  },
)

const CASES = [
  {
    title: 'an unnamed input followed by an input named empty',
    inputs: [{ link: null }, { name: '', type: '*', link: 1 }],
  },
  {
    title: 'two unnamed inputs',
    inputs: [{ link: null }, { link: 1 }],
  },
  {
    title: 'two named inputs',
    inputs: [
      { name: 'first', type: '*', link: null },
      { name: 'second', type: '*', link: 1 },
    ],
  },
]

for (const { title, inputs } of CASES) {
  test.describe(
    `Agent canvas rebuilds a node with ${title}`,
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    () => {
      test.use({
        conversationCase: 'agent-rec-text-only-answer',
        extraNodeDefs: { [NODE_TYPE]: nodeDef },
        humanOpsHost: 'apply',
        seedGraph: seedGraph(inputs),
      })

      test('keeps the saved cable on the second input through catch-up and reopen', async ({
        agentConversation,
        page,
      }) => {
        const { saves, reopen } = await rebuildTarget(agentConversation, page)

        await test.step('the re-saved workflow reopens with the cable on input 1', async () => {
          const before = saves.length
          await page.evaluate(() =>
            window.app!.extensionManager.command.execute('Comfy.SaveWorkflow'),
          )
          await expect.poll(() => saves.length).toBeGreaterThan(before)
          const saved = JSON.parse(saves.at(-1)!) as {
            nodes: { id: number; inputs?: { link?: number | null }[] }[]
            links: unknown[][]
          }
          expect(
            saved.nodes
              .find((node) => node.id === 2)
              ?.inputs?.map((input) => input.link ?? null),
          ).toEqual([null, 1])
          expect(
            saved.links.find((link) => link[0] === 1)?.slice(0, 5),
          ).toEqual([1, 1, 0, 2, 1])
          await reopen()
          await expect
            .poll(() => canvas(page), { timeout: 15_000 })
            .toEqual(CABLE_ON_INPUT_1)
        })
      })
    },
  )
}

test.describe(
  'Agent canvas refuses a node whose unnamed input has a null type',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.use({
      conversationCase: 'agent-rec-text-only-answer',
      extraNodeDefs: { [NODE_TYPE]: nodeDef },
      humanOpsHost: 'apply',
      seedGraph: seedGraph([
        { type: null, link: null },
        { type: null, link: 1 },
      ]),
    })

    test('reports the node as malformed instead of rebuilding it', async ({
      agentConversation,
      page,
    }) => {
      test.setTimeout(150_000)
      const malformed: string[] = []
      page.on('console', (message) => {
        if (message.text().includes('agent_graph_node_malformed'))
          malformed.push(message.text())
      })
      const saves: string[] = []
      page.on('request', (request) => {
        if (isWorkflowSave(request)) saves.push(request.postData() ?? '')
      })

      await agentConversation.persistSavedWorkflow()
      await agentConversation.sendPrompt()
      await agentConversation.replayResponse()
      await agentConversation.waitForTurnComplete()
      await agentConversation.topbar.saveWorkflowAs(WORKFLOW_NAME)
      await expect.poll(() => saves.length).toBeGreaterThan(0)
      const original = saves.at(-1)!
      agentConversation.replaceInSavedWorkflow(original, withoutNode2(original))

      const before = agentConversation.subscribeCount()
      const reportsBefore = malformed.length
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
      await agentConversation.topbar.getWorkflowTab(WORKFLOW_NAME).click()
      await agentConversation.sendPrompt()
      await expect
        .poll(() => agentConversation.subscribeCount(), { timeout: 30_000 })
        .toBeGreaterThan(before)
      // The reopened page must report the node itself; a report from before
      // the reload survives in this array.
      await expect
        .poll(() => malformed.length, { timeout: 15_000 })
        .toBeGreaterThan(reportsBefore)
      // Frames apply in order, so once this later host edit renders, the
      // catch-up before it has finished applying.
      agentConversation.pushHostOps([CATCH_UP_BARRIER])
      await expect
        .poll(() => canvasHasNode(page, CATCH_UP_BARRIER.node_id), {
          timeout: 15_000,
        })
        .toBe(true)
      expect((await canvas(page)).node2).toBe(false)
    })
  },
)

// The same node inside a subgraph, loaded from the user's workflow. A host
// connect into its second input must land there, and a later host
// redefinition that drops the cable must find it there to remove it.
// Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059337207

const DEFINITION_ID = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b'
const INSTANCE_ID = 5
const FIRST_SOURCE = 'First source'

const interiorTarget = {
  id: 2,
  type: NODE_TYPE,
  pos: [600, 0] as [number, number],
  size: [240, 80] as [number, number],
  flags: {},
  order: 1,
  mode: 0,
  inputs: [{ link: null }, { name: '', type: '*', link: null }],
  outputs: [],
  properties: {},
  widgets_values: [],
}

// The definition without its cable: what the seed holds, and what a host
// redefinition sends to drop the cable.
function interiorDefinition() {
  return {
    id: DEFINITION_ID,
    version: 1,
    revision: 0,
    state: { lastGroupId: 0, lastNodeId: 2, lastLinkId: 1, lastRerouteId: 0 },
    config: {},
    name: 'unnamed slot interior',
    inputNode: { id: -10, bounding: [0, 0, 120, 60] },
    outputNode: { id: -20, bounding: [900, 0, 120, 60] },
    inputs: [],
    outputs: [],
    widgets: [],
    nodes: [
      {
        id: 1,
        type: 'EmptyLatentImage',
        title: FIRST_SOURCE,
        pos: [200, 0],
        size: [315, 106],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [],
        outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
        properties: {},
        widgets_values: [512, 512, 1],
      },
      interiorTarget,
    ],
    groups: [],
    links: [],
    extra: {},
  }
}

function connectInteriorCable(
  agentConversation: AgentConversationHarness,
): void {
  agentConversation.pushHostOps([
    {
      op: 'connect',
      path: [INSTANCE_ID],
      link_id: 1,
      from_node: 1,
      from_slot: 0,
      to_node: interiorTarget.id,
      to_slot: 1,
      link_type: 'LATENT',
    },
  ])
}

const SUBGRAPH_SEED_GRAPH: Pick<WorkflowJSON, 'nodes' | 'links'> = {
  nodes: [
    {
      id: INSTANCE_ID,
      type: DEFINITION_ID,
      pos: [0, 0],
      size: [240, 80],
      inputs: [],
      outputs: [],
      widgets_values: [],
    },
  ],
  links: [],
}

type InteriorView = {
  node2: boolean
  // Per input of the interior node: the title of the node its cable comes from.
  inputSources: (string | null)[]
  linkTargetSlots: number[]
}

function interior(page: Page): Promise<InteriorView> {
  return page.evaluate(
    ([definitionId, nodeType]) => {
      const subgraph = window.app!.graph.subgraphs.get(definitionId)
      const node = subgraph?.nodes.find(
        (candidate) => candidate.type === nodeType,
      )
      const links = subgraph ? [...subgraph.links.values()] : []
      return {
        node2: node != null,
        inputSources: node
          ? node.inputs.map((input) => {
              if (input.link == null) return null
              const link = subgraph!.links.get(input.link)
              return link
                ? (subgraph!.getNodeById(link.origin_id)?.title ?? '?')
                : '?'
            })
          : [],
        linkTargetSlots: links.map((link) => link.target_slot),
      }
    },
    [DEFINITION_ID, NODE_TYPE] as const,
  )
}

const INTERIOR_CABLE_ON_INPUT_1: InteriorView = {
  node2: true,
  inputSources: [null, FIRST_SOURCE],
  linkTargetSlots: [1],
}

type SavedDefinition = {
  id: string
  nodes: {
    id: number
    type: string
    title?: string
    inputs?: { link?: number | null }[]
    outputs?: { links?: number[] | null }[]
  }[]
  links: {
    id: number
    origin_id: number
    origin_slot: number
    target_id: number
    target_slot: number
  }[]
}

function savedDefinition(saved: string): SavedDefinition | undefined {
  const workflow = JSON.parse(saved) as {
    definitions?: { subgraphs?: SavedDefinition[] }
  }
  return workflow.definitions?.subgraphs?.find(
    (definition) => definition.id === DEFINITION_ID,
  )
}

function bindInteriorWorkflow(
  agentConversation: AgentConversationHarness,
  page: Page,
  expected: InteriorView,
) {
  return test.step('bind the workflow', async () => {
    await agentConversation.persistSavedWorkflow()
    await agentConversation.sendPrompt()
    await agentConversation.replayResponse()
    await agentConversation.waitForTurnComplete()
    await expect
      .poll(() => agentConversation.subscribeCount())
      .toBeGreaterThan(0)
    await expect.poll(() => interior(page)).toEqual(expected)
  })
}

function redefineWithoutCable(
  agentConversation: AgentConversationHarness,
): void {
  agentConversation.pushNestedDefinition(
    interiorDefinition() as unknown as Parameters<
      AgentConversationHarness['pushNestedDefinition']
    >[0],
  )
}

const INTERIOR_WITHOUT_CABLE: InteriorView = {
  node2: true,
  inputSources: [null, null],
  linkTargetSlots: [],
}

function interiorTestOptions() {
  return {
    conversationCase: 'agent-rec-text-only-answer',
    extraNodeDefs: { [NODE_TYPE]: nodeDef },
    humanOpsHost: 'apply' as const,
    seedGraph: SUBGRAPH_SEED_GRAPH,
    seedPassthrough: {
      definitions: {
        subgraphs: [interiorDefinition()],
      } as unknown as WorkflowJSON['definitions'],
    },
  }
}

test.describe(
  'Agent canvas keeps an interior cable on an empty-named input after an unnamed one',
  { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
  () => {
    test.use(interiorTestOptions())

    test('lands the cable on input 1 and keeps it there through save and reopen', async ({
      agentConversation,
      page,
    }) => {
      test.setTimeout(150_000)
      const saves: string[] = []
      page.on('request', (request) => {
        if (isWorkflowSave(request)) saves.push(request.postData() ?? '')
      })

      await bindInteriorWorkflow(
        agentConversation,
        page,
        INTERIOR_WITHOUT_CABLE,
      )

      await test.step('the host connects the interior cable', async () => {
        connectInteriorCable(agentConversation)
        await expect
          .poll(() => interior(page), { timeout: 15_000 })
          .toEqual(INTERIOR_CABLE_ON_INPUT_1)
      })

      await test.step('the saved definition holds the cable on input 1', async () => {
        await agentConversation.topbar.saveWorkflowAs(WORKFLOW_NAME)
        await expect.poll(() => saves.length).toBeGreaterThan(0)
        const definition = savedDefinition(saves.at(-1)!)
        const source = definition?.nodes.find(
          (node) => node.title === FIRST_SOURCE,
        )
        const target = definition?.nodes.find((node) => node.type === NODE_TYPE)
        expect(definition?.links).toHaveLength(1)
        const [link] = definition!.links
        expect([
          link.origin_id,
          link.origin_slot,
          link.target_id,
          link.target_slot,
        ]).toEqual([source?.id, 0, target?.id, 1])
        expect(target?.inputs?.map((input) => input.link ?? null)).toEqual([
          null,
          link.id,
        ])
      })

      await test.step('the saved workflow reopens with the cable on input 1', async () => {
        const before = agentConversation.subscribeCount()
        await page.reload({ waitUntil: 'domcontentloaded' })
        await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
        const tab = agentConversation.topbar.getWorkflowTab(WORKFLOW_NAME)
        await expect(tab).toBeVisible({ timeout: 30_000 })
        await tab.click()
        await agentConversation.sendPrompt()
        await expect
          .poll(() => agentConversation.subscribeCount(), { timeout: 30_000 })
          .toBeGreaterThan(before)
        await expect
          .poll(() => interior(page), { timeout: 15_000 })
          .toEqual(INTERIOR_CABLE_ON_INPUT_1)
      })
    })

    test('removes the cable from input 1 when a host redefinition drops it', async ({
      agentConversation,
      page,
    }) => {
      test.setTimeout(90_000)
      await bindInteriorWorkflow(
        agentConversation,
        page,
        INTERIOR_WITHOUT_CABLE,
      )
      connectInteriorCable(agentConversation)
      await expect
        .poll(() => interior(page), { timeout: 15_000 })
        .toEqual(INTERIOR_CABLE_ON_INPUT_1)
      // The canvas must find the cable on input 1 to remove it.
      redefineWithoutCable(agentConversation)
      await expect
        .poll(() => interior(page), { timeout: 15_000 })
        .toEqual(INTERIOR_WITHOUT_CABLE)
    })
  },
)

// A saved cable out of a custom node's second output must stay on that
// output when the agent canvas rebuilds the node from the shared document,
// here when the node's first output has no name and the second is named ''.
// Source: https://github.com/Comfy-Org/ComfyUI_frontend/pull/26085#discussion_r5059431162

const SOURCE_TYPE = 'SyntheticBlankOutputs'
const SOURCE_ID = 3

// Declares no outputs, so the workflow's outputs are the only source of its
// slots, as for a custom node whose outputs the workflow carries.
const sourceNodeDef: ComfyNodeDef = {
  ...nodeDef,
  name: SOURCE_TYPE,
  display_name: 'Synthetic Blank Outputs',
  output_node: false,
}

function seedSourceGraph(
  outputs: { name?: string }[],
): Pick<WorkflowJSON, 'nodes' | 'links'> {
  return {
    nodes: [
      {
        id: SOURCE_ID,
        type: SOURCE_TYPE,
        pos: [0, 0],
        size: [240, 80],
        inputs: [],
        outputs: outputs.map((output, index) => ({
          ...output,
          type: 'LATENT',
          links: index === 1 ? [1] : [],
        })),
        widgets_values: [],
      },
      {
        id: 2,
        type: NODE_TYPE,
        pos: [450, 0],
        size: [240, 80],
        inputs: [{ name: 'latent', type: '*', link: 1 }],
        outputs: [],
        widgets_values: [],
      },
    ],
    links: [[1, SOURCE_ID, 1, 2, 0, 'LATENT']],
  }
}

type SourceView = {
  source: boolean
  outputLinks: number[][]
  links: number[][]
}

function sourceCanvas(page: Page): Promise<SourceView> {
  return page.evaluate((sourceId) => {
    const graph = window.app!.graph
    const node = graph.nodes.find(
      (candidate) => Number(candidate.id) === sourceId,
    )
    return {
      source: node != null,
      outputLinks: node
        ? node.outputs.map((output) => [...(output.links ?? [])].map(Number))
        : [],
      links: [...graph.links.values()].map((link) => [
        Number(link.id),
        Number(link.origin_id),
        link.origin_slot,
        Number(link.target_id),
        link.target_slot,
      ]),
    }
  }, SOURCE_ID)
}

const CABLE_FROM_OUTPUT_1: SourceView = {
  source: true,
  outputLinks: [[], [1]],
  links: [[1, SOURCE_ID, 1, 2, 0]],
}

// The saved copy lacks the source node while the shared document still holds
// it, so only the agent canvas's catch-up can put the node and its cable back.
function withoutSource(saved: string): string {
  const workflow = JSON.parse(saved) as {
    nodes: { id: number; inputs?: { link?: number | null }[] }[]
    links: unknown[]
  }
  workflow.nodes = workflow.nodes.filter((node) => node.id !== SOURCE_ID)
  for (const node of workflow.nodes)
    for (const input of node.inputs ?? []) input.link = null
  workflow.links = []
  return JSON.stringify(workflow)
}

async function expectOutputRows(
  agentConversation: AgentConversationHarness,
  connected: [boolean, boolean],
) {
  for (const [slot, linked] of connected.entries()) {
    const row = agentConversation.vueNodes.getOutputSlotRow(
      String(SOURCE_ID),
      slot,
    )
    await expect(row).toBeVisible()
    if (linked) await expect(row).toHaveClass(/lg-slot--connected/)
    else await expect(row).not.toHaveClass(/lg-slot--connected/)
  }
}

const OUTPUT_CASES = [
  {
    title: 'an unnamed output followed by an output named empty',
    outputs: [{}, { name: '' }],
  },
  {
    title: 'two named outputs',
    outputs: [{ name: 'first' }, { name: 'second' }],
  },
]

for (const { title, outputs } of OUTPUT_CASES) {
  test.describe(
    `Agent canvas rebuilds a source node with ${title}`,
    { tag: ['@cloud', '@agent', '@vue-nodes'] },
    () => {
      test.use({
        conversationCase: 'agent-rec-text-only-answer',
        extraNodeDefs: {
          [NODE_TYPE]: nodeDef,
          [SOURCE_TYPE]: sourceNodeDef,
        },
        humanOpsHost: 'apply',
        seedGraph: seedSourceGraph(outputs),
      })

      test('keeps the cable on the second output through catch-up, save and reopen', async ({
        agentConversation,
        page,
      }) => {
        test.setTimeout(150_000)
        const saves: string[] = []
        page.on('request', (request) => {
          if (isWorkflowSave(request)) saves.push(request.postData() ?? '')
        })
        const reopen = async () => {
          const before = agentConversation.subscribeCount()
          await page.reload({ waitUntil: 'domcontentloaded' })
          await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
          const tab = agentConversation.topbar.getWorkflowTab(WORKFLOW_NAME)
          await expect(tab).toBeVisible({ timeout: 30_000 })
          await tab.click()
          await agentConversation.sendPrompt()
          await expect
            .poll(() => agentConversation.subscribeCount(), { timeout: 30_000 })
            .toBeGreaterThan(before)
        }

        await test.step('bind the workflow and save it', async () => {
          await agentConversation.persistSavedWorkflow()
          await agentConversation.sendPrompt()
          await agentConversation.replayResponse()
          await agentConversation.waitForTurnComplete()
          await expect
            .poll(() => agentConversation.subscribeCount())
            .toBeGreaterThan(0)
          await expect
            .poll(() => sourceCanvas(page))
            .toEqual(CABLE_FROM_OUTPUT_1)
          await agentConversation.topbar.saveWorkflowAs(WORKFLOW_NAME)
          await expect.poll(() => saves.length).toBeGreaterThan(0)
        })

        await test.step('the agent canvas rebuilds the source from catch-up', async () => {
          const original = saves.at(-1)!
          agentConversation.replaceInSavedWorkflow(
            original,
            withoutSource(original),
          )
          await reopen()
          await expect
            .poll(() => sourceCanvas(page), { timeout: 15_000 })
            .toEqual(CABLE_FROM_OUTPUT_1)
          await expectOutputRows(agentConversation, [false, true])
        })

        await test.step('the re-saved workflow reopens with the cable on output 1', async () => {
          const before = saves.length
          await page.evaluate(() =>
            window.app!.extensionManager.command.execute('Comfy.SaveWorkflow'),
          )
          await expect.poll(() => saves.length).toBeGreaterThan(before)
          const saved = JSON.parse(saves.at(-1)!) as {
            nodes: { id: number; outputs?: { links?: number[] | null }[] }[]
            links: unknown[][]
          }
          expect(
            saved.nodes
              .find((node) => node.id === SOURCE_ID)
              ?.outputs?.map((output) => output.links ?? []),
          ).toEqual([[], [1]])
          expect(
            saved.links.find((link) => link[0] === 1)?.slice(0, 5),
          ).toEqual([1, SOURCE_ID, 1, 2, 0])
          await reopen()
          await expect
            .poll(() => sourceCanvas(page), { timeout: 15_000 })
            .toEqual(CABLE_FROM_OUTPUT_1)
          await expectOutputRows(agentConversation, [false, true])
        })
      })
    },
  )
}

// The same source inside a subgraph definition: a host cable from the
// interior source's second output must stay on that output through save and
// reopen.
function interiorSourceDefinition(outputs: { name?: string }[]) {
  const definition = interiorDefinition()
  return {
    ...definition,
    name: 'blank output interior',
    nodes: [
      {
        ...definition.nodes[0],
        type: SOURCE_TYPE,
        size: [240, 80] as [number, number],
        outputs: outputs.map((output) => ({
          ...output,
          type: 'LATENT',
          links: [],
        })),
        widgets_values: [],
      },
      {
        ...interiorTarget,
        inputs: [{ name: 'latent', type: '*', link: null }],
      },
    ],
  }
}

type InteriorSourceView = {
  outputLinkCounts: number[]
  linkOriginSlots: number[]
}

function interiorSource(page: Page): Promise<InteriorSourceView> {
  return page.evaluate(
    ([definitionId, nodeType]) => {
      const subgraph = window.app!.graph.subgraphs.get(definitionId)
      const node = subgraph?.nodes.find(
        (candidate) => candidate.type === nodeType,
      )
      return {
        outputLinkCounts: node
          ? node.outputs.map((output) => output.links?.length ?? 0)
          : [],
        linkOriginSlots: subgraph
          ? [...subgraph.links.values()].map((link) => link.origin_slot)
          : [],
      }
    },
    [DEFINITION_ID, SOURCE_TYPE] as const,
  )
}

const INTERIOR_CABLE_FROM_OUTPUT_1: InteriorSourceView = {
  outputLinkCounts: [0, 1],
  linkOriginSlots: [1],
}

for (const { title, outputs } of OUTPUT_CASES) {
  test.describe(
    `Agent canvas keeps an interior cable from a source with ${title}`,
    { tag: ['@cloud', '@agent', '@subgraph', '@vue-nodes'] },
    () => {
      test.use({
        conversationCase: 'agent-rec-text-only-answer',
        extraNodeDefs: {
          [NODE_TYPE]: nodeDef,
          [SOURCE_TYPE]: sourceNodeDef,
        },
        humanOpsHost: 'apply',
        seedGraph: SUBGRAPH_SEED_GRAPH,
        seedPassthrough: {
          definitions: {
            subgraphs: [interiorSourceDefinition(outputs)],
          } as unknown as WorkflowJSON['definitions'],
        },
      })

      test('lands the cable on output 1 and keeps it there through save and reopen', async ({
        agentConversation,
        page,
      }) => {
        test.setTimeout(150_000)
        const saves: string[] = []
        page.on('request', (request) => {
          if (isWorkflowSave(request)) saves.push(request.postData() ?? '')
        })

        await test.step('bind the workflow', async () => {
          await agentConversation.persistSavedWorkflow()
          await agentConversation.sendPrompt()
          await agentConversation.replayResponse()
          await agentConversation.waitForTurnComplete()
          await expect
            .poll(() => agentConversation.subscribeCount())
            .toBeGreaterThan(0)
          await expect
            .poll(() => interiorSource(page))
            .toEqual({ outputLinkCounts: [0, 0], linkOriginSlots: [] })
        })

        await test.step('the host connects the interior cable from output 1', async () => {
          agentConversation.pushHostOps([
            {
              op: 'connect',
              path: [INSTANCE_ID],
              link_id: 1,
              from_node: 1,
              from_slot: 1,
              to_node: interiorTarget.id,
              to_slot: 0,
              link_type: 'LATENT',
            },
          ])
          await expect
            .poll(() => interiorSource(page), { timeout: 15_000 })
            .toEqual(INTERIOR_CABLE_FROM_OUTPUT_1)
        })

        await test.step('the saved definition holds the cable on output 1', async () => {
          await agentConversation.topbar.saveWorkflowAs(WORKFLOW_NAME)
          await expect.poll(() => saves.length).toBeGreaterThan(0)
          const definition = savedDefinition(saves.at(-1)!)
          const source = definition?.nodes.find(
            (node) => node.type === SOURCE_TYPE,
          )
          expect(definition?.links).toHaveLength(1)
          const [link] = definition!.links
          expect([link.origin_id, link.origin_slot, link.target_slot]).toEqual([
            source?.id,
            1,
            0,
          ])
          expect(source?.outputs?.map((output) => output.links ?? [])).toEqual([
            [],
            [link.id],
          ])
        })

        await test.step('the saved workflow reopens with the cable on output 1', async () => {
          const before = agentConversation.subscribeCount()
          await page.reload({ waitUntil: 'domcontentloaded' })
          await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
          const tab = agentConversation.topbar.getWorkflowTab(WORKFLOW_NAME)
          await expect(tab).toBeVisible({ timeout: 30_000 })
          await tab.click()
          await agentConversation.sendPrompt()
          await expect
            .poll(() => agentConversation.subscribeCount(), { timeout: 30_000 })
            .toBeGreaterThan(before)
          await expect
            .poll(() => interiorSource(page), { timeout: 15_000 })
            .toEqual(INTERIOR_CABLE_FROM_OUTPUT_1)
        })
      })
    },
  )
}
