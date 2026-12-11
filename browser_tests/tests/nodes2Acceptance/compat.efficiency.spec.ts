import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'

import type { ComfyFiles, ComfyPage } from '@e2e/fixtures/ComfyPage'
import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import {
  PACK_RENDERERS,
  PACK_TAGS,
  addPackNode,
  dispatchExecuted,
  keepMixlabOffNodeDrawHooks,
  legacyWidgetPoint,
  nodeGeometry,
  nodeScreenRect,
  padRect,
  redrawCanvas,
  showEmptyGraphAtZoomOne
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks'
import { contains } from '@e2e/fixtures/helpers/nodes2AcceptancePacks.a2'
import {
  KSAMPLER,
  SEED_BUTTON,
  setLoraCount,
  visibleLoraNameRows
} from '@e2e/fixtures/helpers/nodes2AcceptancePacks.efficiency'

const ASSETS = '/Users/ben/popbot/workspaces/dirk5/work/eff-assets'

const ANIMATIONS = [
  { file: 'anim.webp', format: 'image/webp', element: 'img' },
  { file: 'anim.gif', format: 'image/gif', element: 'img' },
  { file: 'anim.webm', format: 'video/webm', element: 'video' }
] as const

async function uploadAnimation(
  comfyPage: ComfyPage,
  comfyFiles: ComfyFiles,
  file: string,
  mimeType: string
) {
  const name = `${randomUUID()}-${file}`
  comfyFiles.deleteAfterTest({ filename: name, type: 'input' })
  const response = await comfyPage.request.post(
    `${comfyPage.url}/api/upload/image`,
    {
      multipart: {
        image: { name, mimeType, buffer: readFileSync(`${ASSETS}/${file}`) },
        overwrite: 'true',
        type: 'input'
      }
    }
  )
  expect(response.ok(), `upload of ${name} failed`).toBe(true)
  return name
}

async function previewBox(
  comfyPage: ComfyPage,
  element: string,
  filename: string
) {
  const media = comfyPage.page.locator(`${element}[src*="${filename}"]`)
  await expect(async () => {
    await redrawCanvas(comfyPage)
    await expect(media).toBeVisible({ timeout: 500 })
    expect(
      await media.evaluate((el) =>
        el instanceof HTMLVideoElement
          ? el.readyState >= 1
          : el instanceof HTMLImageElement && el.complete
      )
    ).toBe(true)
  }).toPass({ timeout: 10_000 })
  const box = await media.boundingBox()
  if (!box) throw new Error('preview has no box')
  return box
}

for (const renderer of PACK_RENDERERS) {
  test.describe(
    `efficiency-nodes-comfyui patched animation preview on ${renderer.name}`,
    { tag: [...PACK_TAGS, '@node', ...renderer.tags] },
    () => {
      test.beforeEach(async ({ comfyPage }) => {
        await keepMixlabOffNodeDrawHooks(comfyPage)
        await showEmptyGraphAtZoomOne(comfyPage)
        const extensions = await comfyPage.page.evaluate(() =>
          window.app!.extensions.map((extension) => extension.name)
        )
        expect(extensions).toEqual(
          expect.arrayContaining([
            'efficiency.widgethider',
            'efficiency.seedcontrol'
          ])
        )
        expect(extensions).not.toContain('efficiency.gif_preview')
      })

      test('LoRA Stacker shows as many LoRA rows as lora_count', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, 'LoRA Stacker', [100, 80])
        for (const count of [3, 1, 6]) {
          await setLoraCount(comfyPage, id, count)
          await expect
            .poll(() => visibleLoraNameRows(comfyPage, id))
            .toBe(count)
        }
      })

      test('KSampler (Efficient) seed button sets the seed to -1', async ({
        comfyPage
      }) => {
        const id = await addPackNode(comfyPage, KSAMPLER, [100, 80], [360, 500])
        const seed = () =>
          comfyPage.page.evaluate(
            (nodeId) =>
              window
                .app!.graph.getNodeById(nodeId)!
                .widgets!.find((w) => w.name === 'seed')!.value,
            id
          )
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
        await expect.poll(seed).toBe(-1)
      })

      for (const { file, format, element } of ANIMATIONS) {
        test(`KSampler (Efficient) ${format} preview from an \`executed\` images + animated output sits inside the node and follows a pan`, async ({
          comfyPage,
          comfyFiles
        }) => {
          const filename = await uploadAnimation(
            comfyPage,
            comfyFiles,
            file,
            format
          )
          const id = await addPackNode(
            comfyPage,
            KSAMPLER,
            [100, 80],
            [360, 500]
          )

          await dispatchExecuted(comfyPage, id, {
            images: [{ filename, subfolder: '', type: 'input', format }],
            animated: [true]
          })

          const preview = await previewBox(comfyPage, element, filename)
          expect(
            contains(padRect(await nodeScreenRect(comfyPage, id), 2), preview),
            'preview inside node'
          ).toBe(true)
          await expect(
            comfyPage.page.locator(`body > [src*="${filename}"]`),
            'no page-level preview element'
          ).toHaveCount(0)

          await comfyPage.page.evaluate(() => {
            const canvas = window.app!.canvas
            canvas.ds.offset[0] += 250
            canvas.ds.offset[1] += 120
            canvas.setDirty(true, true)
          })

          await expect(async () => {
            const moved = await previewBox(comfyPage, element, filename)
            expect(
              contains(padRect(await nodeScreenRect(comfyPage, id), 2), moved),
              'panned preview inside node'
            ).toBe(true)
            expect(moved.x - preview.x).toBeCloseTo(250, -1)
            expect(moved.y - preview.y).toBeCloseTo(120, -1)
          }).toPass({ timeout: 10_000 })
        })
      }
    }
  )
}
