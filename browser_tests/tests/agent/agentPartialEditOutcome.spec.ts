import { expect } from '@playwright/test'

import { agentTest as test } from '@e2e/fixtures/agentPanelFixture'
import {
  AGENT_NODE_IDS,
  addLoadImageNode
} from '@e2e/fixtures/data/agent/agentRemoteApply'
import { AgentRemoteApplyHarness } from '@e2e/fixtures/helpers/AgentRemoteApplyHarness'

test.describe(
  'partial agent canvas edits',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  () => {
    test.describe.configure({ timeout: 60_000 })

    test('keeps the accepted prefix and waits for a clean refresh before recovery', async ({
      page
    }) => {
      const agent = new AgentRemoteApplyHarness(page)
      await agent.setUp()
      await agent.openAndTarget()
      await agent.sendPrompt('Add two Load Image nodes.')
      await agent.hostSocket.waitForSubscribe()

      const initialSubscribes = agent.hostSocket
        .clientDocFrames()
        .filter(({ type }) => type === 'doc_subscribe').length
      const [acceptedNodeId, unrelatedNodeId] = AGENT_NODE_IDS
      const accepted = agent.applyOnHost([addLoadImageNode(acceptedNodeId, 0)])
      agent.hostSocket.pauseSubscribes(agent.turn.workflow_id)
      agent.reportPartialToolCall('call-partial', accepted)
      agent.finishTurn(
        'One edit was applied before the canvas rejected the next.'
      )

      await agent.expectTurnReportedFinished()
      await agent.openWorkSummary()
      const row = agent.toolRow('Run script')
      const pendingStatus =
        'Run script — Applied 1 change; 1 was not applied — refreshing canvas…'
      const pendingLabel = row.locator('span.truncate')
      await expect(pendingLabel).toHaveText(pendingStatus)
      expect(
        await pendingLabel.evaluate(
          (element) => element.scrollWidth > element.clientWidth
        )
      ).toBe(true)
      await expect(pendingLabel).toHaveAttribute('title', pendingStatus)
      await expect
        .poll(
          () =>
            agent.hostSocket
              .clientDocFrames()
              .filter(({ type }) => type === 'doc_subscribe').length
        )
        .toBeGreaterThan(initialSubscribes)
      expect(
        agent.hostSocket
          .clientDocFrames()
          .filter(({ type }) => type === 'doc_ops')
      ).toEqual([])

      agent.broadcast(accepted)
      await expect(agent.node(acceptedNodeId)).toBeVisible()
      await expect(agent.node(acceptedNodeId)).toHaveCount(1)

      const unrelated = agent.applyOnHost([
        addLoadImageNode(unrelatedNodeId, 1)
      ])
      agent.broadcast(unrelated)
      await expect(agent.node(unrelatedNodeId)).toBeVisible()
      await expect(row).toContainText(
        'Applied 1 change; 1 was not applied — refreshing canvas…'
      )

      agent.hostSocket.resumeSubscribe(agent.turn.workflow_id)
      await expect(row).toContainText(
        'Applied 1 change; 1 was not applied. Canvas refreshed.'
      )
      await expect(agent.node(acceptedNodeId)).toHaveCount(1)
      expect(
        agent.hostSocket
          .clientDocFrames()
          .filter(({ type }) => type === 'doc_ops')
      ).toEqual([])
    })
  }
)
