/** A node output's preview as plain data: an image, or a recipe over one. */
export type PreviewValue =
  | { readonly kind: 'image'; readonly urls: readonly string[] }
  | {
      readonly kind: 'filter'
      readonly filter: string
      readonly source: PreviewValue
      readonly params: Readonly<Record<string, unknown>>
    }

/** What a preview function may read: its inputs' previews and its widget values. */
interface PreviewContext {
  input(name: string): PreviewValue | undefined
  widget(name: string): unknown
}

/** Derives one output's preview purely from its node's inputs and widgets. */
export type PreviewFunction = (
  context: PreviewContext
) => PreviewValue | undefined

function imageFilter(
  filter: string,
  paramNames: readonly string[]
): PreviewFunction {
  return ({ input, widget }) => {
    const source = input('image')
    if (!source) return undefined
    const params = Object.fromEntries(
      paramNames.map((name) => [name, widget(name)])
    )
    return { kind: 'filter', filter, source, params }
  }
}

const previewFunctions: ReadonlyMap<
  string,
  Readonly<Record<string, PreviewFunction>>
> = new Map([
  ['ImageInvert', { IMAGE: imageFilter('invert', []) }],
  ['ImageBlur', { IMAGE: imageFilter('blur', ['blur_radius', 'sigma']) }],
  [
    'ImageSharpen',
    { IMAGE: imageFilter('sharpen', ['sharpen_radius', 'sigma', 'alpha']) }
  ],
  ['ImageQuantize', { IMAGE: imageFilter('quantize', ['colors', 'dither']) }],
  ['ImageAddNoise', { IMAGE: imageFilter('noise', ['seed', 'strength']) }]
])

/** The registered preview function for a node type's named output slot. */
export function previewFunctionFor(
  nodeType: string,
  outputName: string
): PreviewFunction | undefined {
  return previewFunctions.get(nodeType)?.[outputName]
}

/** Image URLs that stand in for a preview; a filter shows its unfiltered source. */
export function previewImageUrls(
  value: PreviewValue | undefined
): readonly string[] | undefined {
  if (!value) return undefined
  return value.kind === 'image' ? value.urls : previewImageUrls(value.source)
}
