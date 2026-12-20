import { agentTest } from '@e2e/fixtures/agentPanelFixture'
import { AgentExecutionHelper } from '@e2e/fixtures/helpers/AgentExecutionHelper'
import { AgentMultiAutogrowRealignHarness } from '@e2e/fixtures/helpers/AgentMultiAutogrowRealignHarness'

export interface AgentExecutionRig {
  harness: AgentMultiAutogrowRealignHarness
  execution: AgentExecutionHelper
}

export const agentExecutionTest = agentTest.extend<{
  rig: AgentExecutionRig
}>({
  rig: async ({ page }, use) => {
    const harness = new AgentMultiAutogrowRealignHarness(page)
    await harness.setUp({ settings: { 'Comfy.Queue.QPOV2': false } })
    const execution = new AgentExecutionHelper(page, harness.hostSocket)
    await execution.install()
    await harness.bindAndAwaitFirstTurn()
    await use({ harness, execution })
  },
})
