import type { Locator } from '@playwright/test'

export type Rgb = readonly [number, number, number]

/** The colour of an `<img>` at a point given as fractions of its natural size. */
export function imagePixel(
  image: Locator,
  xPct: number,
  yPct: number
): Promise<Rgb> {
  return image.evaluate(
    async (el: HTMLImageElement, [x, y]) => {
      await el.decode()
      const ctx = new OffscreenCanvas(
        el.naturalWidth,
        el.naturalHeight
      ).getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('No 2d context')
      ctx.drawImage(el, 0, 0)
      const { data } = ctx.getImageData(
        Math.floor(el.naturalWidth * x),
        Math.floor(el.naturalHeight * y),
        1,
        1
      )
      return [data[0], data[1], data[2]] as const
    },
    [xPct, yPct] as const
  )
}

/** Whether every channel of `actual` is within `tolerance` of `255 - original`. */
export function isInverted(original: Rgb, actual: Rgb, tolerance = 4): boolean {
  return original.every(
    (channel, i) => Math.abs(255 - channel - actual[i]) <= tolerance
  )
}
