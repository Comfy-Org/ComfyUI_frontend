import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe('Prompt dialog spacing', { tag: '@ui' }, () => {
  test('keeps the filename label close to the Export Workflow title', async ({
    comfyPage,
  }) => {
    await comfyPage.menu.topbar.triggerTopbarCommand(['File', 'Export'])

    const dialog = comfyPage.page.getByRole('dialog', {
      name: 'Export Workflow',
    })
    const title = dialog.getByRole('heading', { name: 'Export Workflow' })
    const label = dialog.getByText('Enter the filename:')
    await expect(label).toBeVisible()

    await expect
      .poll(async () => {
        const titleBox = await title.boundingBox()
        const labelBox = await label.boundingBox()
        if (!titleBox || !labelBox) return Number.NaN
        return labelBox.y - (titleBox.y + titleBox.height)
      })
      .toBeLessThan(32)
  })
})
