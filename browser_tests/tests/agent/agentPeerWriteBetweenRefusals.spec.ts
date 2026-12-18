import { expect } from '@playwright/test'
import { agentConversationTest as test } from '@e2e/fixtures/agentConversationFixture'
import {
  NESTED_INNER_ID,
  agentNestedSubgraphDefinition
} from '@e2e/fixtures/data/agent/agentHumanAddBlueprints'

test.use({
  conversationCase: 'agent-rec-text-only-answer',
  humanOpsHost: 'apply'
})

const cases = [
  { title: 'a different refused value', peer: true, second: 'four' },
  { title: 'the same refused value again', peer: true, second: 'three' },
  { title: 'contiguous refusals', peer: false, second: 'four' }
]

for (const { title, peer, second } of cases) {
  test(
    `Agent keeps the accepted text of a shared definition after ${title}${peer ? ' around a peer write' : ''}`,
    { tag: ['@cloud', '@agent', '@subgraph', '@widget', '@vue-nodes'] },
    async ({ agentConversation: agent, comfyPage, page }) => {
      test.setTimeout(150000)
      const { vueNodes, topbar } = agent
      const accepted = peer ? 'thirty' : 'twenty'
      const name = `Peer refusal ${second} ${peer ? 'peer' : 'solo'}`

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
      const refusalNotice = page
        .getByRole('alert')
        .getByText(/Widget edit was rejected and was not saved/)
        .first()

      const first = await agent.addNodeOfType(NESTED_INNER_ID, [300, 600])
      await expect.poll(outcomes).toEqual(['applied'])
      const single = await open(first)
      await single.fill('twenty')
      await single.press('Tab')
      await expect.poll(outcomes).toEqual(['applied', 'applied'])
      await comfyPage.subgraph.exitViaBreadcrumb()

      const secondHost = await agent.addNodeOfType(NESTED_INNER_ID, [900, 600])
      await expect.poll(outcomes).toEqual(['applied', 'applied', 'applied'])
      const shared = await open(first)
      await expect(shared).toHaveValue('twenty')

      // Hold page timers so the deferred restore of the first refusal is
      // still queued when the peer write and the second refusal land.
      await page.clock.install()
      await page.clock.pauseAt(Date.now() + 60_000)
      await shared.fill('three')
      await shared.press('Tab')
      await expect(refusalNotice).toBeVisible()
      await expect(shared).toHaveValue('three')
      if (peer) {
        // The host rejects an interior op on a definition with two
        // instances, so the peer's accepted value arrives the way the
        // document can carry it: the shared definition, rewritten.
        const rewritten = structuredClone(definition)
        const interior = rewritten.nodes?.[0]
        if (!interior) throw new Error('Missing interior prompt node')
        interior.widgets_values = ['thirty']
        agent.pushNestedDefinition(rewritten)
        await expect(shared).toHaveValue('thirty')
      }
      await shared.fill(second)
      await shared.press('Tab')
      await expect(shared).toHaveValue(second)
      await page.clock.resume()

      await expect(shared).toHaveValue(accepted)
      expect(outcomes()).toEqual(['applied', 'applied', 'applied'])
      await comfyPage.subgraph.exitViaBreadcrumb()
      await expect(await open(secondHost)).toHaveValue(accepted)
      await comfyPage.subgraph.exitViaBreadcrumb()

      await topbar.saveWorkflowAs(name)
      const saved = JSON.stringify(await agent.savedWorkflowContent())
      expect(saved).toContain(`"${accepted}"`)
      for (const stale of ['twenty', 'three', 'four'].filter(
        (value) => value !== accepted
      ))
        expect(saved).not.toContain(`"${stale}"`)
      await topbar.closeWorkflowTab(name)
      await expect(topbar.getWorkflowTab(name)).toHaveCount(0)
      await comfyPage.workflow.openPersistedWorkflow(name)
      for (const id of [first, secondHost]) {
        await expect(await open(id)).toHaveValue(accepted)
        await comfyPage.subgraph.exitViaBreadcrumb()
      }
    }
  )
}
