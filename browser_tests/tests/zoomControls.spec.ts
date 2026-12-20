import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'

test.describe('Zoom Controls', { tag: '@canvas' }, () => {
  test.use({ initialSettings: { 'Comfy.Graph.CanvasMenu': true } })

  test.beforeEach(async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('default')
    await comfyPage.page.waitForFunction(() => window.app && window.app.canvas)
  })

  test('Default zoom is 100% and node has a size', async ({ comfyPage }) => {
    await expect
      .poll(() =>
        comfyPage.page.evaluate(
          () => window.app!.graph.nodes[0]?.size?.[0] ?? 0,
        ),
      )
      .toBeGreaterThan(0)
    await expect
      .poll(() =>
        comfyPage.page.evaluate(
          () => window.app!.graph.nodes[0]?.size?.[1] ?? 0,
        ),
      )
      .toBeGreaterThan(0)

    const zoomButton = comfyPage.page.getByTestId(
      TestIds.canvas.zoomControlsButton,
    )
    await expect(zoomButton).toContainText('100%')

    await expect.poll(() => comfyPage.canvasOps.getScale()).toBeCloseTo(1.0, 1)
  })

  test('Zoom percentage keeps its width while the digit count is the same', async ({
    comfyPage,
  }) => {
    const zoomButton = comfyPage.page.getByTestId(
      TestIds.canvas.zoomControlsButton,
    )
    const labelWidthAt = async (scale: number) => {
      await comfyPage.canvasOps.setScale(scale)
      await comfyPage.page.evaluate(() =>
        window.app!.canvas.setDirty(true, true),
      )
      const label = zoomButton.getByText(`${Math.round(scale * 100)}%`, {
        exact: true,
      })
      await expect(label).toBeVisible()
      return (await label.boundingBox())?.width
    }

    const width = await labelWidthAt(1)
    for (const scale of [1.11, 4.44, 8.88]) {
      expect(await labelWidthAt(scale)).toBe(width)
    }
  })

  test('Zoom to fit reduces percentage', async ({ comfyPage }) => {
    const zoomButton = comfyPage.page.getByTestId(
      TestIds.canvas.zoomControlsButton,
    )
    await zoomButton.click()
    await comfyPage.nextFrame()

    const zoomToFit = comfyPage.page.getByTestId(TestIds.canvas.zoomToFitAction)
    await expect(zoomToFit).toBeVisible()
    await zoomToFit.click()

    await expect.poll(() => comfyPage.canvasOps.getScale()).toBeLessThan(1.0)

    await expect(zoomButton).not.toContainText('100%')
  })

  test('Zoom out reduces percentage', async ({ comfyPage }) => {
    const initialScale = await comfyPage.canvasOps.getScale()

    const zoomButton = comfyPage.page.getByTestId(
      TestIds.canvas.zoomControlsButton,
    )
    await zoomButton.click()
    await comfyPage.nextFrame()

    const zoomOut = comfyPage.page.getByTestId(TestIds.canvas.zoomOutAction)
    await zoomOut.click()
    await comfyPage.nextFrame()

    await expect
      .poll(() => comfyPage.canvasOps.getScale())
      .toBeLessThan(initialScale)
  })

  test('Zoom out clamps at 1% minimum', async ({ comfyPage }) => {
    const zoomButton = comfyPage.page.getByTestId(
      TestIds.canvas.zoomControlsButton,
    )
    await zoomButton.click()
    await comfyPage.nextFrame()

    const zoomOut = comfyPage.page.getByTestId(TestIds.canvas.zoomOutAction)
    for (let i = 0; i < 60; i++) {
      await zoomOut.click()
    }
    await comfyPage.nextFrame()

    await expect.poll(() => comfyPage.canvasOps.getScale()).toBeCloseTo(0.01, 2)

    await expect(zoomButton).toContainText('1%')
  })

  test('Manual percentage entry allows zoom in and zoom out', async ({
    comfyPage,
  }) => {
    const zoomButton = comfyPage.page.getByTestId(
      TestIds.canvas.zoomControlsButton,
    )
    await zoomButton.click()
    await comfyPage.nextFrame()

    const input = comfyPage.page
      .getByTestId(TestIds.canvas.zoomPercentageInput)
      .locator('input')
    await input.fill('100')
    await input.press('Enter')
    await comfyPage.nextFrame()

    await expect.poll(() => comfyPage.canvasOps.getScale()).toBeCloseTo(1.0, 1)

    const zoomIn = comfyPage.page.getByTestId(TestIds.canvas.zoomInAction)
    await zoomIn.click()
    await comfyPage.nextFrame()

    await expect.poll(() => comfyPage.canvasOps.getScale()).toBeGreaterThan(1.0)
    const scaleAfterZoomIn = await comfyPage.canvasOps.getScale()

    const zoomOut = comfyPage.page.getByTestId(TestIds.canvas.zoomOutAction)
    await zoomOut.click()
    await comfyPage.nextFrame()

    await expect
      .poll(() => comfyPage.canvasOps.getScale())
      .toBeLessThan(scaleAfterZoomIn)
  })

  test('Clicking zoom button toggles zoom controls visibility', async ({
    comfyPage,
  }) => {
    const zoomButton = comfyPage.page.getByTestId(
      TestIds.canvas.zoomControlsButton,
    )
    await zoomButton.click()
    await comfyPage.nextFrame()

    const zoomToFit = comfyPage.page.getByTestId(TestIds.canvas.zoomToFitAction)
    await expect(zoomToFit).toBeVisible()

    await zoomButton.click()
    await comfyPage.nextFrame()

    await expect(zoomToFit).toBeHidden()
  })
})
