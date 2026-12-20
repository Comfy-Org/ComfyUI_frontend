import { copyFile, readFile } from 'node:fs/promises'

import type { UploadImageResponse } from '@comfyorg/ingest-types'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { WidgetSelectDropdownFixture } from '@e2e/fixtures/components/WidgetSelectDropdown'
import { Tooltip } from '@e2e/fixtures/components/Tooltip'
import { TestIds } from '@e2e/fixtures/selectors'
import { framedImageAspect } from '@e2e/fixtures/utils/framedImageAspect'
import { assetPath } from '@e2e/fixtures/utils/paths'
import enMessages from '@/locales/en/main.json' with { type: 'json' }

const FRAMED_IMAGES = [
  { name: 'picker-panorama-1600x400.webp', width: 1600, height: 400 },
  { name: 'picker-ultrawide-4096x512.webp', width: 4096, height: 512 },
  { name: 'picker-tower-300x1200.webp', width: 300, height: 1200 },
  { name: 'picker-portrait-768x1024.webp', width: 768, height: 1024 },
  { name: 'picker-widescreen-1280x720.webp', width: 1280, height: 720 },
  { name: 'picker-whiteboard-1200x800.webp', width: 1200, height: 800 },
  { name: 'picker-transparent-512x512.png', width: 512, height: 512 },
  { name: 'picker-tiny-24x24.png', width: 24, height: 24 },
]

async function uploadInputImage(
  comfyPage: ComfyPage,
  comfyFiles: {
    deleteAfterTest(file: { filename: string; type?: string }): void
  },
  name: string,
  asset: string,
) {
  const response = await comfyPage.page.request.post(
    `${comfyPage.url}/api/upload/image`,
    {
      multipart: {
        image: {
          name,
          mimeType: name.endsWith('.png') ? 'image/png' : 'image/webp',
          buffer: await readFile(assetPath(asset)),
        },
        overwrite: 'true',
        type: 'input',
      },
    },
  )
  expect(response.ok()).toBe(true)
  comfyFiles.deleteAfterTest({ filename: name, type: 'input' })
}

async function framedAspects(dropdown: WidgetSelectDropdownFixture) {
  const search = dropdown.menu.getByRole('textbox')
  const aspects = []
  for (const { name } of FRAMED_IMAGES) {
    await search.fill(name)
    const thumbnail = dropdown.menu.getByRole('img', { name, exact: true })
    await expect(thumbnail).toBeInViewport({ ratio: 1 })
    await expect
      .poll(() =>
        thumbnail.evaluate(
          (img: HTMLImageElement) => img.complete && img.naturalWidth > 0,
        ),
      )
      .toBe(true)
    aspects.push({
      name,
      aspectLog2: Math.log2(await framedImageAspect(thumbnail)),
    })
  }
  return aspects
}

test.describe('Vue Upload Widgets', { tag: '@vue-nodes' }, () => {
  test.describe('media selection', { tag: '@widget' }, () => {
    test.use({
      initialSettings: {
        'Comfy.Canvas.NavigationMode': 'custom',
        'Comfy.Canvas.LeftMouseClickBehavior': 'panning',
        'Comfy.Canvas.MouseWheelScroll': 'zoom',
      },
    })

    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('widgets/load_image_widget')
    })

    test('keeps the image picker anchored while the canvas pans and zooms', async ({
      comfyPage,
    }) => {
      const node = comfyPage.vueNodes.getNodeByTitle('Load Image')
      const trigger = node.getByRole('button', {
        name: 'image',
        exact: true,
      })
      await expect(trigger).toContainText('example.png')
      await WidgetSelectDropdownFixture.fromTrigger(trigger).open()

      const menu = comfyPage.page.getByTestId(TestIds.widgets.formDropdownMenu)
      await expect(menu).toBeVisible()
      await comfyPage.canvasOps.pan({ x: 137, y: 83 }, { x: 700, y: 300 })
      await comfyPage.canvas.hover({ position: { x: 600, y: 300 } })
      await comfyPage.page.mouse.wheel(0, 200)
      await comfyPage.nextFrame()
      await expect(menu).toBeVisible()
      await expect(async () => {
        const triggerBox = await trigger.boundingBox()
        const menuBox = await menu.boundingBox()
        expect(triggerBox).not.toBeNull()
        expect(menuBox).not.toBeNull()
        const triggerRight = triggerBox!.x + triggerBox!.width
        const menuRight = menuBox!.x + menuBox!.width
        expect(Math.abs(menuRight - triggerRight)).toBeLessThanOrEqual(1)
        const gap = menuBox!.y - (triggerBox!.y + triggerBox!.height)
        expect(gap).toBeGreaterThanOrEqual(0)
        expect(gap).toBeLessThanOrEqual(16)
      }).toPass({ timeout: 5000 })

      await comfyPage.canvas.click({ position: { x: 700, y: 300 } })
      await expect(menu).toBeHidden()
    })

    test('zooms thumbnails continuously and remembers the size across view changes', async ({
      comfyPage,
    }) => {
      const { thumbnailSize } = enMessages.widgets.uploadSelect
      const { gridView, listView } = enMessages.assetBrowser
      const { page } = comfyPage
      const trigger = comfyPage.vueNodes
        .getNodeByTitle('Load Image')
        .getByRole('button', { name: 'image', exact: true })
      await WidgetSelectDropdownFixture.fromTrigger(trigger).open()

      const menu = page.getByTestId(TestIds.widgets.formDropdownMenu)
      const image = menu.getByRole('img', { name: 'example.png', exact: true })
      const sizeButton = menu.getByRole('button', { name: thumbnailSize })
      const slider = page.getByRole('slider', { name: thumbnailSize })
      const width = async () => (await image.boundingBox())?.width ?? 0

      await menu.getByRole('textbox').fill('example.png')
      await expect(image).toBeVisible()
      const defaultWidth = await width()

      await test.step('Ctrl + wheel over the grid zooms in', async () => {
        await image.hover()
        await page.keyboard.down('Control')
        await page.mouse.wheel(0, -400)
        await page.keyboard.up('Control')
        await expect.poll(width).toBeGreaterThan(defaultWidth * 1.2)
      })

      await test.step('the slider sets the smallest size', async () => {
        await sizeButton.click()
        await slider.focus()
        await page.keyboard.press('Home')
        await expect(slider).toHaveAttribute('aria-valuenow', '64')
        await page.keyboard.press('Escape')
        await expect.poll(width).toBeLessThan(defaultWidth)
      })

      const smallestWidth = await width()

      await test.step('the size survives switching views', async () => {
        await menu.getByRole('button', { name: listView }).click()
        await expect(sizeButton).toBeHidden()
        await menu.getByRole('button', { name: gridView }).click()
        await expect.poll(width).toBeCloseTo(smallestWidth, 0)
      })

      await test.step('reset restores the default size', async () => {
        await sizeButton.click()
        await page
          .getByRole('button', { name: enMessages.g.reset, exact: true })
          .click()
        await expect.poll(width).toBeCloseTo(defaultWidth, 0)
      })
    })

    test('shows every image whole, whatever its size or aspect ratio', async ({
      comfyPage,
      comfyFiles,
    }) => {
      const { page } = comfyPage
      await Promise.all(
        FRAMED_IMAGES.map(({ name }) =>
          uploadInputImage(comfyPage, comfyFiles, name, `images/${name}`),
        ),
      )
      await comfyPage.command.executeCommand('Comfy.RefreshNodeDefinitions')

      const dropdown = WidgetSelectDropdownFixture.fromTrigger(
        comfyPage.vueNodes
          .getNodeByTitle('Load Image')
          .getByRole('button', { name: 'image', exact: true }),
      )
      await dropdown.open()
      const { thumbnailSize } = enMessages.widgets.uploadSelect
      await dropdown.menu.getByRole('button', { name: thumbnailSize }).click()
      await page.getByRole('slider', { name: thumbnailSize }).press('End')
      await page.keyboard.press('Escape')

      expect(await framedAspects(dropdown)).toEqual(
        FRAMED_IMAGES.map(({ name, width, height }) => ({
          name,
          aspectLog2: expect.closeTo(Math.log2(width / height), 1),
        })),
      )
    })

    test('lines tiles up whatever their name length and draws the hovered image on top', async ({
      comfyPage,
      comfyFiles,
    }) => {
      const { page } = comfyPage
      const longName =
        'an-absurdly-long-generated-image-name-that-wraps-well-past-two-lines-in-any-tile-size.webp'
      const shortName = 'a.png'
      await uploadInputImage(
        comfyPage,
        comfyFiles,
        longName,
        'images/picker-ultrawide-4096x512.webp',
      )
      await uploadInputImage(
        comfyPage,
        comfyFiles,
        shortName,
        'images/picker-tiny-24x24.png',
      )
      await comfyPage.command.executeCommand('Comfy.RefreshNodeDefinitions')
      const dropdown = WidgetSelectDropdownFixture.fromTrigger(
        comfyPage.vueNodes
          .getNodeByTitle('Load Image')
          .getByRole('button', { name: 'image', exact: true }),
      )
      await dropdown.open()
      const tileOf = (name: string) =>
        dropdown.menu.locator('[data-virtual-grid-item]').filter({
          has: page.getByRole('img', { name, exact: true }),
        })
      const imageOf = (name: string) =>
        dropdown.menu.getByRole('img', { name, exact: true })
      const textBottomBelowTileTop = async (name: string) => {
        const tile = await tileOf(name).boundingBox()
        const dimensions = await tileOf(name)
          .getByText(/^\d+ x \d+$/)
          .boundingBox()
        return (dimensions?.y ?? 0) + (dimensions?.height ?? 0) - (tile?.y ?? 0)
      }

      await test.step('short and long names and sizes take the same height in the smallest tiles', async () => {
        await expect(tileOf(shortName).getByText('24 x 24')).toBeVisible()
        await expect(tileOf(longName).getByText('4096 x 512')).toBeVisible()
        await imageOf(shortName).hover()
        await page.keyboard.down('Control')
        await page.mouse.wheel(0, 100)
        await page.mouse.wheel(0, 100)
        await page.keyboard.up('Control')
        await expect
          .poll(async () => (await tileOf(shortName).boundingBox())?.width)
          .toBeLessThan(70)
        await expect
          .poll(
            async () =>
              (await textBottomBelowTileTop(shortName)) -
              (await textBottomBelowTileTop(longName)),
          )
          .toBeCloseTo(0, 0)
        const tiles = dropdown.menu.locator('[data-virtual-grid-item]')
        await expect
          .poll(async () => {
            const first = (await tiles.nth(0).boundingBox())!
            const second = (await tiles.nth(1).boundingBox())!
            return second.x - (first.x + first.width)
          }, 'Neighboring tiles leave a gap between their text')
          .toBeGreaterThan(4)
      })

      await test.step('a large hovered image draws over its neighbor', async () => {
        await dropdown.dragResizeCorner(dropdown.rightResizeCorner, {
          x: 400,
          y: 0,
        })
        await imageOf(shortName).hover()
        await page.keyboard.down('Control')
        await page.mouse.wheel(0, -100)
        await page.mouse.wheel(0, -100)
        await page.mouse.wheel(0, -100)
        await page.mouse.wheel(0, -100)
        await page.mouse.wheel(0, -100)
        await page.mouse.wheel(0, -100)
        await page.keyboard.up('Control')
        await imageOf(shortName).hover()
        await expect
          .poll(async () => {
            const hovered = (await imageOf(shortName).boundingBox())!
            const neighbor = (await imageOf(longName).boundingBox())!
            return hovered.x + hovered.width - neighbor.x
          }, 'The hovered image grows into its neighbor')
          .toBeGreaterThan(2)
        const hovered = (await imageOf(shortName).boundingBox())!
        const neighbor = (await imageOf(longName).boundingBox())!
        const point = {
          x: (hovered.x + hovered.width + neighbor.x) / 2,
          y: hovered.y + hovered.height / 2,
        }
        expect(
          await page.evaluate(
            ({ x, y }) =>
              document.elementFromPoint(x, y)?.getAttribute('alt') ?? null,
            point,
          ),
        ).toBe(shortName)
      })
    })

    test('clamps a long name to two lines and shows it whole on hover or long press', async ({
      comfyPage,
      comfyFiles,
    }) => {
      const { page } = comfyPage
      const longName =
        'a-generated-image-name-long-enough-to-need-more-than-two-lines-in-a-tile.webp'
      await uploadInputImage(
        comfyPage,
        comfyFiles,
        longName,
        'images/picker-portrait-768x1024.webp',
      )
      await comfyPage.command.executeCommand('Comfy.RefreshNodeDefinitions')
      const trigger = comfyPage.vueNodes
        .getNodeByTitle('Load Image')
        .getByRole('button', { name: 'image', exact: true })
      const dropdown = WidgetSelectDropdownFixture.fromTrigger(trigger)
      await dropdown.open()
      await dropdown.menu.getByRole('textbox').fill(longName)
      const label = dropdown.menu.getByText(longName, { exact: true })
      const tooltip = new Tooltip(page).named(longName)

      await test.step('the name takes at most two lines', async () => {
        const lineHeight = await label.evaluate((el) =>
          parseFloat(getComputedStyle(el).lineHeight),
        )
        await expect
          .poll(async () => (await label.boundingBox())?.height ?? 0)
          .toBeLessThanOrEqual(lineHeight * 2 + 1)
      })

      await test.step('hovering the name shows it whole', async () => {
        await label.hover()
        await expect(tooltip).toBeVisible()
        await page.mouse.move(-1, -1)
        await expect(tooltip).toBeHidden()
      })

      await test.step('a name that fits has no tooltip', async () => {
        await page.clock.install()
        await dropdown.menu.getByRole('textbox').fill('')
        await dropdown.menu.getByText('example.png', { exact: true }).hover()
        await page.clock.runFor(2000)
        await expect(new Tooltip(page).open).toHaveCount(0)
        await label.hover()
        await page.clock.runFor(2000)
        await expect(tooltip).toBeVisible()
        await page.mouse.move(-1, -1)
        await dropdown.menu.getByRole('textbox').fill(longName)
      })

      await test.step('a long press shows it whole without selecting the image', async () => {
        const box = (await label.boundingBox())!
        const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
        const client = await page.context().newCDPSession(page)
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [point],
        })
        await expect(tooltip).toBeVisible()
        await client.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        })
        await expect(tooltip).toBeHidden()
        await expect(trigger).toContainText('example.png')
        await expect(dropdown.menu).toBeVisible()
      })
    })

    test.describe('in a viewport shorter than the image picker', () => {
      test.use({ viewport: { width: 1280, height: 520 } })

      test('fits the image picker without scrolling the panel itself', async ({
        comfyPage,
      }) => {
        const dropdown = WidgetSelectDropdownFixture.fromTrigger(
          comfyPage.vueNodes
            .getNodeByTitle('Load Image')
            .getByRole('button', { name: 'image', exact: true }),
        )
        await dropdown.open()

        await expect(dropdown.menu).toBeInViewport({ ratio: 1 })
        await expect.poll(() => dropdown.popoverScrolls()).toBe(false)
      })
    })

    test.describe('with room to grow the image picker', () => {
      test.use({ viewport: { width: 1280, height: 1000 } })

      test('resizes the image picker from its free corner', async ({
        comfyPage,
      }) => {
        const dropdown = WidgetSelectDropdownFixture.fromTrigger(
          comfyPage.vueNodes
            .getNodeByTitle('Load Image')
            .getByRole('button', { name: 'image', exact: true }),
        )
        await dropdown.open()
        await expect(dropdown.menu).toBeVisible()
        await expect(
          dropdown.popover,
          'Picker opens below the trigger, so dragging down grows it',
        ).toHaveAttribute('data-side', 'bottom')
        const box = async () => (await dropdown.popover.boundingBox())!
        const before = await box()

        await test.step('dragging the left corner past the viewport edge grows only down', async () => {
          await dropdown.dragResizeCorner(dropdown.leftResizeCorner, {
            x: -120,
            y: 80,
          })
          await expect
            .poll(async () => (await box()).height)
            .toBeCloseTo(before.height + 80, 0)
          expect((await box()).width).toBeCloseTo(before.width, 0)
          await expect(dropdown.popover).toBeInViewport({ ratio: 1 })
          await expect(dropdown.menu).toBeVisible()
        })

        await test.step('dragging the right corner grows the panel right', async () => {
          const dragged = await box()
          await dropdown.dragResizeCorner(dropdown.rightResizeCorner, {
            x: 60,
            y: 0,
          })
          await expect
            .poll(async () => (await box()).width)
            .toBeCloseTo(dragged.width + 60, 0)
          expect((await box()).x).toBeCloseTo(dragged.x, 0)
        })

        await test.step('arrow keys resize from a corner', async () => {
          const resized = await box()
          await dropdown.leftResizeCorner.focus()
          await comfyPage.page.keyboard.press('ArrowRight')
          await expect
            .poll(async () => (await box()).width)
            .toBeCloseTo(resized.width - 16, 0)
        })

        await test.step('dragging past the viewport stops at its edge', async () => {
          await dropdown.dragResizeCorner(dropdown.rightResizeCorner, {
            x: 2000,
            y: 2000,
          })
          await expect(dropdown.popover).toBeInViewport({ ratio: 1 })
          await expect(dropdown.popover).toHaveAttribute('data-side', 'bottom')
        })

        await test.step('the other corner then shrinks the panel in place', async () => {
          const stretched = await box()
          await dropdown.dragResizeCorner(dropdown.leftResizeCorner, {
            x: 100,
            y: 0,
          })
          await expect
            .poll(async () => (await box()).width)
            .toBeCloseTo(stretched.width - 100, 0)
          const shrunk = await box()
          expect(shrunk.x + shrunk.width).toBeCloseTo(
            stretched.x + stretched.width,
            0,
          )
        })

        await test.step('double-clicking a corner restores the default size', async () => {
          await dropdown.rightResizeCorner.dblclick()
          await expect
            .poll(async () => (await box()).width)
            .toBeCloseTo(before.width, 0)
          await expect
            .poll(async () => (await box()).height)
            .toBeCloseTo(before.height, 0)
        })
      })

      test('keeps the image picker above its trigger while it shrinks, then flips it when panned', async ({
        comfyPage,
      }) => {
        await comfyPage.canvasOps.pan({ x: 300, y: 450 }, { x: 700, y: 300 })
        const dropdown = WidgetSelectDropdownFixture.fromTrigger(
          comfyPage.vueNodes
            .getNodeByTitle('Load Image')
            .getByRole('button', { name: 'image', exact: true }),
        )
        await dropdown.open()
        await expect(
          dropdown.popover,
          'Picker near the bottom of the viewport opens above the trigger',
        ).toHaveAttribute('data-side', 'top')
        const opened = (await dropdown.popover.boundingBox())!
        const shrunkHeight = 340

        await dropdown.dragResizeCorner(dropdown.leftResizeCorner, {
          x: 0,
          y: opened.height - shrunkHeight,
        })

        await expect
          .poll(async () => (await dropdown.popover.boundingBox())!.height)
          .toBeCloseTo(shrunkHeight, 0)
        await expect(dropdown.popover).toHaveAttribute('data-side', 'top')
        const shrunk = (await dropdown.popover.boundingBox())!
        expect(shrunk.y + shrunk.height).toBeCloseTo(
          opened.y + opened.height,
          0,
        )

        await test.step('panning the trigger up flips the picker below it', async () => {
          await comfyPage.canvasOps.pan({ x: 0, y: -400 }, { x: 900, y: 700 })
          await expect(dropdown.popover).toHaveAttribute('data-side', 'bottom')
          await expect(dropdown.popover).toBeInViewport({ ratio: 1 })
        })
      })
    })

    test('scrolls the selected image into view each time the picker opens', async ({
      comfyPage,
      comfyFiles,
    }) => {
      const selectedName = 'scroll-reveal-selected.png'
      await uploadInputImage(
        comfyPage,
        comfyFiles,
        selectedName,
        'images/picker-tiny-24x24.png',
      )
      const newerNames = Array.from(
        { length: 40 },
        (_, i) => `scroll-reveal-newer-${i}.png`,
      )
      await Promise.all(
        newerNames.map((name) =>
          uploadInputImage(
            comfyPage,
            comfyFiles,
            name,
            'images/picker-tiny-24x24.png',
          ),
        ),
      )
      await comfyPage.command.executeCommand('Comfy.RefreshNodeDefinitions')
      await comfyPage.workflow.loadWorkflow('widgets/load_image_widget', {
        nodes: { 10: { widgets_values: [selectedName, 'image'] } },
      })

      const dropdown = WidgetSelectDropdownFixture.fromTrigger(
        comfyPage.vueNodes
          .getNodeByTitle('Load Image')
          .getByRole('button', { name: 'image', exact: true }),
      )
      await expect(dropdown.trigger).toContainText(selectedName)
      const selectedImage = dropdown.menu.getByRole('img', {
        name: selectedName,
        exact: true,
      })

      await test.step('Open the image picker before its thumbnails load', async () => {
        let releaseThumbnails!: () => void
        const thumbnailsHeld = new Promise<void>((resolve) => {
          releaseThumbnails = resolve
        })
        await comfyPage.page.route('**/api/view?*', async (route) => {
          await thumbnailsHeld
          await route.fallback()
        })
        await dropdown.open()
        await expect(selectedImage).toBeInViewport({ ratio: 1 })
        releaseThumbnails()
        await expect(
          dropdown.menu.getByText('24 x 24').first(),
          'Loaded thumbnails add a dimensions line to every tile',
        ).toBeVisible()
        await expect(selectedImage).toBeInViewport({ ratio: 1 })
      })

      await test.step('Scroll to the top', async () => {
        await selectedImage.hover()
        await comfyPage.page.mouse.wheel(0, -100_000)
        await expect(selectedImage).toBeHidden()
      })

      await test.step('Close the picker', async () => {
        await comfyPage.page.keyboard.press('Escape')
        await expect(dropdown.menu).toBeHidden()
      })

      await test.step('Open it again', async () => {
        await dropdown.open()
        await expect(selectedImage).toBeInViewport({ ratio: 1 })
      })

      await test.step('Scroll a little, then search', async () => {
        await selectedImage.hover()
        await comfyPage.page.mouse.wheel(0, -200)
        await dropdown.menu.getByRole('textbox').fill('scroll-reveal')
        await expect(
          dropdown.menu.getByRole('img', { name: /^scroll-reveal-/ }).first(),
        ).toBeInViewport({ ratio: 1 })
      })
    })

    test('keeps a selected image loaded when it is selected again', async ({
      comfyPage,
    }) => {
      const loadImageNodes =
        await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
      expect(loadImageNodes, 'Workflow has one Load Image node').toHaveLength(1)
      const [loadImageNode] = loadImageNodes

      const imageWidget = await loadImageNode.getWidgetByName('image')
      await expect.poll(() => imageWidget.getValue()).toBe('example.png')

      const node = comfyPage.vueNodes.getNodeByTitle('Load Image')
      const imageLoadError = node.getByTestId(TestIds.errors.imageLoadError)
      const selectedImageButton = node.getByRole('button', {
        name: 'image',
        exact: true,
      })
      await expect(selectedImageButton).toBeVisible()
      await expect(selectedImageButton).toContainText('example.png')
      await expect(imageLoadError).toBeHidden()

      await WidgetSelectDropdownFixture.fromTrigger(
        selectedImageButton,
      ).selectOption('example.png')

      await expect(selectedImageButton).toBeFocused()
      await expect(selectedImageButton).toBeVisible()
      await expect(selectedImageButton).toContainText('example.png')
      await expect.poll(() => imageWidget.getValue()).toBe('example.png')
      await expect(imageLoadError).toBeHidden()
    })
  })

  test('should hide canvas-only upload buttons', async ({ comfyPage }) => {
    await comfyPage.workflow.loadWorkflow('widgets/all_load_widgets')

    await expect(
      comfyPage.page.getByText('choose file to upload', { exact: true }),
    ).toBeHidden()

    await expect
      .poll(() =>
        comfyPage.page.getByTestId(TestIds.errors.imageLoadError).count(),
      )
      .toBeGreaterThan(0)
    await expect
      .poll(() =>
        comfyPage.page.getByTestId(TestIds.errors.videoLoadError).count(),
      )
      .toBeGreaterThan(0)
  })

  test('uploads an EXR image', async ({ comfyPage, comfyFiles }) => {
    await comfyPage.workflow.loadWorkflow('widgets/load_image_widget')

    const [loadImageNode] =
      await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
    const imageWidget = await loadImageNode.getWidgetByName('image')
    const node = comfyPage.vueNodes.getNodeByTitle('Load Image')
    const filename = 'test_upload_image.exr'
    const uploadResponse = comfyPage.page.waitForResponse(
      (response) =>
        response.url().includes('/upload/image') && response.status() === 200,
    )

    await node.locator('input[type="file"]').setInputFiles(assetPath(filename))
    comfyFiles.deleteAfterTest({ filename, type: 'input' })
    await uploadResponse

    await expect.poll(() => imageWidget.getValue()).toBe(filename)
    const imageTrigger = node.getByRole('button', {
      name: 'image',
      exact: true,
    })
    await expect(imageTrigger).toBeVisible()
    await expect(imageTrigger).toContainText(filename)
    await expect(node.getByTestId(TestIds.errors.imageLoadError)).toBeHidden()
  })

  test('rejects an extensionless video and still uploads a valid one', async ({
    comfyPage,
  }) => {
    await comfyPage.menu.topbar.newWorkflowButton.click()
    await comfyPage.nextFrame()
    await comfyPage.searchBoxV2.addNode('Load Video')

    const [loadVideoNode] =
      await comfyPage.nodeOps.getNodeRefsByType('LoadVideo')
    expect(loadVideoNode, 'Load Video node was added').toBeDefined()
    const videoWidget = await loadVideoNode.getWidgetByName('file')
    const rejectionToasts = comfyPage.toast.toastWarnings.filter({
      hasText: enMessages.g.videoFilenameExtensionRequired,
    })
    let uploadRequests = 0
    await comfyPage.page.route('**/upload/image', async (route) => {
      uploadRequests += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ name: 'clip.mp4' }),
      })
    })

    await test.step('show feedback for a rejected canvas paste', async () => {
      await comfyPage.canvas.focus()
      await loadVideoNode.click('title')
      await comfyPage.page.evaluate(() => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(
          new File(['video'], 'extensionless', { type: 'video/mp4' }),
        )
        document.activeElement?.dispatchEvent(
          new ClipboardEvent('paste', {
            clipboardData: dataTransfer,
            bubbles: true,
            cancelable: true,
          }),
        )
      })

      await expect(rejectionToasts).toHaveCount(1)
      await expect(rejectionToasts.first()).toBeVisible()
      expect(uploadRequests).toBe(0)
    })

    const fileInput = comfyPage.vueNodes
      .getNodeByTitle('Load Video')
      .locator('input[type="file"]')

    await test.step('reject the extensionless video with actionable feedback', async () => {
      await fileInput.setInputFiles({
        name: 'extensionless',
        mimeType: 'video/mp4',
        buffer: Buffer.from('video'),
      })

      await expect(rejectionToasts).toHaveCount(2)
      await expect(rejectionToasts.last()).toBeVisible()
      expect(uploadRequests).toBe(0)
    })

    await test.step('upload a valid video through the same control', async () => {
      await fileInput.setInputFiles({
        name: 'clip.mp4',
        mimeType: 'video/mp4',
        buffer: Buffer.from('video'),
      })

      await expect.poll(() => videoWidget.getValue()).toBe('clip.mp4')
      expect(uploadRequests).toBe(1)
    })
  })

  test('rejects an extensionless video that the browser gives no MIME type', async ({
    comfyPage,
  }, testInfo) => {
    const extensionlessVideoPath = testInfo.outputPath('extensionless')
    await copyFile(assetPath('plain_video.mp4'), extensionlessVideoPath)

    await comfyPage.menu.topbar.newWorkflowButton.click()
    await comfyPage.nextFrame()
    await comfyPage.searchBoxV2.addNode('Load Video')

    const rejectionToasts = comfyPage.toast.toastWarnings.filter({
      hasText: enMessages.g.videoFilenameExtensionRequired,
    })
    const workflowLoadErrors = comfyPage.toast.withText(
      enMessages.toastMessages.fileLoadError.replace(
        '{fileName}',
        'extensionless',
      ),
    )
    let uploadRequests = 0
    await comfyPage.page.route('**/upload/image', async (route) => {
      uploadRequests += 1
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ name: 'extensionless' }),
      })
    })

    const node = comfyPage.vueNodes.getNodeByTitle('Load Video')

    await test.step('reject the picked file without uploading', async () => {
      await node
        .locator('input[type="file"]')
        .setInputFiles(extensionlessVideoPath)

      await expect(rejectionToasts).toHaveCount(1)
      expect(uploadRequests).toBe(0)
    })

    await test.step('reject the file dropped onto the node', async () => {
      const box = await node.boundingBox()
      expect(box, 'Load Video node is rendered').not.toBeNull()
      await comfyPage.dragDrop.dragAndDropExternalResource({
        filePath: extensionlessVideoPath,
        fileType: '',
        dropPosition: {
          x: box!.x + box!.width / 2,
          y: box!.y + box!.height / 2,
        },
      })

      await expect(rejectionToasts).toHaveCount(2)
      await expect(workflowLoadErrors).toHaveCount(0)
      expect(uploadRequests).toBe(0)
    })
  })

  test('shows a spinner during upload', async ({ comfyPage }) => {
    let releaseUpload: () => void = () => {}
    const uploadResponse: UploadImageResponse = { name: 'spinner-test.png' }

    await comfyPage.page.route('**/upload/image', async (route) => {
      await new Promise<void>((resolve) => {
        releaseUpload = resolve
      })
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(uploadResponse),
      })
    })
    for (const nodeName of ['Load Image', 'Load Video', 'Load Audio']) {
      await test.step(`for ${nodeName}`, async () => {
        await comfyPage.menu.topbar.newWorkflowButton.click()
        await comfyPage.nextFrame()
        await comfyPage.searchBoxV2.addNode(nodeName)

        const node = comfyPage.vueNodes.getNodeByTitle(nodeName)
        const fileInput = node.locator('input[type="file"]')
        const spinner = node.getByRole('status')

        await expect(spinner).toBeHidden()
        await fileInput.setInputFiles({
          name: 'spinner-test.png',
          mimeType: 'image/png',
          buffer: Buffer.from('test'),
        })

        await expect(spinner).toBeVisible()
        releaseUpload()
        await expect(spinner).toBeHidden()
      })
    }
  })
})
