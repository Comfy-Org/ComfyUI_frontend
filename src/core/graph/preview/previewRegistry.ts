/** A node output's preview as plain data: an image, a recipe over one, or a widget value. */
export type PreviewValue =
  | { readonly kind: 'image'; readonly urls: readonly string[] }
  | { readonly kind: 'value'; readonly value: unknown }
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
  context: PreviewContext
) => PreviewValue | undefined

function imageFilter(
  filter: string,
  paramNames: readonly string[],
  inputName = 'image'
): PreviewFunction {
  return ({ input, widget }) => {
    const source = input(inputName)
    if (!source) return undefined
    const params = Object.fromEntries(
      paramNames.map((name) => [name, widget(name)])
    )
    if (Object.values(params).includes(undefined)) return undefined
    return { kind: 'filter', filter, source, params }
  }
}

function widgetAsValue(name: string): PreviewFunction {
  return ({ widget }) => {
    const value = widget(name)
    return value === undefined ? undefined : { kind: 'value', value }
  }
}

function customComboIndex({ widget }: PreviewContext): PreviewValue {
  const options: unknown[] = []
  for (let n = 1; widget(`option${n}`) !== undefined; n++)
    options.push(widget(`option${n}`))
  return { kind: 'value', value: options.indexOf(widget('choice')) }
}

function boundingBox({ widget }: PreviewContext): PreviewValue | undefined {
  const box = Object.fromEntries(
    ['x', 'y', 'width', 'height'].map((name) => [name, widget(name)])
  )
  return Object.values(box).every((value) => typeof value === 'number')
    ? { kind: 'value', value: box }
    : undefined
}

function rgbInt({ widget }: PreviewContext): PreviewValue | undefined {
  const color = widget('color')
  return typeof color === 'string' &&
    /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(color)
    ? { kind: 'value', value: Number.parseInt(color.slice(1, 7), 16) }
    : undefined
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
    { images: imageFilter('brightness', ['factor'], 'images') }
  ],
  ['AdjustContrast', { images: imageFilter('contrast', ['factor'], 'images') }],
  ['Painter', { IMAGE: paintedImage }],
  ['PrimitiveFloat', { FLOAT: widgetAsValue('value') }],
  ['PrimitiveInt', { INT: widgetAsValue('value') }],
  ['PrimitiveBoolean', { BOOLEAN: widgetAsValue('value') }],
  ['PrimitiveBoundingBox', { BOUNDING_BOX: boundingBox }],
  ['CustomCombo', { STRING: widgetAsValue('choice'), INDEX: customComboIndex }],
  ['ColorToRGBInt', { rgb_int: rgbInt }],
  ['ImageCrop', { IMAGE: imageFilter('crop', ['x', 'y', 'width', 'height']) }],
  ['ImageCropV2', { IMAGE: croppedRegion }]
])

function croppedRegion(context: PreviewContext): PreviewValue | undefined {
  const region = context.widget('crop_region')
  if (!region || typeof region !== 'object') return undefined
  return imageFilter('crop', ['x', 'y', 'width', 'height'])({
    ...context,
    widget: (name): unknown => Reflect.get(region, name)
  })
}

function paintedImage({
  input,
  widgetPreview
}: PreviewContext): PreviewValue | undefined {
  const base = input('image')
  const overlay = widgetPreview('mask')
  return base && overlay ? { kind: 'composite', base, overlay } : base
}

/** The registered preview function for a node type's named output slot. */
export function previewFunctionFor(
  nodeType: string,
  outputName: string
): PreviewFunction | undefined {
  return previewFunctions.get(nodeType)?.[outputName]
}

interface NamedWidget {
  readonly name: string
  readonly type: string
}

const numberSlotTypes = new Set(['INT', 'FLOAT'])

function widgetTypeOf(slotType: string): string {
  return numberSlotTypes.has(slotType)
    ? 'number'
    : slotType.toLowerCase().replaceAll('_', '')
}

function onlyWidget(
  widgets: readonly NamedWidget[],
  matches: (widget: NamedWidget) => boolean
): string | undefined {
  const matching = widgets.filter(matches)
  return matching.length === 1 ? matching[0].name : undefined
}

/** An unregistered output publishes the widget it is named after, else its only widget of the output's type, else the only widget of a single-output node. */
export function widgetOutputFunction(
  output: { readonly name: string; readonly type: string },
  widgets: readonly NamedWidget[],
  outputCount: number
): PreviewFunction | undefined {
  const name =
    widgets.find((widget) => widget.name === output.name)?.name ??
    onlyWidget(
      widgets,
      (widget) => widget.type === widgetTypeOf(output.type)
    ) ??
    (outputCount === 1 ? onlyWidget(widgets, () => true) : undefined)
  return name === undefined ? undefined : widgetAsValue(name)
}

/** The image a recipe starts from: a filter's source, or a composite's base. */
export function sourceImage(
  value: Extract<PreviewValue, { kind: 'filter' | 'composite' }>
): PreviewValue {
  return value.kind === 'filter' ? value.source : value.base
}
