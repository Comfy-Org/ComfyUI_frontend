import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { screenshotRegion } from '@e2e/fixtures/utils/screenshotRegion'

test.use({ initialSettings: { 'Comfy.UseNewMenu': 'Disabled' } })

test.describe('LOD Threshold', { tag: ['@screenshot', '@canvas'] }, () => {
  test('Should switch to low quality mode at correct zoom threshold', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('default')

    await expect
      .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.low_quality))
      .toBe(false)
    await expect
      .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.ds.scale))
      .toBeCloseTo(1, 1)

    const initialState = await comfyPage.page.evaluate(() => {
      const canvas = window.app!.canvas
      return {
        lowQuality: canvas.low_quality,
        scale: canvas.ds.scale,
        minFontSize: canvas.min_font_size_for_lod,
      }
    })

    const NODE_TEXT_FONT_SIZE_PX = 14
    const expectedThreshold = initialState.minFontSize / NODE_TEXT_FONT_SIZE_PX

    await comfyPage.canvasOps.zoom(120, 5)
    await comfyPage.nextFrame()

    await expect
      .poll(() =>
        comfyPage.page.evaluate(() => {
          const canvas = window.app!.canvas
          return { lowQuality: canvas.low_quality, scale: canvas.ds.scale }
        }),
      )
      .toMatchObject({ lowQuality: false })

    await comfyPage.canvasOps.zoom(120, 5)
    await comfyPage.nextFrame()

    await expect
      .poll(() =>
        comfyPage.page.evaluate(() => {
          const canvas = window.app!.canvas
          return { lowQuality: canvas.low_quality, scale: canvas.ds.scale }
        }),
      )
      .toMatchObject({ lowQuality: true })

    await expect
      .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.ds.scale))
      .toBeLessThan(expectedThreshold)

    await comfyPage.canvasOps.zoom(-120, 15)
    await comfyPage.nextFrame()

    await expect
      .poll(() =>
        comfyPage.page.evaluate(() => {
          const canvas = window.app!.canvas
          return { lowQuality: canvas.low_quality, scale: canvas.ds.scale }
        }),
      )
      .toMatchObject({ lowQuality: false })

    await expect
      .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.ds.scale))
      .toBeGreaterThan(expectedThreshold)
  })

  test('Should update threshold when font size setting changes', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('default')

    await comfyPage.settings.setSetting(
      'LiteGraph.Canvas.MinFontSizeForLOD',
      14,
    )

    await expect
      .poll(() =>
        comfyPage.page.evaluate(() => window.app!.canvas.min_font_size_for_lod),
      )
      .toBe(14)

    await expect
      .poll(
        () => comfyPage.page.evaluate(() => window.app!.canvas.low_quality),
        {
          message:
            'LOD turns on only below the threshold scale, and the default scale is exactly 1.0',
        },
      )
      .toBe(false)

    await comfyPage.canvasOps.zoom(120, 1)
    await comfyPage.nextFrame()

    await expect
      .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.low_quality))
      .toBe(true)

    await expect
      .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.ds.scale))
      .toBeLessThan(1.0)
  })

  test('Should disable LOD when font size is set to 0', async ({
    comfyPage,
  }) => {
    await comfyPage.workflow.loadWorkflow('default')

    await comfyPage.settings.setSetting('LiteGraph.Canvas.MinFontSizeForLOD', 0)

    await comfyPage.canvasOps.zoom(120, 20)
    await comfyPage.nextFrame()

    await expect
      .poll(() =>
        comfyPage.page.evaluate(() => window.app!.canvas.min_font_size_for_lod),
      )
      .toBe(0)

    await expect
      .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.low_quality))
      .toBe(false)

    await expect
      .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.ds.scale))
      .toBeLessThan(0.2)
  })

  test(
    'Should show visual difference between LOD on and off',
    { tag: '@screenshot' },
    async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('default')

      const targetZoom = 0.4

      await comfyPage.page.evaluate((zoom) => {
        window.app!.canvas.ds.scale = zoom
        window.app!.canvas.setDirty(true, true)
      }, targetZoom)
      await comfyPage.nextFrame()

      await expect
        .poll(() =>
          comfyPage.page.evaluate(() => window.app!.canvas.low_quality),
        )
        .toBe(true)

      const region = await screenshotRegion(
        comfyPage.page,
        await comfyPage.nodeOps.getAllNodeRefs(),
      )
      await region.expectScreenshot('lod-comparison-low-quality.png')

      await comfyPage.settings.setSetting(
        'LiteGraph.Canvas.MinFontSizeForLOD',
        0,
      )

      await expect
        .poll(() =>
          comfyPage.page.evaluate(() => window.app!.canvas.low_quality),
        )
        .toBe(false)

      await region.expectScreenshot('lod-comparison-high-quality.png')

      await expect
        .poll(() => comfyPage.page.evaluate(() => window.app!.canvas.ds.scale))
        .toBeCloseTo(targetZoom, 2)
    },
  )
})
