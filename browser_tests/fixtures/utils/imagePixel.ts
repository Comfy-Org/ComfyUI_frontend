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

/** How many distinct colours an `<img>` shows. */
export function imageColorCount(image: Locator): Promise<number> {
  return image.evaluate(async (el: HTMLImageElement) => {
    await el.decode()
    const ctx = new OffscreenCanvas(
      el.naturalWidth,
      el.naturalHeight
    ).getContext('2d', { willReadFrequently: true })
    if (!ctx) throw new Error('No 2d context')
    ctx.drawImage(el, 0, 0)
    const { data } = ctx.getImageData(0, 0, el.naturalWidth, el.naturalHeight)
    const colors = new Set<number>()
    for (let i = 0; i < data.length; i += 4)
      colors.add((data[i] << 16) | (data[i + 1] << 8) | data[i + 2])
    return colors.size
  })
}

/** The share of pixels whose colour differs between two same-sized `<img>`s. */
export async function imageDifference(a: Locator, b: Locator): Promise<number> {
  const other = await b.elementHandle()
  return a.evaluate(async (first: HTMLImageElement, second) => {
    const pixelsOf = async (el: HTMLImageElement) => {
      await el.decode()
      const ctx = new OffscreenCanvas(
        el.naturalWidth,
        el.naturalHeight
      ).getContext('2d', { willReadFrequently: true })
      if (!ctx) throw new Error('No 2d context')
      ctx.drawImage(el, 0, 0)
      return ctx.getImageData(0, 0, el.naturalWidth, el.naturalHeight).data
    }
    if (!(second instanceof HTMLImageElement)) return 1
    const [x, y] = await Promise.all([pixelsOf(first), pixelsOf(second)])
    if (x.length !== y.length) return 1
    let differing = 0
    for (let i = 0; i < x.length; i += 4)
      if (x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2])
        differing++
    return differing / (x.length / 4)
  }, other)
}
