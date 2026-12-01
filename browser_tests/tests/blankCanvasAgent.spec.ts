import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'

test.describe('Blank canvas prompt', { tag: '@ui' }, () => {
  test.use({
    initialSettings: { 'Comfy.Experimental.BlankCanvasAgent': true }
  })

  test('keeps the bar in place when results appear', async ({ comfyPage }) => {
    await comfyPage.nodeOps.clearGraph()
    const input = comfyPage.page.getByTestId('blank-canvas-agent-input')
    await expect(input).toBeVisible()
    const emptyBox = await input.boundingBox()
    expect(emptyBox).not.toBeNull()

    for (const query of ['text to image', 'knit a sweater pattern']) {
      await input.fill(query)
      await expect(
        comfyPage.page.getByTestId('blank-canvas-agent-results')
      ).toBeVisible()
      await expect
        .poll(async () => (await input.boundingBox())?.y)
        .toBe(emptyBox?.y)
    }
  })
})
