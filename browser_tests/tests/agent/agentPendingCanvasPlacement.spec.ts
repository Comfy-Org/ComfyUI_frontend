import { expect } from '@playwright/test'

import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'

test.describe(
  'Pending canvas placement beside the Agent composer',
  { tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.NodeSearchBoxImpl.FollowCursor': true },
      objectInfo: 'server'
    })

    // Regression for FRONT-4615 (https://github.com/Comfy-Org/ComfyUI_frontend/pull/24839).
    test('keeps the node when the user focuses the composer and sends', async ({
      agentPanel,
      comfyPage
    }) => {
      await comfyPage.workflow.newBlankWorkflow()
      await agentPanel.open()

      const position = { x: 300, y: 300 }
      const { searchBoxV2 } = comfyPage
      await searchBoxV2.openByDoubleClickCanvas(position)
      await searchBoxV2.input.fill('KSampler')
      await expect(searchBoxV2.results.first()).toContainText('KSampler')
      await searchBoxV2.input.press('Enter')
      await expect(searchBoxV2.dialog).toBeHidden()

      const ghost = comfyPage.page.locator('[data-node-id][data-ghost]')
      await expect(ghost).toBeVisible()
      await expect(ghost).toHaveAttribute('data-node-id', /.+/)
      const nodeId = await ghost.getAttribute('data-node-id')
      const node = comfyPage.vueNodes.getNodeLocator(nodeId!)

      const prompt = 'What does this node do?'
      await agentPanel.composer.click()
      await expect(agentPanel.composer).toBeFocused()
      await agentPanel.composer.fill(prompt)
      await agentPanel.sendButton.click()
      await expect(agentPanel.userMessageBubbles).toContainText(prompt)

      await expect(node).toBeVisible()
      await expect(node).not.toHaveAttribute('data-ghost')
      await comfyPage.canvasOps.pan({ x: -100, y: 0 }, position)
      await expect(node).toBeVisible()
    })
  }
)
