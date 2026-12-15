import { PRIMITIVE_NODE_TYPE } from '@/constants/primitiveNodeConstants'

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

/** What a preview function may read: its inputs' previews, the values its inputs receive, images its widgets show, and which inputs of a group are linked. */
export interface PreviewContext {
  input(name: string): PreviewValue | undefined
  widget(name: string): unknown
  widgetPreview(name: string): PreviewValue | undefined
  linkedInputs(group: string): readonly string[]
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

function asValue(value: unknown): PreviewValue | undefined {
  return value === undefined ? undefined : { kind: 'value', value }
}

function textsOf(
  widget: PreviewContext['widget'],
  names: readonly string[]
): string[] | undefined {
  const texts = names.map((name) => widget(name))
  return texts.every((text) => typeof text === 'string') ? texts : undefined
}

function textFunction(
  names: readonly string[],
  compute: (texts: string[]) => unknown
): PreviewFunction {
  return ({ widget }) => {
    const texts = textsOf(widget, names)
    return texts && asValue(compute(texts))
  }
}

function caseAwareTexts(
  { widget }: PreviewContext,
  names: readonly string[]
): string[] | undefined {
  const caseSensitive = widget('case_sensitive')
  const texts = textsOf(widget, names)
  if (typeof caseSensitive !== 'boolean' || !texts) return undefined
  return caseSensitive ? texts : texts.map((text) => text.toLowerCase())
}

function capitalized(text: string): string {
  return text.slice(0, 1).toUpperCase() + text.slice(1).toLowerCase()
}

const caseConversions = new Map<string, (text: string) => string | undefined>([
  ['UPPERCASE', (text) => text.toUpperCase()],
  ['lowercase', (text) => text.toLowerCase()],
  [
    'Capitalize',
    (text) => (/\P{ASCII}/u.test(text) ? undefined : capitalized(text))
  ],
  [
    'Title Case',
    (text) =>
      /\P{ASCII}/u.test(text)
        ? undefined
        : text.replace(/[a-z]+/gi, capitalized)
  ]
])

function isPythonWhitespace(char: string): boolean {
  const code = char.charCodeAt(0)
  return (code >= 0x1c && code <= 0x1f) || /\p{White_Space}/u.test(char)
}

function trimText([text, mode]: string[]): string {
  let start = 0
  let end = text.length
  if (mode === 'Left' || mode === 'Both') {
    while (start < end && isPythonWhitespace(text[start])) start++
  }
  if (mode === 'Right' || mode === 'Both') {
    while (end > start && isPythonWhitespace(text[end - 1])) end--
  }
  return text.slice(start, end)
}

const comparisons = new Map<string, (a: string, b: string) => boolean>([
  ['Equal', (a, b) => a === b],
  ['Starts With', (a, b) => a.startsWith(b)],
  ['Ends With', (a, b) => a.endsWith(b)]
])

function substring({ widget }: PreviewContext): PreviewValue | undefined {
  const text = widget('string')
  const start = widget('start')
  const end = widget('end')
  return typeof text === 'string' &&
    typeof start === 'number' &&
    typeof end === 'number'
    ? asValue(Array.from(text).slice(start, end).join(''))
    : undefined
}

function containsText(context: PreviewContext): PreviewValue | undefined {
  const texts = caseAwareTexts(context, ['string', 'substring'])
  return texts && asValue(texts[0].includes(texts[1]))
}

function compareTexts(context: PreviewContext): PreviewValue | undefined {
  const mode = context.widget('mode')
  const compare = typeof mode === 'string' ? comparisons.get(mode) : undefined
  const texts = caseAwareTexts(context, ['string_a', 'string_b'])
  return compare && texts && asValue(compare(texts[0], texts[1]))
}

function pythonTruth(value: unknown): boolean | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return value !== 0
  if (typeof value === 'string') return value !== ''
  return undefined
}

function notValue({ widget }: PreviewContext): PreviewValue | undefined {
  const truth = pythonTruth(widget('value'))
  return truth === undefined ? undefined : asValue(!truth)
}

function shortCircuit(decisive: boolean): PreviewFunction {
  return ({ widget, linkedInputs }) => {
    const names = linkedInputs('values')
    if (!names.length) return undefined
    for (const name of names) {
      const truth = pythonTruth(widget(name))
      if (truth === undefined) return undefined
      if (truth === decisive) return asValue(decisive)
    }
    return asValue(!decisive)
  }
}

function switched({ input, widget }: PreviewContext): PreviewValue | undefined {
  const on = pythonTruth(widget('switch'))
  return on === undefined ? undefined : input(on ? 'on_true' : 'on_false')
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
  ['PrimitiveString', { STRING: widgetAsValue('value') }],
  ['PrimitiveStringMultiline', { STRING: widgetAsValue('value') }],
  ['CurveEditor', { curve: widgetAsValue('curve') }],
  ['PrimitiveBoundingBox', { BOUNDING_BOX: boundingBox }],
  ['CustomCombo', { STRING: widgetAsValue('choice'), INDEX: customComboIndex }],
  ['ColorToRGBInt', { rgb_int: rgbInt }],
  ['ImageCrop', { IMAGE: imageFilter('crop', ['x', 'y', 'width', 'height']) }],
  ['ImageCropV2', { IMAGE: croppedRegion }],
  [
    'StringConcatenate',
    {
      STRING: textFunction(
        ['string_a', 'string_b', 'delimiter'],
        ([a, b, delimiter]) => a + delimiter + b
      )
    }
  ],
  ['StringSubstring', { STRING: substring }],
  [
    'StringLength',
    { length: textFunction(['string'], ([text]) => Array.from(text).length) }
  ],
  [
    'CaseConverter',
    {
      STRING: textFunction(['string', 'mode'], ([text, mode]) => {
        const convert = caseConversions.get(mode)
        return convert ? convert(text) : text
      })
    }
  ],
  ['StringTrim', { STRING: textFunction(['string', 'mode'], trimText) }],
  [
    'StringReplace',
    {
      STRING: textFunction(
        ['string', 'find', 'replace'],
        ([text, find, replacement]) =>
          find
            ? text.replaceAll(find, () => replacement)
            : Array.from(text, (char) => replacement + char).join('') +
              replacement
      )
    }
  ],
  ['StringContains', { contains: containsText }],
  ['StringCompare', { BOOLEAN: compareTexts }],
  ['ComfyNotNode', { BOOLEAN: notValue }],
  ['ComfyAndNode', { BOOLEAN: shortCircuit(false) }],
  ['ComfyOrNode', { BOOLEAN: shortCircuit(true) }],
  ['ComfySwitchNode', { output: switched }]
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

const legacyPrimitiveValue = widgetAsValue('value')

/** The registered preview function for a node type's named output slot. */
export function previewFunctionFor(
  nodeType: string,
  outputName: string
): PreviewFunction | undefined {
  return nodeType === PRIMITIVE_NODE_TYPE
    ? legacyPrimitiveValue
    : previewFunctions.get(nodeType)?.[outputName]
}

/** The image a recipe starts from: a filter's source, or a composite's base. */
export function sourceImage(
  value: Extract<PreviewValue, { kind: 'filter' | 'composite' }>
): PreviewValue {
  return value.kind === 'filter' ? value.source : value.base
}
