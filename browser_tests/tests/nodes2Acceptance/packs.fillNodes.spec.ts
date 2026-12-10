import type { NodeId } from '@comfyorg/graph-model/nodeId'

import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import type { Rgb } from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  BLUE,
  GREEN,
  PACK_RENDERERS,
  PACK_TAGS,
  RED,
  addPackNode,
  countColour,
  countLiveListeners,
  expectPackLoaded,
  keepMixlabOffNodeDrawHooks,
  nodeScreenRect,
  showEmptyGraphAtZoomOne,
  tetrisPiecePixels,
  uploadSolidImage,
  widgetState
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  clickButtonWidget,
  nodeLocalRect
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a1'
import {
  BLACK,
  FOLDER_PANEL_GREY,
  expectImageAdjusterInputsHidden,
  folderRowPoint,
  folderTreeRect,
  gradientBarPoint,
  gradientBarRect,
  IMAGE_ADJUSTER_PREVIEW_EVENT,
  IMAGE_ADJUSTER_STAND_IN,
  gradientStops,
  imageAdjusterInputs,
  moveHueSlider,
  runImageAdjusters
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.fillNodes'
import { COMPAT_PACK_INSTALLED } from '@e2e/fixtures/helpers/nodes2AcceptanceCompat'

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `ComfyUI_Fill-Nodes on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await keepMixlabOffNodeDrawHooks(comfyPage)
        await expectPackLoaded(comfyPage, 'ComfyUI_Fill-Nodes')
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Gradient Image Generator draws its gradient preview', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, 'FL_GradGenerator', [200, 160])
        const bar = await gradientBarRect(comfyPage, id)

        await expect
          .poll(() => countColour(comfyPage, bar, RED, 60), {
            message: 'red end of the gradient'
          })
          .toBeGreaterThan(350)
        expect(await countColour(comfyPage, bar, GREEN, 60)).toBeGreaterThan(
          700
        )
        expect(await countColour(comfyPage, bar, BLUE, 60)).toBeGreaterThan(350)
      })

      test('Gradient Image Generator adds a stop on click and drops a picked stop on release', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, 'FL_GradGenerator', [200, 160])
        expect(await gradientStops(comfyPage, id)).toEqual([0, 0.5, 1])
        const quarter = await gradientBarPoint(comfyPage, id, 0.25)

        await comfyPage.page.mouse.click(quarter.x, quarter.y)
        await expect
          .poll(() => gradientStops(comfyPage, id), {
            message: 'click on the bar adds a stop'
          })
          .toEqual([0, 0.25, 0.5, 1])

        await comfyPage.page.mouse.click(quarter.x, quarter.y)
        const elsewhere = await gradientBarPoint(comfyPage, id, 0.8)
        await comfyPage.page.mouse.move(elsewhere.x, elsewhere.y, { steps: 6 })
        await comfyPage.nextFrame()

        expect(
          await gradientStops(comfyPage, id),
          'released stop stays where it was dropped'
        ).toEqual([0, 0.25, 0.5, 1])
      })

      test('Bullet Hell draws its game field with the ship and enemies', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          'FL_BulletHellGame',
          [150, 200],
          [600, 400]
        )
        await comfyPage.canvasOps.moveMouseToEmptyArea()
        const field = await nodeLocalRect(comfyPage, id, [23, 53, 554, 324])

        await expect
          .poll(() => countColour(comfyPage, field, BLACK, 8), {
            message: 'black game field'
          })
          .toBeGreaterThan(60_000)
        await expect
          .poll(() => countColour(comfyPage, field, RED, 40), {
            message: 'red enemies'
          })
          .toBeGreaterThan(70)
        await expect
          .poll(() => countColour(comfyPage, field, [0, 255, 0], 40), {
            message: 'lime ship'
          })
          .toBeGreaterThan(9)
      })

      test('Tetris draws its playfield with a falling piece', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          'FL_TetrisGame',
          [300, 170],
          [290, 450]
        )
        const board = await nodeLocalRect(comfyPage, id, [10, 40, 204, 404])
        const interior = await nodeLocalRect(comfyPage, id, [14, 44, 196, 396])
        await expect
          .poll(() => tetrisPiecePixels(comfyPage, interior), {
            message: 'coloured falling piece inside the playfield'
          })
          .toBeGreaterThan(100)

        await expect
          .poll(() => countColour(comfyPage, board, BLACK, 8), {
            message: 'black playfield'
          })
          .toBeGreaterThan(25_000)
        await expect
          .poll(
            async () =>
              (await countColour(comfyPage, board, [255, 255, 255], 8)) > 800,
            { message: 'white board border' }
          )
          .toBe(true)
      })

      test('Image Adjuster hides its original inputs', async ({
        comfyPage
      }) => {
        const id = await addPackNode(
          comfyPage,
          'FL_ImageAdjuster',
          [200, 160],
          [300, 420]
        )
        await expectImageAdjusterInputsHidden(comfyPage, id)
      })

      test('Image Adjuster shows its adjusted output as the node preview', async ({
        comfyPage,
        comfyFiles
      }) => {
        const previewPixels = 10_000
        const hueRedToGreen = 85
        const filename = await uploadSolidImage(
          comfyPage,
          comfyFiles,
          'fl_image_adjuster.png',
          RED,
          [128, 128]
        )
        const loadId = await addPackNode(comfyPage, 'LoadImage', [-200, 160])
        const id = await addPackNode(
          comfyPage,
          'FL_ImageAdjuster',
          [200, 160],
          [300, 420]
        )
        expect(
          await countColour(
            comfyPage,
            await nodeScreenRect(comfyPage, id),
            GREEN
          ),
          'no green preview before the run'
        ).toBeLessThan(previewPixels)

        await runImageAdjusters(
          comfyPage,
          loadId,
          filename,
          new Map([[id, hueRedToGreen]])
        )

        await expect
          .poll(
            async () =>
              countColour(
                comfyPage,
                await nodeScreenRect(comfyPage, id),
                GREEN
              ),
            {
              message: 'the red input shown hue-shifted to green',
              timeout: 60_000
            }
          )
          .toBeGreaterThan(previewPixels)
      })

      if (COMPAT_PACK_INSTALLED)
        test.describe('Image Adjuster stand-in (Run A)', () => {
          const previewPixels = 10_000
          const hueRedToGreen = 85

          test('each adjuster shows the image it made, not the last one that ran', async ({
            comfyPage,
            comfyFiles
          }) => {
            const filename = await uploadSolidImage(
              comfyPage,
              comfyFiles,
              'fl_image_adjuster_pair.png',
              RED,
              [128, 128]
            )
            const loadId = await addPackNode(
              comfyPage,
              'LoadImage',
              [-200, 160]
            )
            const greenId = await addPackNode(
              comfyPage,
              IMAGE_ADJUSTER_STAND_IN,
              [200, 60],
              [300, 420]
            )
            const redId = await addPackNode(
              comfyPage,
              IMAGE_ADJUSTER_STAND_IN,
              [560, 60],
              [300, 420]
            )

            await runImageAdjusters(
              comfyPage,
              loadId,
              filename,
              new Map([
                [greenId, hueRedToGreen],
                [redId, 0]
              ])
            )

            const pixels = async (id: NodeId, rgb: Rgb) =>
              countColour(comfyPage, await nodeScreenRect(comfyPage, id), rgb)
            await expect
              .poll(() => pixels(greenId, GREEN), {
                message: 'the hue-shifted adjuster shows green',
                timeout: 60_000
              })
              .toBeGreaterThan(previewPixels)
            await expect
              .poll(() => pixels(redId, RED), {
                message: 'the unshifted adjuster shows red'
              })
              .toBeGreaterThan(previewPixels)
            expect(await pixels(greenId, RED)).toBeLessThan(previewPixels)
            expect(await pixels(redId, GREEN)).toBeLessThan(previewPixels)
          })

          test('preview listeners live only while an adjuster is in the graph', async ({
            comfyPage
          }) => {
            const liveListeners = await countLiveListeners(
              comfyPage,
              IMAGE_ADJUSTER_PREVIEW_EVENT
            )
            await comfyPage.page.evaluate((type) => {
              if (!window.LiteGraph!.createNode(type))
                throw new Error(`${type} is not registered`)
            }, IMAGE_ADJUSTER_STAND_IN)
            expect(await liveListeners()).toBe(0)

            const id = await addPackNode(
              comfyPage,
              IMAGE_ADJUSTER_STAND_IN,
              [200, 160],
              [300, 420]
            )
            expect(await liveListeners()).toBe(1)

            await comfyPage.page.evaluate((id) => {
              const graph = window.app!.graph
              graph.remove(graph.getNodeById(id)!)
            }, id)
            expect(await liveListeners()).toBe(0)
          })

          test('the Hue slider sets the hidden hue input and Reset clears every input', async ({
            comfyPage
          }) => {
            const id = await addPackNode(
              comfyPage,
              IMAGE_ADJUSTER_STAND_IN,
              [200, 160],
              [300, 420]
            )

            await moveHueSlider(comfyPage, id)
            await expect
              .poll(async () => (await imageAdjusterInputs(comfyPage, id)).hue)
              .not.toBe(0)
            expect(await widgetState(comfyPage, id, 'Hue', ['value'])).toBe(
              (await imageAdjusterInputs(comfyPage, id)).hue
            )

            await clickButtonWidget(comfyPage, id, 'Reset')
            await expect
              .poll(() => imageAdjusterInputs(comfyPage, id))
              .toEqual({
                hue: 0,
                saturation: 0,
                brightness: 0,
                contrast: 0,
                sharpness: 0
              })
          })
        })

      test('Save Images shows its folder tree and removes the folder picked in it', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, 'FL_SaveImages', [200, 120])
        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          node.widgets!.find(
            (widget) => widget.name === 'folder_structure'
          )!.value = JSON.stringify([
            { name: 'aaa', children: [] },
            { name: 'bbb', children: [] }
          ])
        }, id)
        await clickButtonWidget(comfyPage, id, 'Refresh Folder Structure')
        await comfyPage.canvasOps.moveMouseToEmptyArea()
        const panel = await folderTreeRect(comfyPage, id)

        await expect
          .poll(() => countColour(comfyPage, panel, FOLDER_PANEL_GREY, 3), {
            message: 'folder tree panel drawn'
          })
          .toBeGreaterThan(9_000)

        const bbb = await folderRowPoint(comfyPage, id, 2)
        await comfyPage.page.mouse.click(bbb.x, bbb.y)
        await clickButtonWidget(comfyPage, id, 'Remove Selected Folder')

        await expect
          .poll(() => widgetState(comfyPage, id, 'folder_structure', ['value']))
          .toBe(JSON.stringify([{ name: 'aaa', children: [] }]))
      })
    }
  )
}
