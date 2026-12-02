import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import { expectPngsToMatch } from '@e2e/fixtures/utils/pngComparison'

test.use({ deviceScaleFactor: 2 })

async function crashGpuProcess({ page }: ComfyPage): Promise<void> {
  const browserCdp = await page.context().browser()!.newBrowserCDPSession()
  await browserCdp.send('Browser.crashGpuProcess')
  await browserCdp.detach()
  function contextRestored(el: HTMLElement) {
    return new Promise<void>((resolve) =>
      el.addEventListener('contextrestored', () => resolve(), { once: true })
    )
  }
  await page.evaluate(([contextRestored]) => {
    const { canvas, bgcanvas } = window.app!.canvas
    return Promise.all([canvas, bgcanvas].map(contextRestored))
  }, [contextRestored])
}

test(
  'Canvas does not desync after GPU reset on high DPI screens',
  { tag: '@vue-nodes' },
  async ({ comfyPage }, testInfo) => {
    await comfyPage.workflow.loadWorkflow('default')
    await comfyPage.canvasOps.pan({ x: 50, y: 50 }, { x: 300, y: 300 })
    await comfyPage.canvasOps.pan({ x: -50, y: -50 }, { x: 350, y: 350 })
    const captureCanvas = () =>
      comfyPage.canvas.screenshot({
        mask: [comfyPage.page.getByTestId(TestIds.canvas.minimapContainer)]
      })
    const beforeScreenshot = await captureCanvas()

    await test.step('GPU process crashes and restores', () =>
      crashGpuProcess(comfyPage))

    await test.step('canvas repaints identically', async () => {
      await comfyPage.canvasOps.pan({ x: 50, y: 50 }, { x: 300, y: 300 })
      await comfyPage.canvasOps.pan({ x: -50, y: -50 }, { x: 350, y: 350 })
      await expectPngsToMatch(
        comfyPage.page,
        testInfo,
        'canvas-after-gpu-reset',
        await captureCanvas(),
        beforeScreenshot
      )
    })
  }
)
