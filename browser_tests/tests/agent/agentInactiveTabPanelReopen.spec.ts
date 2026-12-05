import { expect } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }
import {
  SUBSCRIBE_ACK_MAX_TIMEOUTS,
  SUBSCRIBE_ACK_TIMEOUT_MS,
  SUBSCRIBE_CATCHUP_GRACE_MS
} from '@/workbench/extensions/agent/crdt/lifecycleTiming'

import { agentTest as test } from '@e2e/fixtures/agentPanelFixture'
import { Topbar } from '@e2e/fixtures/components/Topbar'
import { addLoadImageNode } from '@e2e/fixtures/data/agent/agentRemoteApply'
import { AgentRemoteApplyHarness } from '@e2e/fixtures/helpers/AgentRemoteApplyHarness'
import { nextFrame } from '@e2e/fixtures/utils/timing'

test(
  'reopening Agent on another tab stays free of sync errors and catches up on return (#24969)',
  { tag: ['@cloud', '@agent', '@vue-nodes'] },
  async ({ page }) => {
    const agent = new AgentRemoteApplyHarness(page)
    const topbar = new Topbar(page)
    const initialNode = 7_010_101
    test.setTimeout(90_000)
    const deletedNode = 7_010_103
    const missedNode = 7_010_102
    const confirmationNode = 7_010_104
    const syncFailure = page.getByText(
      enMessages.agent.workflowSyncFailedTitle,
      { exact: true }
    )

    await agent.setUp()
    await agent.openAndTarget()
    await agent.sendPrompt('Watch this workflow for changes.')
    await agent.hostSocket.waitForSubscribe()
    agent.applyAndBroadcast([
      addLoadImageNode(initialNode, 0),
      addLoadImageNode(deletedNode, 1)
    ])
    await expect(agent.node(initialNode)).toBeVisible()
    agent.finishTurn('I am watching this workflow.')
    await expect(
      agent.panel.getByText('I am watching this workflow.', { exact: true })
    ).toBeVisible()
    await expect(agent.stopButton).toHaveCount(0)

    await page.clock.install()

    await test.step('leave a canvas edit awaiting confirmation', async () => {
      await agent.vueNodes.selectNode(String(deletedNode))
      await page.keyboard.press('Delete')
      await expect(agent.node(deletedNode)).toHaveCount(0)
      await expect
        .poll(() => agent.hostSocket.heldClientOps().map((op) => op.op))
        .toContain('delete_node')
    })

    await test.step('reopen the panel with the bound workflow in the background', async () => {
      await topbar.newWorkflowButton.click()
      await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
      await expect(agent.node(initialNode)).toHaveCount(0)
      agent.applyOnHost([addLoadImageNode(missedNode, 2)])

      await agent.agentPanel.close()
      await agent.agentPanel.open()
      await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
      await page.clock.runFor(
        SUBSCRIBE_ACK_MAX_TIMEOUTS * SUBSCRIBE_ACK_TIMEOUT_MS +
          SUBSCRIBE_CATCHUP_GRACE_MS
      )
      // Inactive refresh retries can fail locally without sending a subscribe.
      // Give their callbacks a browser frame to render before checking the UI.
      await nextFrame(page)
      await expect(agent.agentPanel.composer).toBeEditable()
      await expect(topbar.getTab(1).and(topbar.getActiveTab())).toBeVisible()
      await expect(agent.node(initialNode)).toHaveCount(0)
      await expect(agent.node(missedNode)).toHaveCount(0)
      await expect(syncFailure).toHaveCount(0)
    })

    await test.step('return to the bound workflow and see the missed edit', async () => {
      await topbar.getTab(0).click()
      await expect(topbar.getTab(0).and(topbar.getActiveTab())).toBeVisible()
      await expect(agent.node(initialNode)).toBeVisible()
      await expect(agent.node(missedNode)).toBeVisible()
      await expect(agent.node(deletedNode)).toHaveCount(0)
      expect(agent.hostSocket.releaseHeldClientOps()).toEqual(
        expect.arrayContaining([expect.objectContaining({ op: 'delete_node' })])
      )
      // A later host frame proves the browser has caught up past the delete.
      agent.applyAndBroadcast([addLoadImageNode(confirmationNode, 3)])
      await expect(agent.node(confirmationNode)).toBeVisible()
      await expect(agent.node(deletedNode)).toHaveCount(0)
    })
  }
)
