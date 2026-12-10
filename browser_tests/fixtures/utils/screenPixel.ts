import type { Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { Position } from '@e2e/fixtures/types'

export const magentaPixel = [
  expect.closeTo(255, -1),
  expect.closeTo(0, -1),
  expect.closeTo(255, -1),
  255
]

export function isMagenta([red, green, blue]: number[]): boolean {
  return red > 200 && green < 60 && blue > 200
}

export async function screenPixelAt(
  page: Page,
  { x, y }: Position
): Promise<number[]> {
  const png = await page.screenshot({ clip: { x, y, width: 1, height: 1 } })
  return page.evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const ctx = new OffscreenCanvas(1, 1).getContext('2d')
    if (!ctx) throw new Error('Cannot decode PNG')
    ctx.drawImage(image, 0, 0)
    return Array.from(ctx.getImageData(0, 0, 1, 1).data)
  }, png.toString('base64'))
}
