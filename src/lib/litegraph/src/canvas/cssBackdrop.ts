import type { LGraphCanvas } from '@comfyorg/graph-model/entityRegistry'
import type { PointTuple } from '@comfyorg/shared-frontend-utils/geometry'

import { backgroundImageOf } from '@/lib/litegraph/src/canvas/drawGraphBackground'

const GRID_MIN_SCALE = 0.5
const CLEAR_COLOUR_MAX_SCALE = 1.5
const ZOOM_FADE = 0.5

const BACKDROP_PROPERTIES = [
  'backgroundColor',
  'backgroundImage',
  'backgroundSize',
  'backgroundPosition',
  'backgroundRepeat',
  'imageRendering'
] as const

export type CssBackdropStyle = Record<
  (typeof BACKDROP_PROPERTIES)[number],
  string
>

const CLEARED_BACKDROP: CssBackdropStyle = {
  backgroundColor: '',
  backgroundImage: '',
  backgroundSize: '',
  backgroundPosition: '',
  backgroundRepeat: '',
  imageRendering: ''
}

interface BackdropView {
  image: string
  imageSize: readonly [number, number] | undefined
  clearColour: string
  scale: number
  offset: Readonly<PointTuple>
  editorAlpha: number
  zoomModifiesAlpha: boolean
}

function gridAlpha({
  scale,
  editorAlpha,
  zoomModifiesAlpha
}: Pick<BackdropView, 'scale' | 'editorAlpha' | 'zoomModifiesAlpha'>): number {
  return zoomModifiesAlpha ? (1 - ZOOM_FADE / scale) * editorAlpha : editorAlpha
}

const HEX_COLOUR = /^#(?:[\da-f]{3}|[\da-f]{6})$/i
const HEX_COLOUR_WITH_ALPHA = /^#(?:[\da-f]{3}f|[\da-f]{6}ff)$/i
const RGB_COLOUR =
  /^rgb\(\s*[\d.]+%?(?:\s*,\s*|\s+)[\d.]+%?(?:\s*,\s*|\s+)[\d.]+%?\s*\)$/i
const NAMED_COLOUR = /^[a-z]+$/i

/** Whether a CSS colour is certainly opaque: a veil of it can stand in for the canvas fading the grid into it. */
function isOpaqueColour(colour: string): boolean {
  const value = colour.trim()
  const lower = value.toLowerCase()
  if (lower === 'transparent' || lower === 'currentcolor') return false
  return (
    HEX_COLOUR.test(value) ||
    HEX_COLOUR_WITH_ALPHA.test(value) ||
    RGB_COLOUR.test(value) ||
    NAMED_COLOUR.test(value)
  )
}

/** A value quoted as a CSS string, with quotes, backslashes and line breaks escaped. */
function cssString(value: string): string {
  const escaped = value
    .replace(/["\\]/g, (character) => `\\${character}`)
    .replace(/[\n\r\f]/g, '\\a ')
  return `"${escaped}"`
}

function veilOver(colour: string, opacity: number): string {
  const percent = (Math.min(1, Math.max(0, opacity)) * 100).toFixed(1)
  const veil = `color-mix(in srgb, ${colour} ${percent}%, transparent)`
  return `linear-gradient(${veil}, ${veil})`
}

/**
 * The CSS background that paints the canvas backdrop (the clear colour and
 * the tiled grid image) the way {@link drawGraphBackground} fills it, so the
 * browser composites it instead of the canvas filling every pixel each frame.
 * Returns `undefined` when CSS cannot reproduce it: zoomed in past the scale
 * where the canvas stops filling the clear colour, a faded grid over a clear
 * colour that is not opaque, or a grid image that has not loaded yet.
 */
export function cssBackdropStyle(
  view: BackdropView
): CssBackdropStyle | undefined {
  const hasColour =
    Boolean(view.clearColour) && view.clearColour !== 'transparent'
  const backgroundColor = hasColour ? view.clearColour : ''
  if (view.scale >= CLEAR_COLOUR_MAX_SCALE) return undefined
  if (!view.image || view.scale <= GRID_MIN_SCALE) {
    return { ...CLEARED_BACKDROP, backgroundColor }
  }
  if (!isOpaqueColour(view.clearColour) || !view.imageSize) return undefined

  const [width, height] = view.imageSize
  const { scale, offset } = view
  const alpha = gridAlpha(view)
  const tile = `${(width * scale).toFixed(2)}px ${(height * scale).toFixed(2)}px`
  const position = `${(offset[0] * scale).toFixed(2)}px ${(offset[1] * scale).toFixed(2)}px`
  return {
    backgroundColor,
    backgroundImage: `${veilOver(view.clearColour, 1 - alpha)}, url(${cssString(view.image)})`,
    backgroundSize: `auto, ${tile}`,
    backgroundPosition: `0 0, ${position}`,
    backgroundRepeat: 'repeat',
    imageRendering: 'pixelated'
  }
}

/** Writes only the backdrop properties that changed since the last call. */
function applyCssBackdrop(
  element: HTMLElement,
  style: CssBackdropStyle,
  applied: WeakMap<HTMLElement, CssBackdropStyle>
): void {
  const last = applied.get(element) ?? CLEARED_BACKDROP
  for (const property of BACKDROP_PROPERTIES) {
    if (last[property] !== style[property])
      element.style[property] = style[property]
  }
  applied.set(element, style)
}

const appliedBackdrops = new WeakMap<HTMLElement, CssBackdropStyle>()

/**
 * Moves the canvas backdrop to the canvas element's CSS background when
 * `enabled` and CSS can reproduce it, and clears it otherwise.
 * @returns `true` when CSS paints the backdrop and the canvas must not.
 */
export function syncCanvasBackdrop(
  lgCanvas: LGraphCanvas,
  { enabled }: { enabled: boolean }
): boolean {
  const style =
    enabled &&
    lgCanvas.graph != null &&
    lgCanvas.clear_background &&
    !lgCanvas.onRenderBackground &&
    !lgCanvas.viewport
      ? cssBackdropStyle({
          image: lgCanvas.background_image,
          imageSize: loadedSize(lgCanvas),
          clearColour: lgCanvas.clear_background_color,
          scale: lgCanvas.ds.scale,
          offset: lgCanvas.ds.offset,
          editorAlpha: lgCanvas.editor_alpha,
          zoomModifiesAlpha: lgCanvas.zoom_modify_alpha
        })
      : undefined
  applyCssBackdrop(lgCanvas.canvas, style ?? CLEARED_BACKDROP, appliedBackdrops)
  return style !== undefined
}

function loadedSize(
  lgCanvas: LGraphCanvas
): readonly [number, number] | undefined {
  if (!lgCanvas.background_image) return undefined
  const image = backgroundImageOf(lgCanvas, lgCanvas.background_image)
  return image.naturalWidth > 0
    ? [image.naturalWidth, image.naturalHeight]
    : undefined
}
