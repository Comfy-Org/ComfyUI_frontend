import { AgentPendingPlacementHelper } from '@e2e/fixtures/helpers/AgentPendingPlacementHelper'
import { agentTest } from '@e2e/tests/agent/agentPanelMocks'

export const agentPendingPlacementTest = agentTest.extend<{
  pendingPlacement: AgentPendingPlacementHelper
}>({
  pendingPlacement: async ({ comfyPage, agentPanel }, use) => {
    await use(new AgentPendingPlacementHelper(comfyPage, agentPanel))
  },
})
