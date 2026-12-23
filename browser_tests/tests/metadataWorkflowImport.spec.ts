import { readFileSync, writeFileSync } from 'node:fs'
import { brotliCompressSync } from 'node:zlib'

import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { metadataFixturePath } from '@e2e/fixtures/utils/paths'
import type { Page } from '@playwright/test'

async function interceptUploads(page: Page) {
  const uploads: string[] = []
  await page.route('**/upload/image*', async (route) => {
    uploads.push(route.request().url())
    await route.abort()
  })
  return uploads
}

type MetadataFixture = {
  fileName: string
  parser: string
}

// Each fixture embeds the same single-KSampler workflow (see
// scripts/generate-embedded-metadata-test-files.py), exercising a different
// parser in src/scripts/metadata/. Dropping the file should import that
// workflow.
const FIXTURES: readonly MetadataFixture[] = [
  { fileName: 'with_metadata.png', parser: 'png' },
  { fileName: 'with_metadata.avif', parser: 'avif' },
  { fileName: 'with_metadata.webp', parser: 'webp' },
  { fileName: 'with_metadata.jxl', parser: 'jxl' },
  { fileName: 'with_metadata_exif_prefix.webp', parser: 'webp (exif prefix)' },
  { fileName: 'with_metadata.flac', parser: 'flac' },
  { fileName: 'with_metadata.mp3', parser: 'mp3' },
  { fileName: 'with_metadata.opus', parser: 'ogg' },
  { fileName: 'with_metadata.mp4', parser: 'isobmff' },
  { fileName: 'with_metadata.webm', parser: 'ebml (webm)' },
] as const

// NaN-variant fixtures embed only an API-format prompt containing bare
// `NaN`/`Infinity` tokens (Python's `json.dumps` default). The loader must
// tolerate Python generated JSON for these to import successfully.
const NAN_FIXTURES: readonly MetadataFixture[] = [
  { fileName: 'with_nan_metadata.json', parser: 'json' },
  { fileName: 'with_nan_metadata.png', parser: 'png' },
  { fileName: 'with_nan_metadata.avif', parser: 'avif' },
  { fileName: 'with_nan_metadata.webp', parser: 'webp' },
  { fileName: 'with_nan_metadata.flac', parser: 'flac' },
  { fileName: 'with_nan_metadata.mp3', parser: 'mp3' },
  { fileName: 'with_nan_metadata.opus', parser: 'ogg' },
  { fileName: 'with_nan_metadata.mp4', parser: 'isobmff' },
  { fileName: 'with_nan_metadata.webm', parser: 'ebml (webm)' },
] as const

test.describe(
  'Metadata drop-to-load workflow import',
  { tag: ['@workflow'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.clearGraph()
      await comfyPage.expectNodeCount(0)
    })

    for (const { fileName, parser } of FIXTURES) {
      test(`loads embedded workflow from ${fileName} (${parser})`, async ({
        comfyPage,
      }) => {
        await test.step(`drop ${fileName} on canvas`, async () => {
          await comfyPage.dragDrop.dragAndDropFilePath(
            metadataFixturePath(fileName),
          )
        })

        await test.step('graph contains only the embedded KSampler', async () => {
          await comfyPage.expectNodeCount(1)

          const ksamplers =
            await comfyPage.nodeOps.getNodeRefsByType('KSampler')
          expect(
            ksamplers,
            'exactly one KSampler should have been loaded from the fixture',
          ).toHaveLength(1)
        })
      })
    }

    test('opens a JPEG XL workflow with the workflow file input', async ({
      comfyPage,
    }) => {
      await expect(comfyPage.workflowUploadInput).toHaveAttribute(
        'accept',
        /(?:^|,)\.jxl(?:,|$)/,
      )
      await comfyPage.workflowUploadInput.setInputFiles(
        metadataFixturePath('with_metadata.jxl'),
      )

      await comfyPage.expectNodeCount(1)
      expect(
        await comfyPage.nodeOps.getNodeRefsByType('KSampler'),
      ).toHaveLength(1)
    })

    test('drops a PNG and JPEG XL together as images without opening their workflows', async ({
      comfyPage,
    }) => {
      await comfyPage.dragDrop.dropFilesOn(comfyPage.canvas, [
        metadataFixturePath('with_metadata.png'),
        metadataFixturePath('with_metadata.jxl'),
      ])
      await comfyPage.expectNodeCount(3)
      expect(
        await comfyPage.nodeOps.getNodeRefsByType('LoadImage'),
      ).toHaveLength(2)
      expect(
        await comfyPage.nodeOps.getNodeRefsByType('BatchImagesNode'),
      ).toHaveLength(1)
      expect(
        await comfyPage.nodeOps.getNodeRefsByType('KSampler'),
      ).toHaveLength(0)
    })

    for (const fileType of ['', 'application/octet-stream']) {
      test(`Alt-drop loads JPEG XL as an image with MIME ${fileType || 'unset'}`, async ({
        comfyPage,
      }) => {
        await comfyPage.dragDrop.dragAndDropExternalResource({
          filePath: metadataFixturePath('with_metadata.jxl'),
          fileType,
          altKey: true,
          waitForUpload: true,
        })
        await comfyPage.expectNodeCount(1)
        expect(
          await comfyPage.nodeOps.getNodeRefsByType('LoadImage'),
        ).toHaveLength(1)
      })
    }

    test('loads JPEG XL as an image after a complete scan without Exif', async ({
      comfyPage,
      page,
    }) => {
      const fixture = readFileSync(metadataFixturePath('with_metadata.jxl'))
      const start = fixture.indexOf('Exif') - 4
      const end = start + fixture.readUInt32BE(start)
      const uploaded = page.waitForResponse('**/upload/image*')
      await comfyPage.workflowUploadInput.setInputFiles({
        name: 'image-only.jxl',
        mimeType: 'image/jxl',
        buffer: Buffer.concat([
          fixture.subarray(0, start),
          fixture.subarray(end),
        ]),
      })
      expect((await uploaded).ok()).toBe(true)
      await comfyPage.expectNodeCount(1)
      expect(
        await comfyPage.nodeOps.getNodeRefsByType('LoadImage'),
      ).toHaveLength(1)
    })

    test('warns without uploading a generic MIME drop with Brotli-compressed Exif', async ({
      comfyPage,
      page,
    }, testInfo) => {
      const fixture = readFileSync(metadataFixturePath('with_metadata.jxl'))
      const start = fixture.indexOf('Exif') - 4
      const end = start + fixture.readUInt32BE(start)
      const compressed = brotliCompressSync(fixture.subarray(start + 8, end))
      const header = Buffer.alloc(12)
      header.writeUInt32BE(header.length + compressed.length)
      header.write('brobExif', 4)
      const filePath = testInfo.outputPath('compressed.jxl')
      writeFileSync(
        filePath,
        Buffer.concat([
          fixture.subarray(0, start),
          header,
          compressed,
          fixture.subarray(end),
        ]),
      )
      const uploads = await interceptUploads(page)
      await comfyPage.dragDrop.dragAndDropExternalResource({
        filePath,
        fileType: 'application/octet-stream',
      })
      await expect(
        comfyPage.toast.withText('Cannot read compressed JPEG XL metadata'),
      ).toBeVisible()
      await comfyPage.expectNodeCount(0)
      expect(uploads).toEqual([])
    })

    for (const action of ['open', 'drop'] as const) {
      test(`stops JPEG XL ${action} without uploading when the scan is incomplete`, async ({
        comfyPage,
        page,
      }, testInfo) => {
        const fixture = readFileSync(metadataFixturePath('with_metadata.jxl'))
        const free = Buffer.from([0, 0, 0, 8, 102, 114, 101, 101])
        const buffer = Buffer.concat([
          fixture.subarray(0, 12),
          ...Array.from({ length: 1024 }, () => free),
          fixture.subarray(12),
        ])
        const uploads = await interceptUploads(page)
        const importFile = {
          open: () =>
            comfyPage.workflowUploadInput.setInputFiles({
              name: 'limited.jxl',
              mimeType: 'image/jxl',
              buffer,
            }),
          drop: () => {
            const filePath = testInfo.outputPath('limited.jxl')
            writeFileSync(filePath, buffer)
            return comfyPage.dragDrop.dragAndDropExternalResource({
              filePath,
              fileType: '',
            })
          },
        }
        await importFile[action]()
        await expect(
          comfyPage.toast.withText('Could not finish checking limited.jxl'),
        ).toBeVisible()
        await comfyPage.expectNodeCount(0)
        await comfyPage.workflowUploadInput.setInputFiles(
          metadataFixturePath('with_metadata.jxl'),
        )
        await comfyPage.expectNodeCount(1)
        expect(uploads).toEqual([])
      })
    }

    test('reports an unreadable JPEG XL and can open the next file', async ({
      comfyPage,
      page,
    }) => {
      const uploads = await interceptUploads(page)
      await page.evaluate(() => {
        const originalSlice = File.prototype.slice
        File.prototype.slice = function (...args: Parameters<File['slice']>) {
          const slice = originalSlice.apply(this, args)
          if (this.name === 'unreadable.jxl') {
            slice.arrayBuffer = async () => {
              throw new DOMException('read failed', 'NotReadableError')
            }
          }
          return slice
        }
      })
      await comfyPage.workflowUploadInput.setInputFiles({
        name: 'unreadable.jxl',
        mimeType: 'image/jxl',
        buffer: Buffer.alloc(12),
      })
      await expect(
        comfyPage.toast.withText('Unable to read unreadable.jxl'),
      ).toBeVisible()
      await comfyPage.expectNodeCount(0)
      expect(uploads).toEqual([])

      await comfyPage.workflowUploadInput.setInputFiles(
        metadataFixturePath('with_metadata.jxl'),
      )
      await comfyPage.expectNodeCount(1)
      expect(
        await comfyPage.nodeOps.getNodeRefsByType('KSampler'),
      ).toHaveLength(1)
      expect(await page.pageErrors()).toEqual([])
    })

    for (const { fileName, parser } of NAN_FIXTURES) {
      test(`loads Python JSON prompt with NaN/Infinity from ${fileName} (${parser})`, async ({
        comfyPage,
      }) => {
        await test.step(`drop ${fileName} on canvas`, async () => {
          await comfyPage.dragDrop.dragAndDropFilePath(
            metadataFixturePath(fileName),
          )
        })

        await test.step('graph contains only the embedded KSampler', async () => {
          await comfyPage.expectNodeCount(1)

          const ksamplers =
            await comfyPage.nodeOps.getNodeRefsByType('KSampler')
          expect(
            ksamplers,
            'exactly one KSampler should have been loaded from the NaN-laden prompt',
          ).toHaveLength(1)
        })

        await test.step('NaN-coerced widget values are 0', async () => {
          const [ksampler] =
            await comfyPage.nodeOps.getNodeRefsByType('KSampler')
          for (const widgetName of ['cfg', 'denoise']) {
            const widget = await ksampler.getWidgetByName(widgetName)
            expect(
              await widget.getValue(),
              `${widgetName} should be 0 after NaN coercion to null`,
            ).toBe(0)
          }
        })
      })
    }

    test('Can load from media dropped on topbar', async ({ comfyPage }) => {
      const prevented = await comfyPage.menu.topbar
        .getActiveTab()
        .evaluate((el) => {
          const eventOptions = {
            bubbles: true,
            cancelable: true,
            clientX: 0,
            clientY: 0,
          }
          const dragOverEvent = new DragEvent('dragover', eventOptions)
          el.dispatchEvent(dragOverEvent)
          return dragOverEvent.defaultPrevented
        })
      expect(prevented).toBe(true)

      await test.step('drop media on topbar', async () => {
        await comfyPage.dragDrop.dragAndDropFilePath(
          metadataFixturePath('with_metadata.png'),
          { dropPosition: { x: 0, y: 0 }, preserveNativePropagation: true },
        )
      })

      await test.step('graph contains only the embedded KSampler', async () => {
        await comfyPage.expectNodeCount(1)

        const ksamplers = await comfyPage.nodeOps.getNodeRefsByType('KSampler')
        expect(
          ksamplers,
          'exactly one KSampler should have been loaded from the fixture',
        ).toHaveLength(1)
      })
    })

    test(
      'uploads a PNG after skipping corrupt compressed metadata',
      {
        tag: '@canvas',
      },
      async ({ comfyPage, page }) => {
        await comfyPage.dragDrop.dragAndDropFilePath(
          metadataFixturePath('corrupt_compressed_itxt.png'),
          { waitForUpload: true },
        )

        await expect.poll(() => comfyPage.nodeOps.getGraphNodesCount()).toBe(1)
        expect(
          await comfyPage.nodeOps.getNodeRefsByType('LoadImage'),
        ).toHaveLength(1)
        expect(await page.pageErrors()).toEqual([])
      },
    )
  },
)
