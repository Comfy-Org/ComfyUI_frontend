import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import type { ParsedAgentPostMessageRequest } from '@e2e/fixtures/parsedAgentPostMessageRequest'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'
import { z } from 'zod'

const zDraftContent = z.object({
  nodes: z.array(z.object({ type: z.string() })),
})

test.describe(
  'Pending canvas placement beside the Agent composer',
  { tag: ['@cloud', '@agent', '@canvas', '@node', '@vue-nodes'] },
  () => {
    test.use({
      initialSettings: { 'Comfy.NodeSearchBoxImpl.FollowCursor': true },
      objectInfo: 'server',
    })

    // Regression for FRONT-4615 (https://github.com/Comfy-Org/ComfyUI_frontend/pull/24839).
    for (const method of ['pointer', 'programmatic focus'] as const) {
      test(`keeps the node when the composer is reached by ${method}`, async ({
        agentPanel,
        comfyPage,
      }) => {
        const posted: ParsedAgentPostMessageRequest[] = []
        await comfyPage.page.route(
          '**/api/agent/threads/*/messages',
          (route) => {
            const request = route.request()
            if (request.method() === 'POST')
              posted.push(
                zAgentPostMessageRequest.parse(request.postDataJSON()),
              )
            return route.fallback()
          },
        )
        await comfyPage.workflow.newBlankWorkflow()
        await comfyPage.newTabStart.dismiss()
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
        if (method === 'pointer') await agentPanel.composer.click()
        else await agentPanel.composer.focus()
        await expect(agentPanel.composer).toBeFocused()
        await expect(node).not.toHaveAttribute('data-ghost')
        await agentPanel.composer.fill(prompt)
        await agentPanel.sendButton.click()
        await expect(agentPanel.userMessageBubbles).toContainText(prompt)

        await expect.poll(() => posted.length).toBe(1)
        const draft = zDraftContent.parse(posted[0].draft?.content)
        expect(draft.nodes.map(({ type }) => type)).toContain('KSampler')

        await expect(node).toBeVisible()
        const placed = await node.boundingBox()
        await comfyPage.page.mouse.move(position.x + 150, position.y + 150)
        await comfyPage.nextFrame()
        await expect(node).toBeVisible()
        expect(await node.boundingBox()).toEqual(placed)
      })
    }
  },
)
