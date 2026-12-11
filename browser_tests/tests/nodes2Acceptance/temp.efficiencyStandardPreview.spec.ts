import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  GREEN,
  PACK_RENDERERS,
  PACK_TAGS,
  addPackNode,
  dispatchExecuted,
  expectPackLoaded,
  keepMixlabOffNodeDrawHooks,
  nodeScreenRect,
  padRect,
  showEmptyGraphAtZoomOne,
  uploadSolidImage
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { contains } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a2'
import { KSAMPLER } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.efficiency'

async function previewImageBox(comfyPage: ComfyPage, filename: string) {
  const image = comfyPage.page.locator(`img[src*="${filename}"]`).first()
  await expect(image).toBeVisible()
  await expect
    .poll(() => image.evaluate((element: HTMLImageElement) => element.complete))
    .toBe(true)
  const box = await image.boundingBox()
  if (!box) throw new Error('preview image has no box')
  return box
}

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `efficiency-nodes-comfyui standard preview on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await expectPackLoaded(comfyPage, 'efficiency-nodes-comfyui')
        await keepMixlabOffNodeDrawHooks(comfyPage)
        await showEmptyGraphAtZoomOne(comfyPage)
      })

      test('KSampler (Efficient) preview from an `executed` images + animated output sits inside the node and follows a pan', async ({
        comfyPage,
        comfyFiles
      }) => {
        const filename = await uploadSolidImage(
          comfyPage,
          comfyFiles,
          'n2a_eff_preview.png',
          GREEN,
          [128, 128]
        )
        const id = await addPackNode(comfyPage, KSAMPLER, [100, 80], [360, 500])

        await dispatchExecuted(comfyPage, id, {
          images: [{ filename, subfolder: '', type: 'input' }],
          animated: [true]
        })

        const preview = await previewImageBox(comfyPage, filename)
        expect(
          contains(padRect(await nodeScreenRect(comfyPage, id), 2), preview),
          'preview inside node'
        ).toBe(true)

        await comfyPage.page.evaluate(() => {
          const canvas = window.app!.canvas
          canvas.ds.offset[0] += 250
          canvas.ds.offset[1] += 120
          canvas.setDirty(true, true)
        })

        await expect(async () => {
          const moved = await previewImageBox(comfyPage, filename)
          expect(
            contains(padRect(await nodeScreenRect(comfyPage, id), 2), moved),
            'panned preview inside node'
          ).toBe(true)
          expect(moved.x - preview.x).toBeCloseTo(250, -1)
          expect(moved.y - preview.y).toBeCloseTo(120, -1)
        }).toPass({ timeout: 10_000 })
      })
    }
  )
}
