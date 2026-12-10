import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { NODES2_ACCEPTANCE_SETTINGS } from '@e2e/fixtures/data/nodes2AcceptanceSettings'
import {
  GREEN,
  PACK_RENDERERS,
  PACK_TAGS,
  addPackNode,
  dispatchExecuted,
  expectPackLoaded,
  inputImage,
  keepMixlabOffNodeDrawHooks,
  legacyWidgetPoint,
  nodeScreenRect,
  nodeGeometry,
  padRect,
  showEmptyGraphAtZoomOne,
  uploadSolidImage
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import {
  contains,
  panCanvasBy
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a2'
import {
  KSAMPLER,
  PREVIEW_NAME,
  PREVIEW_SIZE,
  SEED_BUTTON,
  visibleLoraNameRows,
  setLoraCount,
  drawnPreviewBox,
  waitForDrawnPreview
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.efficiency'

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `efficiency-nodes-comfyui on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.use({
        initialSettings: {
          ...NODES2_ACCEPTANCE_SETTINGS,
          'pysssss.ImageFeed.SaveNodeOnly': true
        }
      })

      test.beforeEach(async ({ comfyPage }) => {
        await expectPackLoaded(comfyPage, 'efficiency-nodes-comfyui')
        await keepMixlabOffNodeDrawHooks(comfyPage)
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('LoRA Stacker shows as many LoRA rows as lora_count', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, 'LoRA Stacker', [100, 80])

        for (const count of [3, 1, 6]) {
          await setLoraCount(comfyPage, id, count)
          await expect
            .poll(() => visibleLoraNameRows(comfyPage, id), {
              message: `visible lora_name rows for lora_count ${count}`
            })
            .toBe(count)
        }
      })

      test('KSampler (Efficient) seed button sets the seed to -1', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, KSAMPLER, [100, 80], [360, 500])
        await comfyPage.page.evaluate((nodeId) => {
          const node = window.app!.graph.getNodeById(nodeId)!
          node.widgets!.find((w) => w.name === 'seed')!.value = 12345
        }, id)

        if (comfyPage.isVueNodes) {
          await comfyPage.vueNodes
            .getNodeLocator(id)
            .getByRole('button', { name: SEED_BUTTON })
            .click()
        } else {
          const {
            size: [width]
          } = await nodeGeometry(comfyPage, id)
          const button = await legacyWidgetPoint(
            comfyPage,
            id,
            SEED_BUTTON,
            width / 2,
            10
          )
          await comfyPage.page.mouse.click(button.x, button.y)
        }

        await expect
          .poll(() =>
            comfyPage.page.evaluate(
              (nodeId) =>
                window
                  .app!.graph.getNodeById(nodeId)!
                  .widgets!.find((w) => w.name === 'seed')!.value,
              id
            )
          )
          .toBe(-1)
      })

      test('KSampler (Efficient) sampler preview image sits inside the node and follows a pan', async ({
        comfyPage,
        comfyFiles
      }) => {
        const filename = await uploadSolidImage(
          comfyPage,
          comfyFiles,
          PREVIEW_NAME,
          GREEN,
          PREVIEW_SIZE
        )
        const id = await addPackNode(comfyPage, KSAMPLER, [100, 80], [360, 500])

        await test.step('deliver the sampler preview image through an `executed` message', () =>
          dispatchExecuted(comfyPage, id, { images: [inputImage(filename)] }))

        const preview = await waitForDrawnPreview(comfyPage, id, filename)
        const node = await nodeScreenRect(comfyPage, id)
        expect(contains(padRect(node, 2), preview), 'preview inside node').toBe(
          true
        )

        await panCanvasBy(comfyPage, 250, -60)

        await expect(async () => {
          const moved = await drawnPreviewBox(comfyPage, id, filename)
          expect(
            contains(padRect(await nodeScreenRect(comfyPage, id), 2), moved),
            'panned preview inside node'
          ).toBe(true)
          expect(
            moved.x - preview.x,
            'preview follows the pan in x'
          ).toBeCloseTo(250, -1)
          expect(
            moved.y - preview.y,
            'preview follows the pan in y'
          ).toBeCloseTo(-60, -1)
        }).toPass({ timeout: 10_000 })
      })
    }
  )
}
