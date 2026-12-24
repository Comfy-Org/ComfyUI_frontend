import {
  AGENT_NODE_IDS,
  addLoadImageNode,
} from '@e2e/fixtures/data/agent/agentRemoteApply'
import { desktopAgentConsentTest as test } from '@e2e/fixtures/desktopAgentConsentFixture'
import { AgentRemoteApplyHarness } from '@e2e/fixtures/helpers/AgentRemoteApplyHarness'
import { expect } from '@playwright/test'

test.describe(
  'Desktop Agent socket credential refusal',
  { tag: ['@desktop', '@agent', '@ui', '@vue-nodes'] },
  () => {
    test.use({ desktopSignedIn: true })
    test.describe.configure({ timeout: 60_000 })

    test('reconnects with the token Desktop renews after the socket refuses the old one', async ({
      page,
    }) => {
      const agent = new AgentRemoteApplyHarness(page)
      const [nodeId] = AGENT_NODE_IDS
      agent.hostSocket.refuseSubscribes('unauthorized', 1, () => {
        agent.applyOnHost([addLoadImageNode(nodeId, 0)])
      })
      await agent.setUp()
      await agent.openAndTarget()
      await agent.sendPrompt('add a load image node')
      await agent.hostSocket.waitForSubscribe()

      agent.reportToolCall('add_node', 'call-add-one')
      agent.finishTurn('Added a Load Image node.')

      await expect(agent.node(nodeId)).toBeVisible({ timeout: 30_000 })
      expect(agent.hostSocket.connectionTokens()).toEqual([
        'mock-workspace-token',
        'mock-workspace-token-renewed',
      ])
      await expect(agent.panel.getByRole('alert')).toHaveCount(0)
    })
  },
)
