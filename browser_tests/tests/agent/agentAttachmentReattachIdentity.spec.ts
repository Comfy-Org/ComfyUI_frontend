import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'

import type { UploadImageResponse } from '@comfyorg/ingest-types'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import { agentTest as test, sentTurn } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import enMessages from '@/locales/en/main.json' with { type: 'json' }

// https://linear.app/comfyorg/issue/BE-30191
// Two images that share the name frame.png. The tray shows no label, so the
// user can only tell them apart by thumbnail and by position. A prompt written
// around "the first image" must keep pointing at the same image.

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c >>> 0
})
function crc32(buf: Buffer): number {
  let c = 0xffffffff
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(crc32(body))
  return Buffer.concat([len, body, crc])
}
function solidPng(size: number, rgb: [number, number, number]): Buffer {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0)
  ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const row = Buffer.concat([
    Buffer.from([0]),
    Buffer.concat(Array.from({ length: size }, () => Buffer.from(rgb))),
  ])
  const raw = Buffer.concat(Array.from({ length: size }, () => row))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

const RED = solidPng(4, [255, 0, 0])
// 6x6 blue compresses to the same byte length as 4x4 red.
const BLUE_SAME_SIZE = solidPng(6, [0, 0, 255])
const BLUE = solidPng(40, [0, 0, 255])
const NAME = 'frame.png'
const REF = { red: `${'a'.repeat(64)}.png`, blue: `${'b'.repeat(64)}.png` }
const PROMPT =
  'Use the first image as the start frame and the second as the end frame'

function colorOfUpload(body: Buffer): 'red' | 'blue' {
  return body.includes(RED) ? 'red' : 'blue'
}

async function routeUploads(page: Page, uploads: string[]) {
  await page.route('**/api/upload/image', (route) => {
    const color = colorOfUpload(
      route.request().postDataBuffer() ?? Buffer.alloc(0),
    )
    uploads.push(color)
    const uploaded: UploadImageResponse = {
      name: REF[color],
      subfolder: '',
      type: 'input',
    }
    return route.fulfill(jsonRoute(uploaded))
  })
  await page.route('**/api/view?*', (route) => {
    const name = new URL(route.request().url()).searchParams.get('filename')
    if (name !== REF.red && name !== REF.blue) return route.fallback()
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: name === REF.red ? RED : BLUE,
    })
  })
}

/** Dominant color of each image, in document order. */
function imageColors(images: Locator): Promise<string[]> {
  return images.evaluateAll((elements) =>
    Promise.all(
      (elements as HTMLImageElement[]).map(async (img) => {
        await img.decode().catch(() => undefined)
        const ctx = new OffscreenCanvas(1, 1).getContext('2d')
        if (!ctx || !img.naturalWidth) return 'none'
        ctx.drawImage(img, 0, 0, 1, 1)
        const [r, , b] = ctx.getImageData(0, 0, 1, 1).data
        if (r > 200 && b < 50) return 'red'
        if (b > 200 && r < 50) return 'blue'
        return 'other'
      }),
    ),
  )
}

/** A frame.png in its own folder with a fixed mtime, like a copied batch. */
async function writeTwin(folder: string, buffer: Buffer): Promise<string> {
  await mkdir(folder, { recursive: true })
  const path = `${folder}/${NAME}`
  const stamp = new Date('2026-12-01T00:00:00Z')
  await writeFile(path, buffer)
  await utimes(path, stamp, stamp)
  return path
}

test.describe('Agent attachment identity', { tag: '@cloud' }, () => {
  test(
    'reattaching a removed image puts it back in its place',
    {
      annotation: {
        type: 'regression',
        description: 'https://linear.app/comfyorg/issue/BE-30191',
      },
    },
    async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
      const page = comfyPage.page
      const uploads: string[] = []
      await routeUploads(page, uploads)
      const [red, blue] = await Promise.all([
        writeTwin(testInfo.outputPath('a'), RED),
        writeTwin(testInfo.outputPath('b'), BLUE),
      ])
      const chips = agentPanel.attachmentChips
      const trayImages = chips.locator('img')
      const uploading = chips.getByRole('status', {
        name: enMessages.agent.uploading,
      })

      await agentPanel.open()
      await agentPanel.composer.fill(PROMPT)
      await agentPanel.fileInput.setInputFiles([red, blue])
      await expect(uploading).toHaveCount(0)
      await expect.poll(() => imageColors(trayImages)).toEqual(['red', 'blue'])

      await chips.first().hover()
      await chips
        .first()
        .getByRole('button', {
          name: enMessages.agent.removeAsset.replace('{name}', NAME),
        })
        .click()
      await expect(chips).toHaveCount(1)
      await agentPanel.fileInput.setInputFiles(red)
      await expect(chips).toHaveCount(2)
      await expect(uploading).toHaveCount(0)
      await expect.poll(() => imageColors(trayImages)).toEqual(['red', 'blue'])

      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      expect(sentTurn(postedMessages).attachments).toEqual([REF.red, REF.blue])
      await expect
        .poll(() =>
          imageColors(agentPanel.root.getByTestId('reply-image-preview')),
        )
        .toEqual(['red', 'blue'])
    },
  )

  test(
    'two different images with the same name, size and time both attach',
    {
      annotation: {
        type: 'regression',
        description: 'https://linear.app/comfyorg/issue/BE-30191',
      },
    },
    async ({ agentPanel, comfyPage, postedMessages }, testInfo) => {
      const page = comfyPage.page
      const uploads: string[] = []
      await routeUploads(page, uploads)
      expect(BLUE_SAME_SIZE).toHaveLength(RED.length)
      const paths = await Promise.all([
        writeTwin(testInfo.outputPath('a'), RED),
        writeTwin(testInfo.outputPath('b'), BLUE_SAME_SIZE),
      ])
      const chips = agentPanel.attachmentChips

      await agentPanel.open()
      await agentPanel.composer.fill(PROMPT)
      await agentPanel.fileInput.setInputFiles(paths)
      await expect(chips).toHaveCount(2)
      await expect(
        chips.getByRole('status', { name: enMessages.agent.uploading }),
      ).toHaveCount(0)
      await expect
        .poll(() => imageColors(chips.locator('img')))
        .toEqual(['red', 'blue'])
      expect(uploads).toHaveLength(2)
      expect(uploads).toEqual(expect.arrayContaining(['red', 'blue']))

      // The same file again is still a duplicate.
      await agentPanel.fileInput.setInputFiles(paths[0])
      await expect(
        comfyPage.toast.withText(
          enMessages.agent.attachmentsAlreadyAdded
            .split(' | ')[0]
            .replace('{name}', NAME),
        ),
      ).toBeVisible()
      await expect(chips).toHaveCount(2)

      await agentPanel.sendButton.click()
      await expect.poll(() => postedMessages.length).toBe(1)
      expect(sentTurn(postedMessages).attachments).toEqual([REF.red, REF.blue])
    },
  )
})
