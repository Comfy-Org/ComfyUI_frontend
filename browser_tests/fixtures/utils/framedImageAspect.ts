import type { Locator } from '@playwright/test'

/**
 * Width-to-height ratio of the magenta frame visible in a screenshot of `target`, or 0 when none shows.
 */
export async function framedImageAspect(target: Locator): Promise<number> {
  const png = await target.screenshot()
  return target.page().evaluate(async (base64) => {
    const image = new Image()
    image.src = `data:image/png;base64,${base64}`
    await image.decode()
    const { width, height } = image
    const ctx = new OffscreenCanvas(width, height).getContext('2d', {
      willReadFrequently: true,
    })
    if (!ctx) throw new Error('Cannot decode PNG')
    ctx.drawImage(image, 0, 0)
    const { data } = ctx.getImageData(0, 0, width, height)
    const frame = { left: width, top: height, right: -1, bottom: -1 }
    for (let i = 0; i < data.length; i += 4) {
      const [r, g, b] = data.subarray(i, i + 3)
      if (r < 180 || g > 90 || b < 180) continue
      const x = (i / 4) % width
      const y = Math.floor(i / 4 / width)
      frame.left = Math.min(frame.left, x)
      frame.right = Math.max(frame.right, x)
      frame.top = Math.min(frame.top, y)
      frame.bottom = Math.max(frame.bottom, y)
    }
    if (frame.right < 0) return 0
    return (frame.right - frame.left + 1) / (frame.bottom - frame.top + 1)
  }, png.toString('base64'))
}
