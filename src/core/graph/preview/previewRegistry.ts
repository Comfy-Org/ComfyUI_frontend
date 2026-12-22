/** A node output's preview as plain data: an image, or a recipe over one. */
export type PreviewValue =
  | { readonly kind: 'image'; readonly urls: readonly string[] }
  | {
      readonly kind: 'filter'
      readonly filter: string
      readonly source: PreviewValue
      readonly params: Readonly<Record<string, unknown>>
    }
  | {
      readonly kind: 'composite'
      readonly base: PreviewValue
      readonly overlay: PreviewValue
    }

/** What a preview function may read: its inputs' previews, its widget values, and images its widgets show. */
interface PreviewContext {
  input(name: string): PreviewValue | undefined
  widget(name: string): unknown
  widgetPreview(name: string): PreviewValue | undefined
}

/** Derives one output's preview purely from its node's inputs and widgets. */
export type PreviewFunction = (
  context: PreviewContext,
) => PreviewValue | undefined

function imageFilter(
  filter: string,
  paramNames: readonly string[],
  inputName = 'image',
): PreviewFunction {
  return ({ input, widget }) => {
    const source = input(inputName)
    if (!source) return undefined
    const params = Object.fromEntries(
      paramNames.map((name) => [name, widget(name)]),
    )
    if (Object.values(params).includes(undefined)) return undefined
    return { kind: 'filter', filter, source, params }
  }
}

const blurred = imageFilter('blur', ['blur_radius', 'sigma'])
const sharpened = imageFilter('sharpen', ['sharpen_radius', 'sigma', 'alpha'])

const previewFunctions: ReadonlyMap<
  string,
  Readonly<Record<string, PreviewFunction>>
> = new Map<string, Readonly<Record<string, PreviewFunction>>>([
  ['ImageInvert', { IMAGE: imageFilter('invert', []) }],
  ['ImageBlur', { IMAGE: blurred, blurred }],
  ['ImageSharpen', { IMAGE: sharpened, sharpened }],
  ['ImageQuantize', { IMAGE: imageFilter('quantize', ['colors', 'dither']) }],
  ['ImageAddNoise', { IMAGE: imageFilter('noise', ['seed', 'strength']) }],
  ['ImageFlip', { IMAGE: imageFilter('flip', ['flip_method']) }],
  ['ImageRotate', { IMAGE: imageFilter('rotate', ['rotation']) }],
  [
    'AdjustBrightness',
    { images: imageFilter('brightness', ['factor'], 'images') },
  ],
  ['AdjustContrast', { images: imageFilter('contrast', ['factor'], 'images') }],
  ['Painter', { IMAGE: paintedImage }],
  ['ImageCrop', { IMAGE: imageFilter('crop', ['x', 'y', 'width', 'height']) }],
  ['ImageCropV2', { IMAGE: croppedRegion }],
])

function croppedRegion(context: PreviewContext): PreviewValue | undefined {
  const region = context.widget('crop_region')
  if (!region || typeof region !== 'object') return undefined
  return imageFilter('crop', ['x', 'y', 'width', 'height'])({
    ...context,
    widget: (name): unknown => Reflect.get(region, name),
  })
}

function paintedImage({
  input,
  widgetPreview,
}: PreviewContext): PreviewValue | undefined {
  const base = input('image')
  const overlay = widgetPreview('mask')
  return base && overlay ? { kind: 'composite', base, overlay } : base
}

/** The registered preview function for a node type's named output slot. */
export function previewFunctionFor(
  nodeType: string,
  outputName: string,
): PreviewFunction | undefined {
  return previewFunctions.get(nodeType)?.[outputName]
}

/** The image a recipe starts from: a filter's source, or a composite's base. */
export function sourceImage(
  value: Exclude<PreviewValue, { kind: 'image' }>,
): PreviewValue {
  return value.kind === 'filter' ? value.source : value.base
}
