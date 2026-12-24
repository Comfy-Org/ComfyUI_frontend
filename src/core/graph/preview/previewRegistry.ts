import { PRIMITIVE_NODE_TYPE } from '@/constants/primitiveNodeConstants'

type PreviewBlockReason =
  | 'formatSyntax'
  | 'formatValue'
  | 'regexPattern'
  | 'regexCaseFolding'
  | 'regexExtractMode'
  | 'regexReplacement'
  | 'invalidJson'
  | 'jsonValue'
  | 'unicodeCaseConversion'
  | 'pythonSerialization'
  | 'textLimit'

export type PreviewBlock = {
  readonly kind: 'requiresRun'
  readonly reason: PreviewBlockReason
}

/** A node output's preview as plain data: an image, a recipe over one, or a widget value. */
export type PreviewValue =
  | { readonly kind: 'image'; readonly urls: readonly string[] }
  | { readonly kind: 'value'; readonly value: unknown }
  | PreviewBlock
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
  widget(name: string, unlinkedDefault?: unknown): unknown
  widgetPreview(name: string): PreviewValue | undefined
  linkedInputs(group: string): readonly string[]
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
    ['x', 'y', 'width', 'height'].map((name) => [name, widget(name)]),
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

function requiresRun(reason: PreviewBlockReason): PreviewBlock {
  return { kind: 'requiresRun', reason }
}

const textPreviewLimit = 64 * 1024
const textLimit = requiresRun('textLimit')

function scalarText(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'boolean') return value ? 'True' : 'False'
}

function formatText({ widget }: PreviewContext): PreviewValue | undefined {
  const template = widget('f_string')
  if (typeof template !== 'string') return undefined
  let result = ''
  for (const match of template.matchAll(
    /([^{}]+)|([{}])\2|\{([a-z])\}|[{}]/g,
  )) {
    const part = formatPart(match, widget)
    if (typeof part !== 'string') return part
    if (result.length + part.length > textPreviewLimit) return textLimit
    result += part
  }
  return asValue(result)
}

function formatPart(
  match: RegExpMatchArray,
  widget: PreviewContext['widget'],
): string | PreviewBlock | undefined {
  const text = match.at(1) ?? match.at(2)
  if (text !== undefined) return text
  const name = match.at(3)
  if (!name) return requiresRun('formatSyntax')
  const value = widget(`values.${name}`, null)
  return value === undefined
    ? undefined
    : (scalarText(value) ?? requiresRun('formatValue'))
}

function* matchStarts(haystack: string, needle: string) {
  for (
    let index = haystack.indexOf(needle);
    index !== -1;
    index = haystack.indexOf(needle, index + needle.length)
  )
    yield index
}

function extractMatches(
  text: string,
  length: number,
  matches: Iterable<number>,
  mode: unknown,
): PreviewValue | undefined {
  if (mode === 'First Match') {
    for (const start of matches)
      return asValue(text.slice(start, start + length))
    return asValue('')
  }
  if (mode === undefined) return undefined
  if (mode !== 'All Matches') return requiresRun('regexExtractMode')
  const parts: string[] = []
  let size = 0
  for (const start of matches) {
    size += length + Number(parts.length > 0)
    if (size > textPreviewLimit) return textLimit
    parts.push(text.slice(start, start + length))
  }
  return asValue(parts.join('\n'))
}

function replaceMatches(
  text: string,
  length: number,
  matches: Iterable<number>,
  replacement: string,
  count = 0,
): PreviewValue | undefined {
  let result = ''
  let from = 0
  let replaced = 0
  for (const start of matches) {
    if (result.length + start - from + replacement.length > textPreviewLimit)
      return textLimit
    result += text.slice(from, start) + replacement
    from = start + length
    if (++replaced === count) break
  }
  return result.length + text.length - from > textPreviewLimit
    ? textLimit
    : asValue(result + text.slice(from))
}

function replaceText({ widget }: PreviewContext): PreviewValue | undefined {
  const texts = textsOf(widget, ['string', 'find', 'replace'])
  if (!texts) return undefined
  const [text, find, replacement] = texts
  if (find)
    return replaceMatches(
      text,
      find.length,
      matchStarts(text, find),
      replacement,
    )
  if (text.length > textPreviewLimit) return textLimit
  const points = Array.from(text)
  if (text.length + (points.length + 1) * replacement.length > textPreviewLimit)
    return textLimit
  return asValue(
    points.length
      ? replacement + points.join(replacement) + replacement
      : replacement,
  )
}

function replaceRegex(
  text: string,
  length: number,
  matches: Iterable<number>,
  widget: PreviewContext['widget'],
) {
  const replacement = widget('replace')
  const count = widget('count', 0)
  if (typeof count !== 'number' || replacement === undefined) return undefined
  if (typeof replacement !== 'string' || replacement.includes('\\'))
    return requiresRun('regexReplacement')
  return replaceMatches(text, length, matches, replacement, count)
}

function literalPattern(
  operation: 'match' | 'extract' | 'replace',
): PreviewFunction {
  return ({ widget }) => {
    const text = widget('string')
    const pattern = widget('regex_pattern')
    if (typeof text !== 'string' || typeof pattern !== 'string')
      return undefined
    if (Math.max(text.length, pattern.length) > textPreviewLimit)
      return textLimit
    if (!pattern || /[.*+?^${}()|[\]\\\uD800-\uDFFF]/u.test(pattern))
      return requiresRun('regexPattern')
    const ignoreCase = widget('case_insensitive', true)
    if (typeof ignoreCase !== 'boolean') return undefined
    if (ignoreCase && /\P{ASCII}/u.test(text + pattern))
      return requiresRun('regexCaseFolding')
    const haystack = ignoreCase ? text.toLowerCase() : text
    const needle = ignoreCase ? pattern.toLowerCase() : pattern
    if (operation === 'match') return asValue(haystack.includes(needle))
    const matches = matchStarts(haystack, needle)
    if (operation === 'extract') {
      return extractMatches(text, needle.length, matches, widget('mode'))
    }
    return replaceRegex(text, needle.length, matches, widget)
  }
}

function jsonObjectPrefix(text: string): string | undefined {
  let depth = 0
  for (const token of text.matchAll(/"(?:[^"\\]|\\[\s\S])*"|[{}]/g)) {
    if (token[0] === '{') depth++
    if (token[0] === '}' && --depth === 0) return text.slice(0, token.index + 1)
  }
}

function jsonText({ widget }: PreviewContext): PreviewValue | undefined {
  const text = widget('json_string')
  const key = widget('key')
  if (typeof text !== 'string' || typeof key !== 'string') return undefined
  const start = text.indexOf('{')
  if (start === -1) return asValue('')
  const object = jsonObjectPrefix(text.slice(start))
  if (object === undefined) return requiresRun('invalidJson')
  try {
    const parsed: unknown = JSON.parse(object)
    const value: unknown =
      parsed && typeof parsed === 'object' && Object.hasOwn(parsed, key)
        ? Reflect.get(parsed, key)
        : null
    return asValue(scalarText(value ?? '')) ?? requiresRun('jsonValue')
  } catch {
    return requiresRun('invalidJson')
  }
}

function textsOf(
  widget: PreviewContext['widget'],
  names: readonly string[],
): string[] | undefined {
  const texts = names.map((name) => widget(name))
  return texts.every((text) => typeof text === 'string') ? texts : undefined
}

function textFunction(
  names: readonly string[],
  compute: (texts: string[]) => unknown,
): PreviewFunction {
  return ({ widget }) => {
    const texts = textsOf(widget, names)
    return texts && asValue(compute(texts))
  }
}

function caseAwareTexts(
  { widget }: PreviewContext,
  names: readonly string[],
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
    (text) => (/\P{ASCII}/u.test(text) ? undefined : capitalized(text)),
  ],
  [
    'Title Case',
    (text) =>
      /\P{ASCII}/u.test(text)
        ? undefined
        : text.replace(/[a-z]+/gi, capitalized),
  ],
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
  ['Ends With', (a, b) => a.endsWith(b)],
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
    { images: imageFilter('brightness', ['factor'], 'images') },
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
        ([a, b, delimiter]) => a + delimiter + b,
      ),
    },
  ],
  ['StringFormat', { STRING: formatText }],
  ['StringSubstring', { STRING: substring }],
  [
    'StringLength',
    { length: textFunction(['string'], ([text]) => Array.from(text).length) },
  ],
  [
    'CaseConverter',
    {
      STRING: ({ widget }) => {
        const texts = textsOf(widget, ['string', 'mode'])
        if (!texts) return undefined
        const [text, mode] = texts
        const convert = caseConversions.get(mode)
        return (
          (convert ? asValue(convert(text)) : asValue(text)) ??
          requiresRun('unicodeCaseConversion')
        )
      },
    },
  ],
  ['StringTrim', { STRING: textFunction(['string', 'mode'], trimText) }],
  ['StringReplace', { STRING: replaceText }],
  ['StringContains', { contains: containsText }],
  ['StringCompare', { BOOLEAN: compareTexts }],
  ['RegexMatch', { matches: literalPattern('match') }],
  ['RegexExtract', { STRING: literalPattern('extract') }],
  ['RegexReplace', { STRING: literalPattern('replace') }],
  ['JsonExtractString', { STRING: jsonText }],
  [
    'ConvertDictionaryToString',
    { STRING: () => requiresRun('pythonSerialization') },
  ],
  [
    'ConvertArrayToString',
    { STRING: () => requiresRun('pythonSerialization') },
  ],
  ['ComfyNotNode', { BOOLEAN: notValue }],
  ['ComfyAndNode', { BOOLEAN: shortCircuit(false) }],
  ['ComfyOrNode', { BOOLEAN: shortCircuit(true) }],
  ['ComfySwitchNode', { output: switched }],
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

const legacyPrimitiveValue = widgetAsValue('value')

/** The registered preview function for a node type's named output slot. */
export function previewFunctionFor(
  nodeType: string,
  outputName: string,
): PreviewFunction | undefined {
  return nodeType === PRIMITIVE_NODE_TYPE
    ? legacyPrimitiveValue
    : previewFunctions.get(nodeType)?.[outputName]
}

/** The image a recipe starts from: a filter's source, or a composite's base. */
export function sourceImage(
  value: Extract<PreviewValue, { kind: 'filter' | 'composite' }>,
): PreviewValue {
  return value.kind === 'filter' ? value.source : value.base
}
