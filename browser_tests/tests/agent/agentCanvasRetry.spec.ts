import { expect } from '@playwright/test'

import { agentCanvasRetryTest as test } from '@e2e/fixtures/agentCanvasRetryFixture'

test.use({
  conversationCase: 'agent-rec-text-only-answer',
  crdtDebugEnabled: true,
  permissions: ['clipboard-read', 'clipboard-write']
})

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('Comfy.Agent.CrdtDevPanel.open', 'true')
  })
})

test(
  'a later deletion retries while an earlier deletion keeps the canvas stale',
  {
    tag: ['@cloud', '@agent', '@vue-nodes'],
    annotation: {
      type: 'regression',
      description:
        'https://github.com/Comfy-Org/ComfyUI_frontend/pull/25500#discussion_r4905183932'
    }
  },
  async ({ agentConversation, blockCanvasRemovals, page }) => {
    test.setTimeout(90_000)
    await agentConversation.runTurns()
    const earlier = agentConversation.vueNodes.getNodeLocator('3')
    const later = agentConversation.vueNodes.getNodeLocator('9')
    await expect(earlier).toBeVisible()
    await expect(later).toBeVisible()
    const unblockRemoval = await blockCanvasRemovals(['3', '9'])

    await test.step('Both remote deletions fail on the live canvas', async () => {
      agentConversation.pushHostOps([
        { op: 'delete_node', node_id: 3, removed_links: [2, 3, 4] }
      ])
      agentConversation.pushHostOps([
        { op: 'delete_node', node_id: 9, removed_links: [6] }
      ])
      await agentConversation.waitForPendingFrames(
        '6',
        'text',
        'Both deletes received'
      )
      await expect(earlier).toBeVisible()
      await expect(later).toBeVisible()
    })

    await test.step('The next canvas edit retries both deletions', async () => {
      await unblockRemoval('9')
      await agentConversation.waitForPendingFrames(
        '6',
        'text',
        'Retry triggered'
      )
      await expect(later).toHaveCount(0)
      await expect(earlier).toBeVisible()

      await page.getByTestId('crdt-dev-panel-copy-report').click()
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toContain('**Stale cause:** projection_failed')
    })
  }
)
