import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { AgentConversationHarness } from '@e2e/fixtures/agentConversationFixture'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import {
  NESTED_OUTER_ID,
  agentNestedSubgraphDefinition,
} from '@e2e/fixtures/data/agent/agentHumanAddBlueprints'

const CASE = 'agent-rec-text-only-answer'
const ROOT_TEXT_NODE_ID = '6'
const INNER_HOST_ID = 31
const INNER_TEXT_NODE_ID = 41
const SAVED_NAME = 'Nested refusal FRONT-5327'
const KEPT_DEEP_TEXT = 'a lighthouse kept two levels down'
const REFUSED_DEEP_TEXT = 'refused text that must not stay'
const NEWER_DEEP_TEXT = 'a newer edit typed before the refusal came back'
const STOCK_DEEP_TEXT = 'a nested prompt'
const KEPT_ROOT_TEXT = 'a harbour edited at the root'

type DeepText = ReturnType<
  ReturnType<
    AgentConversationHarness['vueNodes']['getNodeLocator']
  >['getByRole']
>

function nestedDefinition(): ReturnType<typeof agentNestedSubgraphDefinition> {
  const outer = agentNestedSubgraphDefinition()
  const inner = outer.definitions?.subgraphs?.[0]
  if (!inner) throw new Error('the nested definition has no inner definition')
  for (const [graph, id] of [
    [outer, INNER_HOST_ID],
    [inner, INNER_TEXT_NODE_ID],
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

async function expectSoleNode(comfyPage: ComfyPage, id: number): Promise<void> {
  await comfyPage.nextFrame()
  await expect
    .poll(() =>
      comfyPage.page.evaluate(() =>
        window.app!.canvas.graph!.nodes.map((node) => String(node.id)),
      ),
    )
    .toEqual([String(id)])
  await expect(comfyPage.vueNodes.getNodeLocator(String(id))).toBeVisible()
}

async function openDeepText(
  agentConversation: AgentConversationHarness,
  comfyPage: ComfyPage,
  instanceId: string,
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

async function soleNodeId(comfyPage: ComfyPage): Promise<string> {
  await comfyPage.nextFrame()
  let ids: string[] = []
  await expect
    .poll(async () => {
      ids = await comfyPage.page.evaluate(() =>
        window.app!.canvas.graph!.nodes.map((node) => String(node.id)),
      )
      return ids.length
    })
    .toBe(1)
  return ids[0]
}

async function openStockDeepText(
  agentConversation: AgentConversationHarness,
  comfyPage: ComfyPage,
  instanceId: string,
): Promise<{ text: DeepText; route: string[] }> {
  const { vueNodes } = agentConversation
  await vueNodes.enterSubgraph(instanceId)
  const hostId = await soleNodeId(comfyPage)
  await vueNodes.enterSubgraph(hostId)
  const textNodeId = await soleNodeId(comfyPage)
  const text = vueNodes
    .getNodeLocator(textNodeId)
    .getByRole('textbox', { name: 'text', exact: true })
  await expect(text).toBeVisible()
  return { text, route: [hostId, textNodeId] }
}

async function addHeldInstance(
  agentConversation: AgentConversationHarness,
  position: [number, number],
): Promise<string> {
  const before = agentConversation.humanOpOutcomes().length
  const id = await agentConversation.addNodeOfType(NESTED_OUTER_ID, position)
  await expect(agentConversation.vueNodes.getNodeLocator(id)).toBeVisible()
  await expect.poll(() => agentConversation.heldHumanOpCount()).toBe(1)
  agentConversation.releaseHeldHumanOps()
  await expect
    .poll(() => outcomesSince(agentConversation, before))
    .toEqual(['applied'])
  return id
}

function outcomesSince(
  agentConversation: AgentConversationHarness,
  start: number,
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
      description: 'https://linear.app/comfyorg/issue/FRONT-5327',
    },
  },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'apply' })

    test('puts the saved text back, keeps accepted edits, and still shows it after reopening', async ({
      agentConversation,
      comfyPage,
      page,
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
                NESTED_OUTER_ID,
              ),
            )
            .toBe(true)
          const before = agentConversation.humanOpOutcomes().length
          const id = await agentConversation.addNodeOfType(
            NESTED_OUTER_ID,
            [300, 600],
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
            [900, 600],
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
              `Rejected: node ${INNER_TEXT_NODE_ID} text (shared_definition_unforked)`,
            )
            .first(),
        ).toBeVisible()
        await expect(deepText).toHaveValue(KEPT_DEEP_TEXT)
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      await test.step('the neighboring instance shows the saved text too', async () => {
        const neighbor = await openDeepText(
          agentConversation,
          comfyPage,
          second,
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
          agentConversation.hostWidgetValue(ROOT_TEXT_NODE_ID, 'text'),
        ).toBe(KEPT_ROOT_TEXT)
        await expect(rootText).toHaveValue(KEPT_ROOT_TEXT)
      })

      await test.step('save, close and reopen, then reattach the Agent', async () => {
        await topbar.saveWorkflowAs(SAVED_NAME)
        const saved = JSON.stringify(
          await agentConversation.savedWorkflowContent(),
        )
        expect(saved).toContain(KEPT_DEEP_TEXT)
        expect(saved).not.toContain(REFUSED_DEEP_TEXT)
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
          'catch-up landed after reopen',
        )
      })

      await test.step('after reopening both instances show the saved text', async () => {
        await expect(
          vueNodes
            .getNodeLocator(ROOT_TEXT_NODE_ID)
            .getByRole('textbox', { name: 'text', exact: true }),
        ).toHaveValue(KEPT_ROOT_TEXT)
        for (const instance of [first, second]) {
          const deepText = await openDeepText(
            agentConversation,
            comfyPage,
            instance,
          )
          await expect(deepText).toHaveValue(KEPT_DEEP_TEXT)
          await comfyPage.subgraph.exitViaBreadcrumb()
        }
        await expect(page.getByText(REFUSED_DEEP_TEXT)).toHaveCount(0)
      })
    })
  },
)

test.describe(
  'Agent manual edit two subgraphs deep through renumbered interior ids',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5327',
    },
  },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'apply' })

    test('a refused deep edit gives way to the saved text, saved and after reopening', async ({
      agentConversation,
      comfyPage,
      page,
    }) => {
      test.setTimeout(150_000)
      const { topbar } = agentConversation
      const savedName = `${SAVED_NAME} renumbered`

      await test.step('attach the Agent to the workflow', async () => {
        await agentConversation.persistSavedWorkflow()
        await agentConversation.runTurns()
      })

      const instance =
        await test.step('the stock nested definition, interior ids colliding', async () => {
          agentConversation.pushNestedDefinition(
            agentNestedSubgraphDefinition(),
          )
          await expect
            .poll(() =>
              page.evaluate(
                (outerId) => window.app!.graph.subgraphs.has(outerId),
                NESTED_OUTER_ID,
              ),
            )
            .toBe(true)
          const before = agentConversation.humanOpOutcomes().length
          const id = await agentConversation.addNodeOfType(
            NESTED_OUTER_ID,
            [300, 600],
          )
          await expect
            .poll(() => outcomesSince(agentConversation, before))
            .toEqual(['applied'])
          return id
        })

      await test.step('the refused deep edit gives way to the saved text', async () => {
        const { text, route } = await openStockDeepText(
          agentConversation,
          comfyPage,
          instance,
        )
        expect(route).not.toEqual(['1', '1'])
        await expect(text).toHaveValue(STOCK_DEEP_TEXT)
        const before = agentConversation.humanOpOutcomes().length
        await typeInto(text, REFUSED_DEEP_TEXT)
        await expect
          .poll(() => outcomesSince(agentConversation, before))
          .toEqual(['rejected'])
        await expect(text).toHaveValue(STOCK_DEEP_TEXT)
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      await test.step('the saved file holds the saved text', async () => {
        await topbar.saveWorkflowAs(savedName)
        const saved = JSON.stringify(
          await agentConversation.savedWorkflowContent(),
        )
        expect(saved).toContain(STOCK_DEEP_TEXT)
        expect(saved).not.toContain(REFUSED_DEEP_TEXT)
      })

      await test.step('after reopening the saved text is still shown', async () => {
        await topbar.closeWorkflowTab(savedName)
        await expect(topbar.getWorkflowTab(savedName)).toHaveCount(0)
        await comfyPage.workflow.openPersistedWorkflow(savedName)
        const { text } = await openStockDeepText(
          agentConversation,
          comfyPage,
          instance,
        )
        await expect(text).toHaveValue(STOCK_DEEP_TEXT)
        await expect(page.getByText(REFUSED_DEEP_TEXT)).toHaveCount(0)
      })
    })
  },
)

test.describe(
  'Agent manual edit two subgraphs deep refused while a newer one waits',
  {
    tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'],
    annotation: {
      type: 'issue',
      description: 'https://linear.app/comfyorg/issue/FRONT-5327',
    },
  },
  () => {
    test.use({ conversationCase: CASE, humanOpsHost: 'hold' })

    test('the older refusal leaves the newer text on the canvas and in the saved file', async ({
      agentConversation,
      comfyPage,
      page,
    }) => {
      test.setTimeout(150_000)
      const { topbar, vueNodes } = agentConversation
      const savedName = `${SAVED_NAME} newer`

      await test.step('attach the Agent to the workflow', async () => {
        await agentConversation.persistSavedWorkflow()
        await agentConversation.runTurns()
      })

      const [neighbor, kept] =
        await test.step('two instances share a nested definition', async () => {
          agentConversation.pushNestedDefinition(nestedDefinition())
          await expect
            .poll(() =>
              page.evaluate(
                (outerId) => window.app!.graph.subgraphs.has(outerId),
                NESTED_OUTER_ID,
              ),
            )
            .toBe(true)
          return [
            await addHeldInstance(agentConversation, [300, 600]),
            await addHeldInstance(agentConversation, [900, 600]),
          ]
        })

      const beforeEdits = agentConversation.humanOpOutcomes().length

      await test.step('the older refusal does not rewind a newer edit', async () => {
        const text = await openDeepText(agentConversation, comfyPage, kept)
        await typeInto(text, REFUSED_DEEP_TEXT)
        await expect.poll(() => agentConversation.heldHumanOpCount()).toBe(1)
        await typeInto(text, NEWER_DEEP_TEXT)
        agentConversation.releaseHeldHumanOps()
        await expect
          .poll(() => outcomesSince(agentConversation, beforeEdits))
          .toEqual(['rejected'])
        await expect(text).toHaveValue(NEWER_DEEP_TEXT)
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      await test.step('the newer edit lands once the neighbor is gone', async () => {
        await expect.poll(() => agentConversation.heldHumanOpCount()).toBe(1)
        agentConversation.pushHostOps([
          { op: 'delete_node', node_id: Number(neighbor), removed_links: [] },
        ])
        await expect(vueNodes.getNodeLocator(neighbor)).toHaveCount(0)
        agentConversation.releaseHeldHumanOps()
        await expect
          .poll(() => outcomesSince(agentConversation, beforeEdits))
          .toEqual(['rejected', 'applied'])
        const text = await openDeepText(agentConversation, comfyPage, kept)
        await expect(text).toHaveValue(NEWER_DEEP_TEXT)
        await comfyPage.subgraph.exitViaBreadcrumb()
      })

      await test.step('the saved file holds the newer text', async () => {
        await topbar.saveWorkflowAs(savedName)
        const saved = JSON.stringify(
          await agentConversation.savedWorkflowContent(),
        )
        expect(saved).toContain(NEWER_DEEP_TEXT)
        expect(saved).not.toContain(REFUSED_DEEP_TEXT)
      })

      await test.step('after reopening the newer text is still shown', async () => {
        await topbar.closeWorkflowTab(savedName)
        await expect(topbar.getWorkflowTab(savedName)).toHaveCount(0)
        await comfyPage.workflow.openPersistedWorkflow(savedName)
        const text = await openDeepText(agentConversation, comfyPage, kept)
        await expect(text).toHaveValue(NEWER_DEEP_TEXT)
      })
    })
  },
)
