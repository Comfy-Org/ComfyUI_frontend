import { agentTest } from '@e2e/fixtures/agentPanelFixture'
import { AgentMultiAutogrowRealignHarness } from '@e2e/fixtures/helpers/AgentMultiAutogrowRealignHarness'

export {
  CORRUPTED_PROMPT,
  SENTINEL_HEIGHT,
  SENTINEL_PROMPT,
  SENTINEL_WIDTH,
} from '@e2e/fixtures/helpers/AgentMultiAutogrowRealignHarness'

export const agentMultiAutogrowRealignTest = agentTest.extend<{
  realign: AgentMultiAutogrowRealignHarness
}>({
  realign: async ({ page }, use) => {
    const harness = new AgentMultiAutogrowRealignHarness(page)
    await harness.setUp()
    await harness.bindAndAwaitFirstTurn()
    await use(harness)
  },
})
