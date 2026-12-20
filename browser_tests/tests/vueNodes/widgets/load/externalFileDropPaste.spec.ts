import { writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { zUploadImageResponse } from '@comfyorg/ingest-types/zod'
import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { assetPath } from '@e2e/fixtures/utils/paths'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

async function dropExternalFile(page: Page, target: Locator, path: string) {
  await expect(target).toBeVisible()
  const box = await target.boundingBox()
  if (!box) throw new Error('Drop target has no bounding box')
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2

  // Use Chromium's file drag input, not a synthetic event or a canvas dragover.
  const client = await page.context().newCDPSession(page)
  try {
    const data = {
      items: [],
      files: [resolve(path)],
      dragOperationsMask: 1,
    }
    for (const type of ['dragEnter', 'dragOver', 'drop'] as const) {
      await client.send('Input.dispatchDragEvent', { type, x, y, data })
    }
  } finally {
    await client.detach()
  }
}

function singlePixelBmp() {
  // 14-byte file header, 40-byte DIB header and one padded 24-bit pixel.
  const bytes = Buffer.alloc(58)
  bytes.write('BM')
  bytes.writeUInt32LE(bytes.length, 2)
  bytes.writeUInt32LE(54, 10)
  bytes.writeUInt32LE(40, 14)
  bytes.writeInt32LE(1, 18)
  bytes.writeInt32LE(1, 22)
  bytes.writeUInt16LE(1, 26)
  bytes.writeUInt16LE(24, 28)
  bytes.writeUInt32LE(4, 34)
  bytes[56] = 255
  return bytes
}

function waitForUpload(page: Page) {
  return page.waitForResponse(
    (response) =>
      response.url().includes('/upload/image') && response.status() === 200,
  )
}

function countUploads(page: Page) {
  let count = 0
  page.on('request', (request) => {
    if (
      request.method() === 'POST' &&
      new URL(request.url()).pathname.endsWith('/upload/image')
    ) {
      count++
    }
  })
  return () => count
}

test.describe(
  'External files on Vue upload nodes',
  { tag: '@vue-nodes' },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('widgets/load_image_widget')
    })

    test('drops a nonempty BMP on the existing node exactly once', async ({
      comfyPage,
      comfyFiles,
    }, testInfo) => {
      const { page } = comfyPage
      const [node] = await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
      const widget = await node.getWidgetByName('image')
      const target = comfyPage.vueNodes.getNodeByTitle('Load Image')
      const path = testInfo.outputPath('external-drop.bmp')
      await writeFile(path, singlePixelBmp())

      const uploads = countUploads(page)
      const response = waitForUpload(page)
      await dropExternalFile(page, target, path)
      const uploaded = zUploadImageResponse
        .required()
        .parse(await (await response).json())
      comfyFiles.deleteAfterTest({
        filename: uploaded.name,
        subfolder: uploaded.subfolder,
        type: uploaded.type,
      })

      expect(uploaded.name).toMatch(/\.bmp$/i)
      await expect.poll(() => widget.getValue()).toBe(uploaded.name)
      await comfyPage.expectNodeCount(1)
      expect(uploads()).toBe(1)
    })

    test('opens workflow JSON dropped on an image upload node', async ({
      comfyPage,
    }) => {
      const uploads = countUploads(comfyPage.page)
      await dropExternalFile(
        comfyPage.page,
        comfyPage.vueNodes.getNodeByTitle('Load Image'),
        assetPath('nodes/single_save_image_node.json'),
      )

      await expect
        .poll(() => comfyPage.nodeOps.getNodeRefsByType('SaveImage'))
        .toHaveLength(1)
      await comfyPage.expectNodeCount(1)
      expect(
        await comfyPage.nodeOps.getNodeRefsByType('LoadImage'),
      ).toHaveLength(0)
      expect(uploads()).toBe(0)
    })

    test('pastes a browser clipboard image into the selected node once', async ({
      comfyPage,
      comfyFiles,
    }) => {
      const { page } = comfyPage
      const [node] = await comfyPage.nodeOps.getNodeRefsByType('LoadImage')
      const widget = await node.getWidgetByName('image')
      // Keep the node header clear of the workflow tabs.
      await comfyPage.canvasOps.setOffset([150, 150])
      await comfyPage.canvas.focus()
      await comfyPage.vueNodes.selectNode(String(node.id))
      await comfyPage.expectNodeCount(1)
      await page
        .context()
        .grantPermissions(['clipboard-read', 'clipboard-write'])

      await page.evaluate(async () => {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 16
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Cannot create clipboard image')
        context.fillStyle = '#c03060'
        context.fillRect(0, 0, canvas.width, canvas.height)
        const image = await new Promise<Blob>((resolve, reject) => {
          canvas.toBlob((blob) => {
            if (blob) resolve(blob)
            else reject(new Error('Cannot encode clipboard image'))
          }, 'image/png')
        })
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': image }),
        ])
      })

      const uploads = countUploads(page)
      const response = waitForUpload(page)
      await page.keyboard.press('ControlOrMeta+V')
      const uploaded = zUploadImageResponse
        .required()
        .parse(await (await response).json())
      comfyFiles.deleteAfterTest({
        filename: uploaded.name,
        subfolder: uploaded.subfolder,
        type: uploaded.type,
      })

      await expect.poll(() => widget.getValue()).toBe(uploaded.name)
      await comfyPage.expectNodeCount(1)
      expect(uploads()).toBe(1)
    })
  },
)
