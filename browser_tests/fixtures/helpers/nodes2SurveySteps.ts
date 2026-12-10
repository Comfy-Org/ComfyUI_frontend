import type { DecodedImage } from '@e2e/fixtures/helpers/decodedImage'
import type {
  ClientBox,
  ElapsedMs,
  ProbeOutcome,
  ProbeTarget
} from '@e2e/reporters/nodes2Acceptance/layout'

interface Viewport {
  width: number
  height: number
}

const PIXEL_TOLERANCE = 24

/** The screen area of `rect`, grown by `padding` on every side, that lies inside the viewport. */
export function viewportClip(
  rect: ClientBox,
  viewport: Viewport,
  padding = 0
): ClientBox | null {
  const x = Math.max(0, Math.floor(rect.x - padding))
  const y = Math.max(0, Math.floor(rect.y - padding))
  const width =
    Math.min(viewport.width, Math.ceil(rect.x + rect.width + padding)) - x
  const height =
    Math.min(viewport.height, Math.ceil(rect.y + rect.height + padding)) - y
  return width > 0 && height > 0 ? { x, y, width, height } : null
}

/** The area a probe compares before and after its click: the node itself, without the padding of the saved images. */
export const responseClip = (rect: ClientBox, viewport: Viewport) =>
  viewportClip(rect, viewport)

export function differingPixels(before: DecodedImage, after: DecodedImage) {
  if (before.rgba.length !== after.rgba.length)
    return before.width * before.height
  let count = 0
  for (let offset = 0; offset < before.rgba.length; offset += 4) {
    const delta =
      Math.abs(before.rgba[offset] - after.rgba[offset]) +
      Math.abs(before.rgba[offset + 1] - after.rgba[offset + 1]) +
      Math.abs(before.rgba[offset + 2] - after.rgba[offset + 2])
    if (delta > PIXEL_TOLERANCE) count++
  }
  return count
}

/** Runs one survey phase and adds its time to `elapsedMs`, even if it throws. */
export async function timed<T>(
  elapsedMs: ElapsedMs | undefined,
  phase: keyof ElapsedMs,
  run: () => Promise<T>
): Promise<T> {
  const started = performance.now()
  try {
    return await run()
  } finally {
    if (elapsedMs) elapsedMs[phase] += performance.now() - started
  }
}

export function unavailableProbe(
  target: ProbeTarget,
  reason: string
): ProbeOutcome {
  return {
    ...target,
    changed: [],
    popup: false,
    pixels: 0,
    unavailable: reason
  }
}

/**
 * Probes each target in turn; a probe that throws is unavailable and its error
 * joins `errors` when it happens, in order with the page errors there.
 */
export async function probeEachTarget(
  targets: ProbeTarget[],
  errors: string[],
  probe: (target: ProbeTarget, index: number) => Promise<ProbeOutcome>
): Promise<ProbeOutcome[]> {
  const probes: ProbeOutcome[] = []
  for (const [index, target] of targets.entries()) {
    try {
      probes.push(await probe(target, index))
    } catch (error) {
      const reason = String(error)
      errors.push(reason)
      probes.push(unavailableProbe(target, reason))
    }
  }
  return probes
}

/**
 * Surveys one node with page errors collected, and stops collecting only
 * once the node is removed: errors its teardown raises are its own, and the
 * next node starts collecting with no earlier node left on the page.
 */
export async function surveyUntilRemoved(
  errors: string[],
  startCollecting: () => () => void,
  survey: () => Promise<void>,
  removeNode: () => Promise<void>
) {
  const stopCollecting = startCollecting()
  try {
    try {
      await survey()
    } finally {
      await removeNode()
    }
  } catch (error) {
    errors.push(String(error))
  } finally {
    stopCollecting()
  }
}
