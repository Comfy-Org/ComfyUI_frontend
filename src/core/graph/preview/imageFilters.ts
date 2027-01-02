/** RGBA pixels in row order, as a canvas stores them. */
export interface Pixels {
  readonly width: number
  readonly height: number
  readonly data: Uint8ClampedArray<ArrayBuffer>
}

type Params = Readonly<Record<string, unknown>>

const ROTATIONS = ['none', '90 degrees', '180 degrees', '270 degrees']

const QUANTIZE_DITHERS = [
  'none',
  'floyd-steinberg',
  'bayer-2',
  'bayer-4',
  'bayer-8',
  'bayer-16',
] as const
type Dither = (typeof QUANTIZE_DITHERS)[number]

type PixelTransform = (pixels: Pixels) => Pixels

const filters: Readonly<
  Record<string, (params: Params) => PixelTransform | undefined>
> = {
  invert: () => (pixels) => mapColorBytes(pixels, (v) => 255 - v),
  brightness: ({ factor }) =>
    nonNegative(factor)
      ? (pixels) => mapColorBytes(pixels, (v) => v * factor)
      : undefined,
  contrast: ({ factor }) =>
    nonNegative(factor)
      ? (pixels) => mapColorBytes(pixels, (v) => (v - 127.5) * factor + 127.5)
      : undefined,
  flip: ({ flip_method }) =>
    flip_method === 'x-axis: vertically' ||
    flip_method === 'y-axis: horizontally'
      ? (pixels) => flip(pixels, flip_method.startsWith('x'))
      : undefined,
  rotate: ({ rotation }) => {
    const turns = ROTATIONS.indexOf(String(rotation))
    return turns < 0 ? undefined : (pixels) => rotateClockwise(pixels, turns)
  },
  blur: ({ blur_radius, sigma }) =>
    positive(blur_radius) && positive(sigma)
      ? (pixels) => gaussianBlur(pixels, Math.round(blur_radius), sigma)
      : undefined,
  sharpen: ({ sharpen_radius, sigma, alpha }) =>
    positive(sharpen_radius) && positive(sigma) && isFiniteNumber(alpha)
      ? (pixels) => sharpen(pixels, Math.round(sharpen_radius), sigma, alpha)
      : undefined,
  quantize: ({ colors, dither }) =>
    positive(colors) && isDither(dither)
      ? (pixels) => quantize(pixels, Math.min(256, Math.round(colors)), dither)
      : undefined,
  crop: ({ x, y, width, height }) =>
    nonNegative(x) && nonNegative(y) && positive(width) && positive(height)
      ? (pixels) => crop(pixels, x, y, width, height)
      : undefined,
}

function transformFor(
  filter: string,
  params: Params,
): PixelTransform | undefined {
  return Object.hasOwn(filters, filter) ? filters[filter](params) : undefined
}

const approximateFilters = new Set(['quantize'])

/** Whether the client renders this filter with these params exactly as the backend does. */
export function rendersExactly(filter: string, params: Params): boolean {
  return (
    !approximateFilters.has(filter) &&
    transformFor(filter, params) !== undefined
  )
}

/** The filter applied as the backend node applies it, or undefined when the client cannot render it with these params. */
export function applyFilter(
  pixels: Pixels,
  filter: string,
  params: Params,
): Pixels | undefined {
  return transformFor(filter, params)?.(pixels)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function positive(value: unknown): value is number {
  return isFiniteNumber(value) && value > 0
}

function nonNegative(value: unknown): value is number {
  return isFiniteNumber(value) && value >= 0
}

function crop(
  pixels: Pixels,
  x: number,
  y: number,
  width: number,
  height: number,
): Pixels {
  const left = Math.min(Math.round(x), pixels.width - 1)
  const top = Math.min(Math.round(y), pixels.height - 1)
  const right = Math.min(left + Math.round(width), pixels.width)
  const bottom = Math.min(top + Math.round(height), pixels.height)
  const cropped = { width: right - left, height: bottom - top }
  const data = new Uint8ClampedArray(cropped.width * cropped.height * 4)
  for (let row = 0; row < cropped.height; row++) {
    const start = ((top + row) * pixels.width + left) * 4
    data.set(
      pixels.data.subarray(start, start + cropped.width * 4),
      row * cropped.width * 4,
    )
  }
  return { ...cropped, data }
}

function isDither(value: unknown): value is Dither {
  return QUANTIZE_DITHERS.some((dither) => dither === value)
}

function channelPlane({ width, height, data }: Pixels, c: number) {
  const plane = new Float64Array(width * height)
  for (let i = 0; i < plane.length; i++) plane[i] = data[i * 4 + c]
  return plane
}

function mapColorBytes(
  { width, height, data }: Pixels,
  map: (value: number) => number,
): Pixels {
  const mapped = new Uint8ClampedArray(data)
  for (let i = 0; i < mapped.length; i++)
    if (i % 4 !== 3) mapped[i] = map(mapped[i])
  return { width, height, data: mapped }
}

function remap(
  source: Pixels,
  width: number,
  height: number,
  sourceIndex: (x: number, y: number) => number,
): Pixels {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const from = sourceIndex(x, y) * 4
      const to = (y * width + x) * 4
      for (let byte = 0; byte < 4; byte++)
        data[to + byte] = source.data[from + byte]
    }
  return { width, height, data }
}

function flip(pixels: Pixels, vertically: boolean): Pixels {
  const { width, height } = pixels
  return remap(pixels, width, height, (x, y) =>
    vertically ? (height - 1 - y) * width + x : y * width + (width - 1 - x),
  )
}

function rotateClockwise(pixels: Pixels, turns: number): Pixels {
  const { width, height } = pixels
  if (turns === 1)
    return remap(pixels, height, width, (x, y) => (height - 1 - x) * width + y)
  if (turns === 2)
    return remap(
      pixels,
      width,
      height,
      (x, y) => (height - 1 - y) * width + (width - 1 - x),
    )
  if (turns === 3)
    return remap(pixels, height, width, (x, y) => x * width + (width - 1 - y))
  return pixels
}

function mapColorChannels(
  pixels: Pixels,
  map: (channel: Float64Array) => Float64Array,
): Pixels {
  const data = new Uint8ClampedArray(pixels.data)
  for (let c = 0; c < 3; c++) {
    const mapped = map(channelPlane(pixels, c))
    for (let i = 0; i < mapped.length; i++) data[i * 4 + c] = mapped[i]
  }
  return { width: pixels.width, height: pixels.height, data }
}

function gaussianWeights(radius: number, sigma: number): Float64Array {
  const size = radius * 2 + 1
  const weights = new Float64Array(size)
  for (let i = 0; i < size; i++) {
    const x = size === 1 ? 0 : -1 + (2 * i) / (size - 1)
    weights[i] = Math.exp(-(x * x) / (2 * sigma * sigma))
  }
  const total = weights.reduce((sum, w) => sum + w, 0)
  return weights.map((w) => w / total)
}

function reflect(index: number, length: number): number {
  if (length === 1) return 0
  const period = 2 * (length - 1)
  const wrapped = ((index % period) + period) % period
  return wrapped < length ? wrapped : period - wrapped
}

function convolveRows(
  plane: Float64Array,
  width: number,
  height: number,
  weights: Float64Array,
): Float64Array {
  const radius = (weights.length - 1) / 2
  const out = new Float64Array(plane.length)
  const padded = new Float64Array(width + radius * 2)
  const sources = Int32Array.from(padded, (_, i) => reflect(i - radius, width))
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let i = 0; i < padded.length; i++) padded[i] = plane[row + sources[i]]
    for (let x = 0; x < width; x++) {
      let sum = 0
      for (let k = 0; k < weights.length; k++) sum += weights[k] * padded[x + k]
      out[row + x] = sum
    }
  }
  return out
}

function convolveColumns(
  plane: Float64Array,
  width: number,
  height: number,
  weights: Float64Array,
): Float64Array {
  const radius = (weights.length - 1) / 2
  const out = new Float64Array(plane.length)
  for (let y = 0; y < height; y++) {
    const row = y * width
    for (let k = 0; k < weights.length; k++) {
      const weight = weights[k]
      const source = reflect(y + k - radius, height) * width
      for (let x = 0; x < width; x++) out[row + x] += weight * plane[source + x]
    }
  }
  return out
}

function blurPlane(
  plane: Float64Array,
  { width, height }: Pixels,
  weights: Float64Array,
): Float64Array {
  const rows = convolveRows(plane, width, height, weights)
  return convolveColumns(rows, width, height, weights)
}

function gaussianBlur(pixels: Pixels, radius: number, sigma: number): Pixels {
  const weights = gaussianWeights(radius, sigma)
  return mapColorChannels(pixels, (channel) =>
    blurPlane(channel, pixels, weights),
  )
}

function sharpen(
  pixels: Pixels,
  radius: number,
  sigma: number,
  alpha: number,
): Pixels {
  const weights = gaussianWeights(radius, sigma)
  const amount = alpha * 10
  return mapColorChannels(pixels, (channel) => {
    const blurred = blurPlane(channel, pixels, weights)
    return channel.map((v, i) => v * (1 + amount) - amount * blurred[i])
  })
}

type Rgb = readonly [number, number, number]

type ColorCount = readonly [Rgb, number]

interface ColorBox {
  readonly colors: readonly ColorCount[]
  readonly channel: number
  readonly range: number
}

function colorHistogram({ data }: Pixels): ColorCount[] {
  const counts = new Map<number, number>()
  for (let i = 0; i < data.length; i += 4) {
    const key = (data[i] << 16) | (data[i + 1] << 8) | data[i + 2]
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  return [...counts].map(([key, count]) => [
    [(key >> 16) & 255, (key >> 8) & 255, key & 255],
    count,
  ])
}

function channelRange(colors: readonly ColorCount[], channel: number): number {
  let min = Infinity
  let max = -Infinity
  for (const [rgb] of colors) {
    min = Math.min(min, rgb[channel])
    max = Math.max(max, rgb[channel])
  }
  return max - min
}

function boxAround(colors: readonly ColorCount[]): ColorBox {
  const widest = [0, 1, 2]
    .map((channel) => ({ channel, range: channelRange(colors, channel) }))
    .reduce((a, b) => (b.range > a.range ? b : a))
  return { colors, ...widest }
}

function sortByChannel(
  colors: readonly ColorCount[],
  channel: number,
): ColorCount[] {
  const byValue = Array.from({ length: 256 }, (): ColorCount[] => [])
  for (const color of colors) byValue[color[0][channel]].push(color)
  return byValue.flat()
}

function splitAtMedian({ colors, channel }: ColorBox): [ColorBox, ColorBox] {
  const sorted = sortByChannel(colors, channel)
  const half = sorted.reduce((sum, [, count]) => sum + count, 0) / 2
  let seen = 0
  let cut = 1
  for (; cut < sorted.length - 1; cut++) {
    seen += sorted[cut - 1][1]
    if (seen >= half) break
  }
  return [boxAround(sorted.slice(0, cut)), boxAround(sorted.slice(cut))]
}

function medianCutPalette(pixels: Pixels, size: number): Rgb[] {
  const boxes = [boxAround(colorHistogram(pixels))]
  while (boxes.length < size) {
    const splittable = boxes.filter(({ colors }) => colors.length > 1)
    if (!splittable.length) break
    const widest = splittable.reduce((a, b) => (b.range > a.range ? b : a))
    boxes.splice(boxes.indexOf(widest), 1, ...splitAtMedian(widest))
  }
  return boxes.map(({ colors }) => {
    const total = colors.reduce((sum, [, count]) => sum + count, 0)
    const mean = (c: number) =>
      Math.round(
        colors.reduce((sum, [rgb, count]) => sum + rgb[c] * count, 0) / total,
      )
    return [mean(0), mean(1), mean(2)]
  })
}

function nearestColor(
  palette: readonly Rgb[],
  r: number,
  g: number,
  b: number,
) {
  let best = palette[0]
  let bestDistance = Infinity
  for (const color of palette) {
    const distance =
      (color[0] - r) ** 2 + (color[1] - g) ** 2 + (color[2] - b) ** 2
    if (distance < bestDistance) {
      best = color
      bestDistance = distance
    }
  }
  return best
}

function bayerMatrix(order: number): number[][] {
  if (order === 1) return [[0]]
  const q = order * order
  const m = bayerMatrix(order / 2).map((row) => row.map((v) => v * q))
  const block = (offset: number) => m.map((row) => row.map((v) => v + offset))
  const [tl, tr, bl, br] = [-1.5, 0.5, 1.5, -0.5].map(block)
  return [
    ...tl.map((row, i) => [...row, ...tr[i]]),
    ...bl.map((row, i) => [...row, ...br[i]]),
  ].map((row) => row.map((v) => v / q))
}

function quantize(pixels: Pixels, colors: number, dither: Dither): Pixels {
  const palette = medianCutPalette(pixels, colors)
  const { width, height } = pixels
  const work = Float64Array.from(pixels.data)
  const data = new Uint8ClampedArray(pixels.data)
  const order = dither.startsWith('bayer') ? Number(dither.split('-')[1]) : 0
  const matrix = order ? bayerMatrix(order) : []
  const spread = (2 * 256) / palette.length
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      const offset = order ? spread * matrix[y % order][x % order] + 0.5 : 0
      const rgb = [0, 1, 2].map((c) =>
        order
          ? Math.trunc(Math.min(255, Math.max(0, work[i + c] + offset)))
          : work[i + c],
      )
      const color = nearestColor(palette, rgb[0], rgb[1], rgb[2])
      for (let c = 0; c < 3; c++) {
        data[i + c] = color[c]
        if (dither === 'floyd-steinberg')
          diffuseError(work, width, height, x, y, c, rgb[c] - color[c])
      }
    }
  }
  return { width, height, data }
}

function diffuseError(
  work: Float64Array,
  width: number,
  height: number,
  x: number,
  y: number,
  c: number,
  error: number,
) {
  const spread: readonly (readonly [number, number, number])[] = [
    [1, 0, 7 / 16],
    [-1, 1, 3 / 16],
    [0, 1, 5 / 16],
    [1, 1, 1 / 16],
  ]
  for (const [dx, dy, share] of spread) {
    const nx = x + dx
    const ny = y + dy
    if (nx >= 0 && nx < width && ny < height)
      work[(ny * width + nx) * 4 + c] += error * share
  }
}
