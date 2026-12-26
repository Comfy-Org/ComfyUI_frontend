import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { expect } from '@playwright/test'

/**
 * The canvas shows a different cursor over a node body (move) and over a
 * node's input / output slot (crosshair), so the user can tell before
 * committing to a drag whether the node will be moved or a new link will be
 * created.
 *
 * @see https://github.com/Comfy-Org/ComfyUI_frontend/issues/14968
 */
test.describe('Canvas cursor style', () => {
  test('Node body and connection slot use different cursors', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('default')

    const getCursorStyle = async () =>
      await comfyPage.page.evaluate(
        () => document.getElementById('graph-canvas')!.style.cursor || 'default'
      )

    // Hovering the body of a node must offer the move cursor.
    const node = await comfyPage.nodeOps.getNodeRefByType('KSampler')
    const nodePos = await node.getPosition()
    const nodeSize = await node.getSize()
    const bodyPoint = {
      x: nodePos.x + nodeSize.width / 2,
      y: nodePos.y + nodeSize.height / 2,
    }

    await comfyPage.page.mouse.move(bodyPoint.x, bodyPoint.y)
    await expect.poll(() => getCursorStyle()).toBe('move')

    // Hovering a slot must keep the crosshair cursor, which is the hint that
    // dragging from here creates a link.
    const clipNode = await comfyPage.nodeOps.getNodeRefByType('CLIPTextEncode')
    const clipInput = await clipNode.getInput(0)
    const slotPos = await clipInput.getPosition()

    await comfyPage.page.mouse.move(slotPos.x, slotPos.y)
    await expect.poll(() => getCursorStyle()).toBe('crosshair')
  })
})
