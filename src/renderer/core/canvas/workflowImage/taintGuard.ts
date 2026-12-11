type PaintStyle = CanvasRenderingContext2D['fillStyle']
type PaintProperty = 'fillStyle' | 'strokeStyle'

function findAccessor(target: object, property: PaintProperty) {
  for (
    let proto: object | null = Object.getPrototypeOf(target);
    proto;
    proto = Object.getPrototypeOf(proto)
  ) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, property)
    if (descriptor) return descriptor
  }
  return undefined
}

export interface TaintGuard {
  /** Number of distinct images, canvases or patterns left out of the output. */
  readonly omitted: number
}

/**
 * Drawing a cross-origin image (a cloud output served from storage, a custom
 * canvas background, a preview loaded without CORS) marks a canvas as tainted,
 * after which `toBlob` throws a SecurityError and the whole export fails.
 *
 * Probes each source on a throwaway canvas first and skips the ones that would
 * taint `ctx`, so the export always encodes and only those images are missing.
 */
export function guardAgainstTaint(ctx: CanvasRenderingContext2D): TaintGuard {
  const verdicts = new WeakMap<object, boolean>()
  let omitted = 0

  function isSafe(
    source: object,
    paint: (probe: CanvasRenderingContext2D) => void
  ) {
    const known = verdicts.get(source)
    if (known !== undefined) return known
    let safe = false
    const probe = document.createElement('canvas')
    probe.width = probe.height = 1
    const probeCtx = probe.getContext('2d')
    if (probeCtx) {
      try {
        paint(probeCtx)
        probeCtx.getImageData(0, 0, 1, 1)
        safe = true
      } catch {
        safe = false
      }
    }
    verdicts.set(source, safe)
    if (!safe) omitted++
    return safe
  }

  const sourceIsSafe = (source: CanvasImageSource) =>
    isSafe(source, (probe) => probe.drawImage(source, 0, 0, 1, 1))

  const drawImage = ctx.drawImage
  ctx.drawImage = ((...args: [CanvasImageSource, ...number[]]) => {
    if (sourceIsSafe(args[0])) Reflect.apply(drawImage, ctx, args)
  })

  const createPattern = ctx.createPattern.bind(ctx)
  ctx.createPattern = (source, repetition) =>
    sourceIsSafe(source) ? createPattern(source, repetition) : null

  for (const property of ['fillStyle', 'strokeStyle'] as PaintProperty[]) {
    const descriptor = findAccessor(ctx, property)
    if (!descriptor?.get || !descriptor.set) continue
    const { get, set } = descriptor
    Object.defineProperty(ctx, property, {
      configurable: true,
      get: () => get.call(ctx) as PaintStyle,
      set: (style: PaintStyle) => {
        const safe =
          typeof style !== 'object' ||
          isSafe(style, (probe) => {
            probe.fillStyle = style
            probe.fillRect(0, 0, 1, 1)
          })
        set.call(ctx, safe ? style : 'transparent')
      }
    })
  }

  return {
    get omitted() {
      return omitted
    }
  }
}
