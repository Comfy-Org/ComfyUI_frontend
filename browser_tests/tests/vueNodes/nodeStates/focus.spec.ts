import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { VideoPreview } from '@e2e/fixtures/components/VideoPreview'
import { fitToViewInstant } from '@e2e/fixtures/utils/fitToView'
import { assetPath } from '@e2e/fixtures/utils/paths'

test.describe('Vue node focus', { tag: ['@vue-nodes', '@node'] }, () => {
  test('holding Shift does not outline slot hit areas on a selected node', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
    await fitToViewInstant(comfyPage)

    const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')

    await node.select()
    await expect(node.root).toBeFocused()
    await expect(node.selectionOutline).toBeVisible()
    await node.expectNoRootFocusOutline()

    await comfyPage.page.keyboard.down('Shift')

    await expect(node.root).toBeFocused()
    await node.expectNoRootFocusOutline()
    await expect(node.selectionOutline).toBeVisible()

    await comfyPage.page.keyboard.up('Shift')
    await node.expectNoRootFocusOutline()
  })

  test('a focused node passes key presses to the selected node like the canvas does', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
    await fitToViewInstant(comfyPage)
    const [ref] = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
    await comfyPage.page.evaluate((id) => {
      const node = window.app!.graph.getNodeById(id)!
      let presses = 0
      node.onKeyDown = (event) => {
        node.title = `Pressed ${event.key} ${++presses}`
      }
    }, ref.id)
    const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')

    await node.select()
    await expect(node.root).toBeFocused()
    await node.root.press('z')

    await expect(node.title).toHaveText('Pressed z 1')
  })

  test('typing in a widget textarea on a selected node does not reach its onKeyDown', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('default')
    await fitToViewInstant(comfyPage)
    const [ref] = await comfyPage.nodeOps.getNodeRefsByType('CLIPTextEncode')
    await comfyPage.page.evaluate((id) => {
      const node = window.app!.graph.getNodeById(id)!
      node.onKeyDown = (event) => {
        node.title = `Pressed ${event.key}`
      }
    }, ref.id)
    const node = comfyPage.vueNodes.getNodeLocator(ref.id)
    const title = node.getByTestId('node-title')
    const initialTitle = await title.textContent()
    await node.locator('.lg-node-header').click()

    const text = node.getByRole('textbox').first()
    await text.focus()
    await text.press('z')

    await expect(text).toBeFocused()
    await expect(title).toHaveText(initialTitle ?? '')
  })

  test('Space on a focused video preview keeps its default action', async ({
    comfyPage,
    comfyFiles,
  }) => {
    const file = 'workflow.mp4'
    await comfyPage.menu.topbar.newWorkflowButton.click()
    await comfyPage.searchBoxV2.addNode('Load Video')
    const loadVideo = new VideoPreview(
      comfyPage.vueNodes.getNodeByTitle('Load Video'),
    )
    await loadVideo.upload.setInputFiles(assetPath(`workflowInMedia/${file}`))
    comfyFiles.deleteAfterTest({ filename: file, type: 'input' })
    await expect(loadVideo.video).toBeVisible()
    await comfyPage.page.evaluate(() => {
      window.addEventListener('keydown', (event) => {
        if (event.key === ' ')
          document.body.dataset.spacePrevented = String(event.defaultPrevented)
      })
    })

    await loadVideo.video.focus()
    await loadVideo.video.press('Space')

    await expect(comfyPage.page.locator('body')).toHaveAttribute(
      'data-space-prevented',
      'false',
    )
  })

  for (const forcedColors of ['none', 'active'] as const) {
    test(`keyboard focus is bounded for selected and unselected nodes with forced colors ${forcedColors}`, async ({
      comfyPage,
    }) => {
      await comfyPage.workflow.loadWorkflow('default')
      await fitToViewInstant(comfyPage)
      await comfyPage.page.emulateMedia({ forcedColors })

      const node = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      const otherNode =
        await comfyPage.vueNodes.getFixtureByTitle('Empty Latent Image')

      await node.root.press('Tab')
      await comfyPage.page.keyboard.press('Shift+Tab')

      await expect(node.root).toBeFocused()
      await expect(node.root).not.toHaveAttribute('data-emphasized')
      await node.expectNoRootOutline()
      await node.expectFocusOutline(true)
      await expect(node.focusOutline).toHaveCSS('border-top-width', '0px')

      await node.root.press('Tab')
      await expect(node.focusOutline).toBeHidden()

      await node.select()
      await comfyPage.page.keyboard.press('Control+a')
      await node.root.press('Tab')
      await comfyPage.page.keyboard.press('Shift+Tab')

      await expect(node.root).toBeFocused()
      await expect(node.root).toHaveAttribute('data-emphasized', 'true')
      await expect(otherNode.root).toHaveAttribute('data-emphasized', 'true')
      await node.expectNoRootFocusOutline()
      await node.expectFocusOutline(true)
      await otherNode.expectFocusOutline(false)
    })
  }
})
