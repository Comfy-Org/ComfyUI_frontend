import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import type { Page, Request } from '@playwright/test'
import { expect } from '@playwright/test'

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
          agentConversation.replaceInSavedWorkflow(
            original,
            withoutNode2(original),
          )
          await reopen()
          await expect
            .poll(() => canvas(page), { timeout: 15_000 })
            .toEqual(CABLE_ON_INPUT_1)
        })

        await test.step('the re-saved workflow reopens with the cable on input 1', async () => {
          const before = saves.length
          await page.evaluate(() =>
            window.app!.extensionManager.command.execute('Comfy.SaveWorkflow'),
          )
          await expect.poll(() => saves.length).toBeGreaterThan(before)
          const saved = JSON.parse(saves.at(-1)!) as {
            nodes: { id: number; inputs?: { link?: number | null }[] }[]
          }
          expect(
            saved.nodes
              .find((node) => node.id === 2)
              ?.inputs?.map((input) => input.link ?? null),
          ).toEqual([null, 1])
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
      await page.reload({ waitUntil: 'domcontentloaded' })
      await expect(agentConversation.panel).toBeVisible({ timeout: 30_000 })
      await agentConversation.topbar.getWorkflowTab(WORKFLOW_NAME).click()
      await agentConversation.sendPrompt()
      await expect
        .poll(() => agentConversation.subscribeCount(), { timeout: 30_000 })
        .toBeGreaterThan(before)
      await expect.poll(() => malformed.length).toBeGreaterThan(0)
      expect((await canvas(page)).node2).toBe(false)
    })
  },
)
