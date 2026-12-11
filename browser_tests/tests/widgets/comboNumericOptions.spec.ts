import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'

// Sentry https://comfy-org.sentry.io/issues/7895054528/ : clicking a combo
// whose options are numbers threw "Invalid value used in weak set" and the
// dropdown never opened.
test.describe('Combo widget with numeric options', { tag: '@widget' }, () => {
  test('opens the dropdown and lists every numeric option', async ({
    comfyPage
  }) => {
    const pageErrors: string[] = []
    comfyPage.page.on('pageerror', (error) => pageErrors.push(error.message))

    await comfyPage.workflow.loadWorkflow('nodes/single_ksampler')
    const ksampler = (await comfyPage.nodeOps.getNodeRefsByType('KSampler'))[0]
    await comfyPage.page.evaluate((id) => {
      const node = window.app!.canvas.graph!.getNodeById(id)!
      const widget = node.widgets!.find((w) => w.name === 'sampler_name')!
      widget.options.values = [1, 2, 4]
      widget.value = 1
      node.setDirtyCanvas(true, true)
    }, ksampler.id)

    const combo = await ksampler.getWidgetByName('sampler_name')
    await combo.click()

    const menu = comfyPage.page.locator('.litecontextmenu')
    await expect(menu).toBeVisible()
    await expect(menu.locator('.litemenu-entry')).toHaveText(['1', '2', '4'])
    expect(pageErrors).toEqual([])
  })
})
