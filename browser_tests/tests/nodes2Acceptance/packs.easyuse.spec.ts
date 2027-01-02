import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { COMPAT_PACK_INSTALLED } from '@e2e/fixtures/helpers/nodes2AcceptanceCompat'
import {
  BLUE,
  PACK_RENDERERS,
  PACK_TAGS,
  RED,
  addPackNode,
  expectPackLoaded,
  keepMixlabOffNodeDrawHooks,
  colorCenter,
  countColor,
  nodeScreenRect,
  showEmptyGraphAtZoomOne,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  CHOOSER,
  CHOOSER_STAND_IN,
  chooseImages,
  chooserState,
  clickConfirm,
  countChooseListeners,
  pauseWithTwoImages,
  selectedImages,
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.easyuse'

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `ComfyUI-Easy-Use on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await expectPackLoaded(comfyPage, 'ComfyUI-Easy-Use')
        await keepMixlabOffNodeDrawHooks(comfyPage)
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('Image Chooser paused in Always Pause (`easyuse-image-choose` event) lets the user pick an image and confirm it', async ({
        comfyPage,
        comfyFiles,
      }) => {
        const id = await addPackNode(comfyPage, CHOOSER, [100, 60], [400, 500])
        await pauseWithTwoImages(comfyPage, comfyFiles, id)
        const area = await nodeScreenRect(comfyPage, id)
        await expect(async () => {
          expect(
            await countColor(comfyPage, area, RED),
            'image 1 shown',
          ).toBeGreaterThan(5_000)
          expect(
            await countColor(comfyPage, area, BLUE),
            'image 2 shown',
          ).toBeGreaterThan(5_000)
        }).toPass({ timeout: 10_000 })

        const firstImage = await colorCenter(comfyPage, area, RED)
        await comfyPage.page.mouse.click(firstImage!.x, firstImage!.y)
        await expect.poll(() => selectedImages(comfyPage, id)).toEqual([0])

        const posted = comfyPage.page.waitForRequest(
          (request) =>
            request.url().includes('/easyuse/image_chooser_message') &&
            request.method() === 'POST',
        )
        await clickConfirm(comfyPage, id)

        expect((await posted).postDataJSON()).toMatchObject({
          node_id: id,
          action: 'select',
          selected: [0],
        })
      })

      if (COMPAT_PACK_INSTALLED)
        test.describe('Image Chooser stand-in (Run A)', () => {
          test('an event for one chooser touches only that chooser, and the other still works after the first is removed', async ({
            comfyPage,
          }) => {
            const first = await addPackNode(
              comfyPage,
              CHOOSER_STAND_IN,
              [100, 60],
              [400, 300],
            )
            const second = await addPackNode(
              comfyPage,
              CHOOSER_STAND_IN,
              [600, 60],
              [400, 300],
            )

            await chooseImages(comfyPage, first, ['n2a_0.png', 'n2a_1.png'])
            await expect
              .poll(async () => (await chooserState(comfyPage, first))?.images)
              .toBe(2)
            expect((await chooserState(comfyPage, second))?.images).toBe(0)

            await comfyPage.page.evaluate((id) => {
              const graph = window.app!.graph
              graph.remove(graph.getNodeById(id)!)
            }, first)
            await chooseImages(comfyPage, second, [
              'n2a_0.png',
              'n2a_1.png',
              'n2a_2.png',
            ])
            await expect
              .poll(async () => (await chooserState(comfyPage, second))?.images)
              .toBe(3)
          })

          test('chooser listeners live only while a chooser is in the graph', async ({
            comfyPage,
          }) => {
            const liveListeners = await countChooseListeners(comfyPage)
            await comfyPage.page.evaluate((type) => {
              const node = window.LiteGraph!.createNode(type)
              if (!node)
                throw new Error('compat chooser type is not registered')
            }, CHOOSER_STAND_IN)
            const id = await addPackNode(
              comfyPage,
              CHOOSER_STAND_IN,
              [100, 60],
              [400, 300],
            )
            expect(await liveListeners()).toBe(1)

            await comfyPage.page.evaluate((id) => {
              const graph = window.app!.graph
              graph.remove(graph.getNodeById(id)!)
            }, id)
            expect(await liveListeners()).toBe(0)
          })

          test('the saved mode follows the mode widget', async ({
            comfyPage,
          }) => {
            const id = await addPackNode(
              comfyPage,
              CHOOSER_STAND_IN,
              [100, 60],
              [400, 300],
            )
            await comfyPage.page.evaluate((id) => {
              const node = window.app!.graph.getNodeById(id)!
              node.widgets!.find((widget) => widget.name === 'mode')!.value =
                'Keep Last Selection'
            }, id)
            expect((await chooserState(comfyPage, id))?.savedMode).toBe(
              'Keep Last Selection',
            )
          })
        })
    },
  )
}
