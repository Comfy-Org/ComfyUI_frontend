import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'

test.describe('Pinching over editor chrome', { tag: '@canvas' }, () => {
  test('zooms the graph over the workflow tabs', async ({ comfyPage }) => {
    const tabs = comfyPage.page.getByTestId(TestIds.topbar.workflowTabStrip)
    await expect(tabs).toBeVisible()
    const scale = await comfyPage.canvasOps.getScale()

    await tabs.dispatchEvent('wheel', {
      ctrlKey: true,
      deltaY: -120,
      clientX: 400,
      clientY: 300,
      bubbles: true,
      cancelable: true,
    })
    await comfyPage.nextFrame()

    await expect
      .poll(() => comfyPage.canvasOps.getScale())
      .toBeGreaterThan(scale)
  })

  test('leaves the graph unchanged over a modal backdrop', async ({
    comfyPage,
  }) => {
    await comfyPage.settingDialog.open()
    const backdrop = comfyPage.page.getByTestId('dialog-overlay')
    await expect(backdrop).toBeVisible()
    const scale = await comfyPage.canvasOps.getScale()

    await backdrop.dispatchEvent('wheel', {
      ctrlKey: true,
      deltaY: -120,
      clientX: 400,
      clientY: 300,
      bubbles: true,
      cancelable: true,
    })
    await comfyPage.nextFrame()

    expect(await comfyPage.canvasOps.getScale()).toBe(scale)
  })

  test.describe('Litegraph legacy node search', () => {
    test.use({
      initialSettings: { 'Comfy.NodeSearchBoxImpl': 'litegraph (legacy)' },
    })

    test('leaves the graph unchanged over search', async ({ comfyPage }) => {
      await comfyPage.command.executeCommand('Workspace.SearchBox.Toggle')
      const search = comfyPage.page.locator('.litesearchbox input[type="text"]')
      await expect(search).toBeVisible()
      const scale = await comfyPage.canvasOps.getScale()

      await search.dispatchEvent('wheel', {
        ctrlKey: true,
        deltaY: -120,
        clientX: 400,
        clientY: 300,
        bubbles: true,
        cancelable: true,
      })
      await comfyPage.nextFrame()

      expect(await comfyPage.canvasOps.getScale()).toBe(scale)
    })
  })
})
