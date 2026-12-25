import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import type { ComfyFiles, ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { Locator } from '@playwright/test'
import { expect } from '@playwright/test'

const MASK_CANVAS_INDEX = 2
const RGB_CANVAS_INDEX = 1

type BrushSliderLabel = 'thickness'

class MaskEditorHelper {
  public readonly dialog: Locator
  public readonly previewImage: Locator

  constructor(private comfyPage: ComfyPage) {
    this.dialog = comfyPage.page.locator(
      '[data-dialog-key="global-mask-editor"]',
    )
    this.previewImage = comfyPage.page.locator('.image-preview img').first()
  }

  private get page() {
    return this.comfyPage.page
  }

  async loadImageOnNode(nodeType = 'LoadImage') {
    const loadImageNode =
      await this.comfyPage.nodeOps.getNodeRefByType(nodeType)
    const { x, y } = await loadImageNode.getPosition()

    await this.comfyPage.dragDrop.dragAndDropFile('image64x64.webp', {
      dropPosition: { x, y },
    })

    const imagePreview = this.page.locator('.image-preview')
    await expect(imagePreview).toBeVisible()
    await expect(this.previewImage).toBeVisible()
    await expect(imagePreview).toContainText('x')

    return {
      imagePreview,
      nodeId: String(loadImageNode.id),
    }
  }

  async openDialog(nodeType?: string): Promise<Locator> {
    const { imagePreview } = await this.loadImageOnNode(nodeType)

    await imagePreview.getByRole('region').hover()
    await this.page.getByLabel('Edit or mask image').click()

    const dialog = this.dialog
    await expect(dialog).toBeVisible()
    await expect(
      dialog.getByRole('heading', { name: 'Mask Editor' }),
    ).toBeVisible()

    const canvasContainer = dialog.locator('#maskEditorCanvasContainer')
    await expect(canvasContainer).toBeVisible()
    await expect(canvasContainer.locator('canvas')).toHaveCount(4)
    await expect(dialog.getByTestId('pointer-zone')).toBeVisible()

    return dialog
  }

  async reopenDialog(): Promise<Locator> {
    const imagePreview = this.page.locator('.image-preview').first()
    await imagePreview.getByRole('region').hover()
    await this.page.getByLabel('Edit or mask image').click()

    const dialog = this.dialog
    await expect(dialog).toBeVisible()
    await expect(dialog.getByTestId('pointer-zone')).toBeVisible()

    return dialog
  }

  async drawStrokeOnPointerZone(dialog: Locator) {
    const pointerZone = dialog.getByTestId('pointer-zone')
    await expect(pointerZone).toBeVisible()

    const box = await pointerZone.boundingBox()
    if (!box) throw new Error('Pointer zone bounding box not found')

    const startX = box.x + box.width * 0.3
    const startY = box.y + box.height * 0.5
    const endX = box.x + box.width * 0.7
    const endY = box.y + box.height * 0.5

    await this.page.mouse.move(startX, startY)
    await this.page.mouse.down()
    await this.page.mouse.move(endX, endY, { steps: 10 })
    await this.page.mouse.up()

    return { startX, startY, endX, endY, box }
  }

  async drawStrokeAndExpectPixels(dialog: Locator) {
    await this.drawStrokeOnPointerZone(dialog)
    await expect.poll(() => this.pollMaskPixelCount()).toBeGreaterThan(0)
  }

  getCanvasPixelData(canvasIndex: number) {
    return this.page.evaluate((idx) => {
      const canvases = document.querySelectorAll(
        '#maskEditorCanvasContainer canvas',
      )
      const canvas = canvases[idx] as HTMLCanvasElement | undefined
      if (!canvas) return null
      const ctx = canvas.getContext('2d')
      if (!ctx) return null
      const data = ctx.getImageData(0, 0, canvas.width, canvas.height)
      let nonTransparentPixels = 0
      for (let i = 3; i < data.data.length; i += 4) {
        if (data.data[i] > 0) nonTransparentPixels++
      }
      return { nonTransparentPixels, totalPixels: data.data.length / 4 }
    }, canvasIndex)
  }

  pollMaskPixelCount(): Promise<number> {
    return this.getCanvasPixelData(MASK_CANVAS_INDEX).then(
      (d) => d?.nonTransparentPixels ?? 0,
    )
  }

  pollRgbPixelCount(): Promise<number> {
    return this.getCanvasPixelData(RGB_CANVAS_INDEX).then(
      (d) => d?.nonTransparentPixels ?? 0,
    )
  }

  getCanvasSnapshot(canvasIndex: number): Promise<string> {
    return this.page.evaluate((idx) => {
      const canvas = document.querySelectorAll(
        '#maskEditorCanvasContainer canvas',
      )[idx] as HTMLCanvasElement | undefined
      return canvas?.toDataURL() ?? ''
    }, canvasIndex)
  }

  /** Records the `original_ref` each uploaded layer names, keyed by layer; uploads still reach the backend. */
  async recordOriginalRefs(
    comfyFiles: ComfyFiles,
  ): Promise<ReadonlyMap<string, unknown>> {
    const originalRefs = new Map<string, unknown>()
    await this.page.route('**/upload/image', async (route) => {
      const request = route.request()
      const form = await new Response(
        new Uint8Array(request.postDataBuffer() ?? []),
        {
          headers: {
            'content-type': (await request.headerValue('content-type')) ?? '',
          },
        },
      ).formData()
      const image = form.get('image')
      const originalRef = form.get('original_ref')
      if (image instanceof File) {
        comfyFiles.deleteAfterTest({
          filename: image.name,
          subfolder: 'clipspace',
          type: 'input',
        })
        originalRefs.set(
          image.name.replace(/-\d+\.png$/, ''),
          typeof originalRef === 'string' ? JSON.parse(originalRef) : null,
        )
      }
      await route.fallback()
    })
    return originalRefs
  }

  brushInput(dialog: Locator, label: BrushSliderLabel): Locator {
    return dialog.getByTestId(`brush-${label}-input`)
  }
}

export const maskEditorTest = comfyPageFixture.extend<{
  maskEditor: MaskEditorHelper
}>({
  maskEditor: async ({ comfyPage }, use) => {
    await use(new MaskEditorHelper(comfyPage))
  },
})
