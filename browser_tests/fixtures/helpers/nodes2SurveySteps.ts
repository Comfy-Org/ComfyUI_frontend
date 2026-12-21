import type { DecodedImage } from '@e2e/fixtures/helpers/decodedImage'
import type {
  ClientBox,
  ElapsedMs,
  NodeMeasure,
  ProbeOutcome,
  ProbeTarget,
  WidgetMeasure,
} from '@e2e/reporters/nodes2Acceptance/layout'
import {
  MIN_DRAWN_PIXELS,
  NODE_BODY,
} from '@e2e/reporters/nodes2Acceptance/layout'

const ROW_POINTS = [0.1, 0.3, 0.5, 0.7, 0.9] as const
const BODY_POINTS = [
  [0.2, 0.25],
  [0.5, 0.25],
  [0.8, 0.25],
  [0.2, 0.65],
  [0.5, 0.65],
  [0.8, 0.65],
] as const

/**
 * Where to click a node: the center of each control inside a DOM widget, so
 * both renderers press the same control whatever inset each gives the widget;
 * points along the row of any other custom widget; and points on a body the
 * node draws itself.
 */
export function probeTargets(
  measure: NodeMeasure,
  maxWidgets: number,
): ProbeTarget[] {
  const drawsOwnBody =
    (measure.drawing?.pixels ?? 0) >= MIN_DRAWN_PIXELS ||
    (measure.bodyInteractive &&
      measure.widgets.every((widget) => !widget.visible))
  const widgetTargets = measure.widgets
    .filter((widget) => widget.custom && widget.visible)
    .slice(0, maxWidgets)
    .flatMap((widget): ProbeTarget[] =>
      widget.controls
        ? widget.controls.slice(0, ROW_POINTS.length).map((control) => ({
            target: widget.name,
            control,
            x: 0.5,
            y: 0.5,
          }))
        : ROW_POINTS.map((x) => ({ target: widget.name, x, y: 0.5 })),
    )
  const bodyTargets = drawsOwnBody
    ? BODY_POINTS.map(([x, y]) => ({ target: NODE_BODY, x, y }))
    : []
  return [...widgetTargets, ...bodyTargets]
}

interface Viewport {
  width: number
  height: number
}

interface Point {
  x: number
  y: number
}

const contains = (rect: ClientBox, { x, y }: Point) =>
  x >= rect.x &&
  x <= rect.x + rect.width &&
  y >= rect.y &&
  y <= rect.y + rect.height

const clampInto = (rect: ClientBox, { x, y }: Point): Point => ({
  x: Math.min(Math.max(x, rect.x), rect.x + rect.width - 1),
  y: Math.min(Math.max(y, rect.y), rect.y + rect.height - 1),
})

/**
 * Where a body probe at `point` clicks, or null to skip it. Bare body is
 * clicked as is. A canvas-drawn widget is pressed on both renderers, aimed
 * into its hit area where Nodes 2.0 gives it one; `canvasDrawn` maps each
 * such widget to that hit area, or null on classic. Any other widget's row is
 * skipped.
 */
export function bodyClickPoint(
  widgets: readonly WidgetMeasure[],
  point: Point,
  canvasDrawn: Readonly<Record<string, ClientBox | null>>,
): Point | null {
  const row = widgets.find(
    ({ visible, rect }) => visible && rect !== null && contains(rect, point),
  )
  if (!row) return point
  if (!(row.name in canvasDrawn)) return null
  const hitArea = canvasDrawn[row.name]
  return hitArea ? clampInto(hitArea, point) : point
}

const PIXEL_TOLERANCE = 24

/** The screen area of `rect`, grown by `padding` on every side, that lies inside the viewport. */
export function viewportClip(
  rect: ClientBox,
  viewport: Viewport,
  padding = 0,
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
  run: () => Promise<T>,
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
  reason: string,
): ProbeOutcome {
  return {
    ...target,
    changed: [],
    popup: false,
    pixels: 0,
    unavailable: reason,
  }
}

/**
 * Probes each target in turn; a probe that throws is unavailable and its error
 * joins `errors` when it happens, in order with the page errors there.
 */
export async function probeEachTarget(
  targets: ProbeTarget[],
  errors: string[],
  probe: (target: ProbeTarget, index: number) => Promise<ProbeOutcome>,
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
  removeNode: () => Promise<void>,
) {
  const stopCollecting = startCollecting()
  try {
    const surveyed = await survey().then(
      () => true,
      (error: unknown) => {
        errors.push(String(error))
        return false
      },
    )
    await removeNode().catch((error: unknown) => {
      errors.push(
        surveyed
          ? String(error)
          : `Removal after the failure: ${String(error)}`,
      )
    })
  } finally {
    stopCollecting()
  }
}
