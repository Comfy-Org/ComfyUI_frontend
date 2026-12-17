import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentConversationHarness } from '@e2e/fixtures/agentConversationFixture'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import {
  NESTED_OUTER_ID,
  agentNestedSubgraphDefinition
} from '@e2e/fixtures/data/agent/agentHumanAddBlueprints'

// https://linear.app/comfyorg/issue/FRONT-5327
//
// A text widget two subgraphs deep: root instance -> outer definition ->
// inner host -> inner definition -> CLIPTextEncode. While the outer
// definition has one instance the host accepts a write there. Once a second
// instance shares it, the host refuses the same write as
// `shared_definition_unforked`, and the person's typed text must give way to
// the saved text on the canvas, now and after the workflow is reopened and
// the Agent reattaches.

const CASE = 'agent-rec-text-only-answer'
const ROOT_TEXT_NODE_ID = '6'
const INNER_HOST_ID = 31
const INNER_TEXT_NODE_ID = 41
const SAVED_NAME = 'Nested refusal FRONT-5327'
const KEPT_DEEP_TEXT = 'a lighthouse kept two levels down'
const REFUSED_DEEP_TEXT = 'refused text that must not stay'
const KEPT_ROOT_TEXT = 'a harbour edited at the root'

type DeepText = ReturnType<
  ReturnType<
    AgentConversationHarness['vueNodes']['getNodeLocator']
  >['getByRole']
>

/**
 * The shared nested definition with interior ids unique across the workflow.
 * The stock one numbers both interior nodes 1, and the canvas renumbers a
 * duplicate on load, so a route through it names a node the document lacks.
 */
function nestedDefinition(): ReturnType<typeof agentNestedSubgraphDefinition> {
  const outer = agentNestedSubgraphDefinition()
  const inner = outer.definitions?.subgraphs?.[0]
  if (!inner) throw new Error('the nested definition has no inner definition')
  for (const [graph, id] of [
    [outer, INNER_HOST_ID],
    [inner, INNER_TEXT_NODE_ID]
  ] as const) {
    const node = graph.nodes?.at(0)
    if (!node) throw new Error('the nested definition has no interior node')
    node.id = id
    for (const link of graph.links ?? [])
      if (!Array.isArray(link)) link.origin_id = id
    graph.state.lastNodeId = id
  }
  return outer
}

/** Waits until the canvas shows exactly the one interior node `id`. */
async function expectSoleNode(comfyPage: ComfyPage, id: number): Promise<void> {
  await comfyPage.nextFrame()
  await expect
    .poll(() =>
      comfyPage.page.evaluate(() =>
        window.app!.canvas.graph!.nodes.map((node) => String(node.id))
      )
    )
    .toEqual([String(id)])
  await expect(comfyPage.vueNodes.getNodeLocator(String(id))).toBeVisible()
}

async function openDeepText(
  agentConversation: AgentConversationHarness,
  comfyPage: ComfyPage,
  instanceId: string
): Promise<DeepText> {
  const { vueNodes } = agentConversation
  await vueNodes.enterSubgraph(instanceId)
  await expectSoleNode(comfyPage, INNER_HOST_ID)
  await vueNodes.enterSubgraph(String(INNER_HOST_ID))
  await expectSoleNode(comfyPage, INNER_TEXT_NODE_ID)
  const text = vueNodes
    .getNodeLocator(String(INNER_TEXT_NODE_ID))
    .getByRole('textbox', { name: 'text', exact: true })
  await expect(text).toBeVisible()
  return text
}

async function typeInto(text: DeepText, value: string): Promise<void> {
  await text.fill(value)
  await text.press('Tab')
}

function outcomesSince(
  agentConversation: AgentConversationHarness,
  start: number
): string[] {
  return agentConversation
    .humanOpOutcomes()
    .slice(start)
    .map(({ outcome }) => outcome)
}

test.describe(
  'Agent manual edit two subgraphs deep that the host refuses',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5327'
    }
  },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'apply' })

    test('puts the saved text back, keeps accepted edits, and still shows it after reopening', async ({
      agentConversation,
      comfyPage,
      page
    }) => {
      test.setTimeout(150_000)
      const { vueNodes, topbar } = agentConversation

      await test.step('attach the Agent to the workflow', async () => {
        await agentConversation.persistSavedWorkflow()
        await agentConversation.runTurns()
      })

      const first =
        await test.step('one instance of a nested definition', async () => {
          agentConversation.pushNestedDefinition(nestedDefinition())
          await expect
            .poll(() =>
              page.evaluate(
                (outerId) => window.app!.graph.subgraphs.has(outerId),
                NESTED_OUTER_ID
              )
            )
            .toBe(true)
          const before = agentConversation.humanOpOutcomes().length
          const id = await agentConversation.addNodeOfType(
            NESTED_OUTER_ID,
            [300, 600]
          )
          await expect(vueNodes.getNodeLocator(id)).toBeVisible()
          await expect
            .poll(() => outcomesSince(agentConversation, before))
            .toEqual(['applied'])
          return id
        })

      await test.step('a deep edit the host accepts', async () => {
        const deepText = await openDeepText(agentConversation, comfyPage, first)
        const before = agentConversation.humanOpOutcomes().length
        await typeInto(deepText, KEPT_DEEP_TEXT)
        await expect
          .poll(() => outcomesSince(agentConversation, before))
          .toEqual(['applied'])
        await expect(deepText).toHaveValue(KEPT_DEEP_TEXT)
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      const second =
        await test.step('a neighboring instance now shares the definition', async () => {
          const before = agentConversation.humanOpOutcomes().length
          const id = await agentConversation.addNodeOfType(
            NESTED_OUTER_ID,
            [900, 600]
          )
          await expect(vueNodes.getNodeLocator(id)).toBeVisible()
          await expect
            .poll(() => outcomesSince(agentConversation, before))
            .toEqual(['applied'])
          return id
        })

      const beforeRefusal = agentConversation.humanOpOutcomes().length

      await test.step('the refused deep edit gives way to the saved text at once', async () => {
        const deepText = await openDeepText(agentConversation, comfyPage, first)
        await expect(deepText).toHaveValue(KEPT_DEEP_TEXT)
        await typeInto(deepText, REFUSED_DEEP_TEXT)
        await expect
          .poll(() => outcomesSince(agentConversation, beforeRefusal))
          .toEqual(['rejected'])
        await expect(
          page
            .getByRole('alert')
            .getByText(
              `Rejected: node ${INNER_TEXT_NODE_ID} text (shared_definition_unforked)`
            )
            .first()
        ).toBeVisible()
        await expect(deepText).toHaveValue(KEPT_DEEP_TEXT)
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      await test.step('the neighboring instance shows the saved text too', async () => {
        const neighbor = await openDeepText(
          agentConversation,
          comfyPage,
          second
        )
        await expect(neighbor).toHaveValue(KEPT_DEEP_TEXT)
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      await test.step('a later root edit lands, and the restore sent no write of its own', async () => {
        const rootText = vueNodes
          .getNodeLocator(ROOT_TEXT_NODE_ID)
          .getByRole('textbox', { name: 'text', exact: true })
        await typeInto(rootText, KEPT_ROOT_TEXT)
        await expect
          .poll(() => outcomesSince(agentConversation, beforeRefusal))
          .toEqual(['rejected', 'applied'])
        expect(
          agentConversation.hostWidgetValue(ROOT_TEXT_NODE_ID, 'text')
        ).toBe(KEPT_ROOT_TEXT)
        await expect(rootText).toHaveValue(KEPT_ROOT_TEXT)
      })

      await test.step('save, close and reopen, then reattach the Agent', async () => {
        await topbar.saveWorkflowAs(SAVED_NAME)
        expect(
          JSON.stringify(await agentConversation.savedWorkflowContent())
        ).not.toContain(REFUSED_DEEP_TEXT)
        await topbar.closeWorkflowTab(SAVED_NAME)
        await expect(topbar.getWorkflowTab(SAVED_NAME)).toHaveCount(0)
        const subscribes = agentConversation.subscribeCount()
        await comfyPage.workflow.openPersistedWorkflow(SAVED_NAME)
        await agentConversation.sendPrompt()
        await expect
          .poll(() => agentConversation.subscribeCount())
          .toBeGreaterThan(subscribes)
        await agentConversation.waitForPendingFrames(
          '9',
          'filename_prefix',
          'catch-up landed after reopen'
        )
      })

      await test.step('after reopening both instances show the saved text', async () => {
        await expect(
          vueNodes
            .getNodeLocator(ROOT_TEXT_NODE_ID)
            .getByRole('textbox', { name: 'text', exact: true })
        ).toHaveValue(KEPT_ROOT_TEXT)
        for (const instance of [first, second]) {
          const deepText = await openDeepText(
            agentConversation,
            comfyPage,
            instance
          )
          await expect(deepText).toHaveValue(KEPT_DEEP_TEXT)
          await comfyPage.subgraph.exitViaBreadcrumb()
        }
        await expect(page.getByText(REFUSED_DEEP_TEXT)).toHaveCount(0)
      })
    })
  }
)
