import { mkdir, utimes, writeFile } from 'node:fs/promises'
import { deflateSync } from 'node:zlib'

import type { UploadImageResponse } from '@comfyorg/ingest-types'
import { jsonRoute } from '@e2e/fixtures/utils/jsonRoute'
import type { Locator, Page } from '@playwright/test'

export type TwinColor = 'red' | 'blue' | 'green'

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

function pngChunk(type: string, data: Buffer): Buffer {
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
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

export const TWIN_NAME = 'frame.png'
export const TWIN_PROMPT =
  'Use the first image as the start frame and the second as the end frame'

export const twinRegression = {
  annotation: {
    type: 'regression',
    description: 'https://linear.app/comfyorg/issue/BE-30191',
  },
}

export const twinImages = {
  red: solidPng(4, [255, 0, 0]),
  blueSameSize: solidPng(6, [0, 0, 255]),
  blue: solidPng(40, [0, 0, 255]),
  green: solidPng(4, [0, 255, 0]),
}

export const twinRefs: Record<TwinColor, string> = {
  red: `${'a'.repeat(64)}.png`,
  blue: `${'b'.repeat(64)}.png`,
  green: `${'c'.repeat(64)}.png`,
}

// https://github.com/Comfy-Org/ComfyUI_frontend/pull/26054#discussion_r5058364790
function colorOfUpload(body: Buffer): TwinColor {
  if (body.includes(twinImages.red)) return 'red'
  if (body.includes(twinImages.green)) return 'green'
  if (body.includes(twinImages.blue) || body.includes(twinImages.blueSameSize))
    return 'blue'
  throw new Error(
    `Upload of ${body.length} bytes carries none of the twin images`,
  )
}

const servedImages: Record<string, Buffer> = {
  [twinRefs.red]: twinImages.red,
  [twinRefs.blue]: twinImages.blue,
  [twinRefs.green]: twinImages.green,
}

export async function routeTwinUploads(
  page: Page,
  uploads: TwinColor[],
): Promise<void> {
  await page.route('**/api/upload/image', (route) => {
    const color = colorOfUpload(
      route.request().postDataBuffer() ?? Buffer.alloc(0),
    )
    uploads.push(color)
    const uploaded: UploadImageResponse = {
      name: twinRefs[color],
      subfolder: '',
      type: 'input',
    }
    return route.fulfill(jsonRoute(uploaded))
  })
  await page.route('**/api/view?*', (route) => {
    const name = new URL(route.request().url()).searchParams.get('filename')
    const body = name ? servedImages[name] : undefined
    if (!body) return route.fallback()
    return route.fulfill({ status: 200, contentType: 'image/png', body })
  })
}

export async function writeTwin(
  folder: string,
  buffer: Buffer,
  name = TWIN_NAME,
): Promise<string> {
  await mkdir(folder, { recursive: true })
  const path = `${folder}/${name}`
  const stamp = new Date('2026-12-01T00:00:00Z')
  await writeFile(path, buffer)
  await utimes(path, stamp, stamp)
  return path
}

export function imageColors(images: Locator): Promise<string[]> {
  return images.evaluateAll((elements) =>
    Promise.all(
      (elements as HTMLImageElement[]).map(async (img) => {
        await img.decode().catch(() => undefined)
        const ctx = new OffscreenCanvas(1, 1).getContext('2d')
        if (!ctx || !img.naturalWidth) return 'none'
        ctx.drawImage(img, 0, 0, 1, 1)
        const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data
        if (r > 200 && g < 50 && b < 50) return 'red'
        if (b > 200 && r < 50 && g < 50) return 'blue'
        if (g > 200 && r < 50 && b < 50) return 'green'
        return 'other'
      }),
    ),
  )
}

/**
 * Holds every read of a twin's bytes until the returned release is called.
 * Release resolves once the held reads and every content hash they started
 * have finished and the page has run what was waiting on them, so a test can
 * assert where the compared pick ended up rather than racing it.
 */
export async function holdTwinReads(page: Page): Promise<() => Promise<void>> {
  await page.evaluate((name) => {
    const read = File.prototype.arrayBuffer
    const digest = SubtleCrypto.prototype.digest
    let pending = 0
    let release = () => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    const settle = async () => {
      release()
      do await new Promise((resolve) => setTimeout(resolve, 0))
      while (pending > 0)
    }
    Object.assign(window, { releaseTwinReads: settle })
    File.prototype.arrayBuffer = async function (this: File) {
      if (this.name !== name) return read.call(this)
      pending++
      try {
        await released
        return await read.call(this)
      } finally {
        pending--
      }
    }
    SubtleCrypto.prototype.digest = async function (
      this: SubtleCrypto,
      ...args: Parameters<SubtleCrypto['digest']>
    ) {
      pending++
      try {
        return await digest.apply(this, args)
      } finally {
        pending--
      }
    }
  }, TWIN_NAME)
  return () =>
    page.evaluate(() =>
      (
        window as unknown as { releaseTwinReads: () => Promise<void> }
      ).releaseTwinReads(),
    )
}

/**
 * Makes the first read of each twin picked from now on never settle, as a
 * cloud-placeholder or network-share file can. Later reads of the same file
 * (the upload) succeed, so a test can show what the stalled read held up.
 */
export async function stallFirstTwinRead(page: Page): Promise<void> {
  await page.evaluate((name) => {
    const read = File.prototype.arrayBuffer
    const stalled = new WeakSet<File>()
    File.prototype.arrayBuffer = function (this: File) {
      if (this.name !== name || stalled.has(this)) return read.call(this)
      stalled.add(this)
      return new Promise<ArrayBuffer>(() => {})
    }
  }, TWIN_NAME)
}
