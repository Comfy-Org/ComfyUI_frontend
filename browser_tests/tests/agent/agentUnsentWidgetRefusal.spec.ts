import { expect } from '@playwright/test'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import {
  NESTED_INNER_ID,
  agentNestedSubgraphDefinition
} from '@e2e/fixtures/data/agent/agentHumanAddBlueprints'

// https://linear.app/comfyorg/issue/FRONT-5327
test.use({
  conversationCase: 'agent-rec-text-only-answer',
  humanOpsHost: 'apply'
})

test(
  'Agent restores an unsent text edit in both direct hosts of a shared definition',
  { tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'] },
  async ({ agentConversation: agent, comfyPage, page }) => {
    test.setTimeout(150000)
    const { vueNodes, topbar } = agent
    const kept = 'a lighthouse on the coast'
    const refused = 'unsent edit'
    const later = 'a later root edit'
    const name = 'Unsent refusal FRONT-5327'

    await agent.persistSavedWorkflow()
    await agent.runTurns()
    const definition =
      agentNestedSubgraphDefinition().definitions?.subgraphs?.[0]
    if (!definition) throw new Error('Missing prompt definition')
    agent.pushNestedDefinition(definition)
    await expect
      .poll(() =>
        page.evaluate(
          (id) => window.app!.graph.subgraphs.has(id),
          NESTED_INNER_ID
        )
      )
      .toBe(true)

    const start = agent.humanOpOutcomes().length
    const outcomes = () =>
      agent
        .humanOpOutcomes()
        .slice(start)
        .map((op) => op.outcome)
    const textbox = (id: string) =>
      vueNodes
        .getNodeLocator(id)
        .getByRole('textbox', { name: 'text', exact: true })
    const open = async (id: string) => {
      await vueNodes.enterSubgraph(id)
      const text = textbox('1')
      await expect(text).toBeVisible()
      return text
    }

    const first = await agent.addNodeOfType(NESTED_INNER_ID, [300, 600])
    await expect.poll(outcomes).toEqual(['applied'])
    const single = await open(first)
    await single.fill(kept)
    await single.press('Tab')
    await expect.poll(outcomes).toEqual(['applied', 'applied'])
    await comfyPage.subgraph.exitViaBreadcrumb()

    const second = await agent.addNodeOfType(NESTED_INNER_ID, [900, 600])
    await expect.poll(outcomes).toEqual(['applied', 'applied', 'applied'])
    const shared = await open(first)
    await expect(shared).toHaveValue(kept)
    await shared.fill(refused)
    await shared.press('Tab')
    await expect(
      page
        .getByRole('alert')
        .getByText(/Widget edit was rejected and was not saved/)
        .first()
    ).toBeVisible()
    expect(outcomes()).toHaveLength(3)
    await expect(shared).toHaveValue(kept)
    await comfyPage.subgraph.exitViaBreadcrumb()
    await expect(await open(second)).toHaveValue(kept)
    await comfyPage.subgraph.exitViaBreadcrumb()

    const root = textbox('6')
    await root.fill(later)
    await root.press('Tab')
    await expect.poll(() => agent.hostWidgetValue('6', 'text')).toBe(later)
    expect(outcomes()).toEqual(['applied', 'applied', 'applied', 'applied'])

    await topbar.saveWorkflowAs(name)
    const saved = JSON.stringify(await agent.savedWorkflowContent())
    expect(saved).toContain(kept)
    expect(saved).toContain(later)
    expect(saved).not.toContain(refused)
    await topbar.closeWorkflowTab(name)
    await expect(topbar.getWorkflowTab(name)).toHaveCount(0)
    await comfyPage.workflow.openPersistedWorkflow(name)
    await expect(root).toHaveValue(later)
    for (const id of [first, second]) {
      await expect(await open(id)).toHaveValue(kept)
      await comfyPage.subgraph.exitViaBreadcrumb()
    }
  }
)
