import type { RunMode } from '@e2e/reporters/nodes2Acceptance/runMode'

export interface ClientBox {
  x: number
  y: number
  width: number
  height: number
}

export interface WidgetMeasure {
  name: string
  type: string
  custom: boolean
  shownInOwner: boolean
  coveredBy: string | null
  visible: boolean
  reachable: boolean | null
  rect: ClientBox | null
  clippedPixels: number
  controls?: string[]
}

export interface HookDrawing {
  pixels: number
  distinctPixels: number
  colors: number[]
  samples?: { x: number; y: number; color: number }[]
  box: ClientBox
  nodeSize: { width: number; height: number }
}

export interface NodeMeasure {
  rendered: boolean
  rect: ClientBox | null
  widgets: WidgetMeasure[]
  overflow: number
  drawing: HookDrawing | null
  drawingFound: number | null
  drawCalls: number | null
  bodyInteractive: boolean
  errors: string[]
  image: string | null
  settleCapped?: string[]
  elapsedMs?: ElapsedMs
}

/**
 * Milliseconds per survey phase. Create and settle add up every placement of
 * the node, so they overlap probes, which times the whole probe loop.
 */
export interface ElapsedMs {
  create: number
  settle: number
  measure: number
  probes: number
}

export const NODE_BODY = '(node body)'
export const BODY_POINT_SKIPPED =
  'Body point is occupied by a widget; click intentionally skipped'
const SETTLE_CAPPED = 'settle capped'
const NODE_DRAWING = '(node drawing)'

export interface ProbeTarget {
  target: string
  control?: string
  x: number
  y: number
}

const samePoint = (a: ProbeTarget, b: ProbeTarget) =>
  a.target === b.target && a.control === b.control && a.x === b.x && a.y === b.y

export interface ProbeOutcome extends ProbeTarget {
  changed: string[]
  transitions?: Record<string, { before: string | null; after: string | null }>
  unavailable?: string
  popup: boolean
  popups?: string[]
  popupImage?: string
  pixels: number
}

export interface SurveyedNode {
  type: string
  nodes2Type?: string
  reasons?: string[]
  cloudUsers?: number
  classic: NodeMeasure
  nodes2: NodeMeasure
  probes: { classic: ProbeOutcome[]; nodes2: ProbeOutcome[] }
}

export const surveyedTypeLabel = ({ type, nodes2Type }: SurveyedNode) =>
  nodes2Type ? `${type} (Nodes 2.0: ${nodes2Type})` : type

export interface LayoutData {
  pack: string
  commit: string
  mode?: RunMode
  finishedAt: string
  typeCount?: number
  nodes: SurveyedNode[]
}

export type LayoutFinding =
  | { kind: 'notRendered' }
  | { kind: 'classicUnavailable'; detail: string }
  | { kind: 'comparisonUnavailable'; widget: string; detail: string }
  | { kind: 'tooBig' | 'tooSmall'; detail: string }
  | { kind: 'hidden'; widget: string }
  | { kind: 'covered'; widget: string; by: string | null }
  | { kind: 'clipped'; widget: string; pixels: number }
  | { kind: 'overflow'; pixels: number }
  | { kind: 'drawingMissing'; pixels: number; found: number }
  | { kind: 'error'; message: string }
  | { kind: 'noResponse' | 'differentResponse'; widget: string; detail: string }

const GROWTH_RATIO = 1.5
const SHRINK_RATIO = 0.8
const MIN_GROWTH_PX = 40
const MIN_SHRINK_PX = 20
const MIN_CLIPPED_PIXELS = 25
const MIN_OVERFLOW_PX = 4
const MIN_FOUND_SHARE = 0.3
const MIN_VISUAL_RESPONSE_PIXELS = 20
export const MIN_DRAWN_PIXELS = 50

function axisFinding(
  axis: 'height' | 'width',
  classic: number,
  nodes2: number,
): LayoutFinding | null {
  const detail = `${axis} ${Math.round(classic)} → ${Math.round(nodes2)} px`
  if (nodes2 > classic * GROWTH_RATIO && nodes2 - classic > MIN_GROWTH_PX)
    return { kind: 'tooBig', detail }
  if (nodes2 < classic * SHRINK_RATIO && classic - nodes2 > MIN_SHRINK_PX)
    return { kind: 'tooSmall', detail }
  return null
}

function sizeFindings(classic: ClientBox, nodes2: ClientBox): LayoutFinding[] {
  return [
    axisFinding('height', classic.height, nodes2.height),
    axisFinding('width', classic.width, nodes2.width),
  ].filter((finding) => finding !== null)
}

function widgetFindings(
  classic: WidgetMeasure[],
  nodes2: WidgetMeasure[],
): LayoutFinding[] {
  return classic
    .filter((widget) => widget.visible && !widget.shownInOwner)
    .flatMap((widget): LayoutFinding[] => {
      const match = nodes2.find((other) => other.name === widget.name)
      if (!match?.visible) return [{ kind: 'hidden', widget: widget.name }]
      const findings: LayoutFinding[] = []
      if (match.reachable === false)
        findings.push({
          kind: 'covered',
          widget: widget.name,
          by: match.coveredBy,
        })
      if (match.clippedPixels >= MIN_CLIPPED_PIXELS)
        findings.push({
          kind: 'clipped',
          widget: widget.name,
          pixels: match.clippedPixels,
        })
      return findings
    })
}

function responded(outcome: ProbeOutcome) {
  return (
    outcome.changed.length > 0 ||
    outcome.popup ||
    outcome.pixels >= MIN_VISUAL_RESPONSE_PIXELS
  )
}

function describeResponse(outcome: ProbeOutcome) {
  const parts = [
    ...outcome.changed.map((key) => {
      const transition = outcome.transitions?.[key]
      return transition
        ? `${key}: ${transition.before} → ${transition.after}`
        : key
    }),
    ...(outcome.popup
      ? [
          outcome.popups?.length
            ? `opened a popup (${outcome.popups.join('; ')})`
            : 'opened a popup',
        ]
      : []),
    ...(outcome.pixels >= MIN_VISUAL_RESPONSE_PIXELS
      ? [`${outcome.pixels} px repainted`]
      : []),
  ]
  return parts.length ? parts.join(', ') : 'nothing'
}

const percent = (fraction: number) => `${Math.round(fraction * 100)}%`

function clickPosition(target: ProbeTarget) {
  if (target.control) return `click on ${target.control}`
  return target.target === NODE_BODY
    ? `click at ${percent(target.x)} across, ${percent(target.y)} down`
    : `click at ${percent(target.x)} of the row`
}

function probeFindings(probes: SurveyedNode['probes']): LayoutFinding[] {
  return probes.classic.flatMap((classic): LayoutFinding[] => {
    if (classic.unavailable === BODY_POINT_SKIPPED) return []
    if (classic.unavailable)
      return [
        {
          kind: 'comparisonUnavailable',
          widget: classic.target,
          detail: `classic: ${classic.unavailable}`,
        },
      ]
    if (!responded(classic)) return []
    const nodes2 = probes.nodes2.find((other) => samePoint(other, classic))
    const where = clickPosition(classic)
    if (!nodes2 || nodes2.unavailable)
      return [
        {
          kind: 'comparisonUnavailable',
          widget: classic.target,
          detail: `${where}: Nodes 2.0 ${nodes2?.unavailable ?? 'has no recorded probe'}`,
        },
      ]
    if (!responded(nodes2))
      return [
        {
          kind: 'noResponse',
          widget: classic.target,
          detail: `${where}: classic ${describeResponse(classic)}; Nodes 2.0 nothing`,
        },
      ]
    const sameChanges =
      JSON.stringify(
        classic.changed
          .toSorted()
          .map((key) => [key, classic.transitions?.[key]]),
      ) ===
        JSON.stringify(
          nodes2.changed
            .toSorted()
            .map((key) => [key, nodes2.transitions?.[key]]),
        ) && classic.popup === nodes2.popup
    return sameChanges
      ? []
      : [
          {
            kind: 'differentResponse',
            widget: classic.target,
            detail: `${where}: classic ${describeResponse(classic)}; Nodes 2.0 ${describeResponse(nodes2)}`,
          },
        ]
  })
}

function drawingFindings(
  drawing: HookDrawing | null,
  nodes2: NodeMeasure,
): LayoutFinding[] {
  if (!drawing || drawing.distinctPixels < MIN_DRAWN_PIXELS) return []
  if (nodes2.drawCalls !== 0) return []
  if (nodes2.drawingFound === null)
    return [
      {
        kind: 'comparisonUnavailable',
        widget: NODE_DRAWING,
        detail: 'Spatial drawing evidence unavailable; rerun collection',
      },
    ]
  const found = nodes2.drawingFound
  return found < drawing.distinctPixels * MIN_FOUND_SHARE
    ? [{ kind: 'drawingMissing', pixels: drawing.distinctPixels, found }]
    : []
}

export function couldDetect(
  kind: LayoutFinding['kind'],
  node: SurveyedNode,
): boolean {
  const { classic, nodes2, probes } = node
  if (!classic.rendered || !classic.rect) return false
  if (!nodes2.rendered || !nodes2.rect) return false
  if (classic.settleCapped?.length || nodes2.settleCapped?.length) return false
  switch (kind) {
    case 'drawingMissing':
      return (
        nodes2.drawCalls === null ||
        ((classic.drawing?.distinctPixels ?? 0) >= MIN_DRAWN_PIXELS &&
          (nodes2.drawCalls !== 0 || nodes2.drawingFound !== null))
      )
    case 'noResponse':
    case 'differentResponse':
      return (
        probes.classic.some(
          (outcome) => !outcome.unavailable && responded(outcome),
        ) &&
        probes.classic.every(
          (outcome) =>
            outcome.unavailable === BODY_POINT_SKIPPED ||
            (!outcome.unavailable &&
              (!responded(outcome) ||
                probes.nodes2.some(
                  (other) => samePoint(other, outcome) && !other.unavailable,
                ))),
        )
      )
    default:
      return true
  }
}

function settleFindings({ classic, nodes2 }: SurveyedNode): LayoutFinding[] {
  return (
    [
      ['classic', classic],
      ['Nodes 2.0', nodes2],
    ] as const
  ).flatMap(([renderer, { settleCapped }]): LayoutFinding[] =>
    settleCapped?.length
      ? [
          {
            kind: 'comparisonUnavailable',
            widget: SETTLE_CAPPED,
            detail: `${renderer} measured with requests still open: ${settleCapped.join(', ')}`,
          },
        ]
      : [],
  )
}

const WHOLE_NODE_TARGETS = new Set([SETTLE_CAPPED, NODE_DRAWING])

export const isWholeNodeGap = (finding: LayoutFinding) =>
  finding.kind === 'classicUnavailable' ||
  (finding.kind === 'comparisonUnavailable' &&
    WHOLE_NODE_TARGETS.has(finding.widget))

export const layoutFindings = (node: SurveyedNode): LayoutFinding[] => [
  ...comparisonFindings(node),
  ...settleFindings(node),
]

function comparisonFindings(node: SurveyedNode): LayoutFinding[] {
  const { classic, nodes2 } = node
  if (!classic.rendered || !classic.rect)
    return [
      {
        kind: 'classicUnavailable',
        detail:
          classic.errors.join('; ') ||
          'Classic did not render; no comparison was possible',
      },
    ]
  if (!nodes2.rendered || !nodes2.rect) return [{ kind: 'notRendered' }]
  const newErrors = nodes2.errors.filter(
    (message) => !classic.errors.includes(message),
  )
  return [
    ...sizeFindings(classic.rect, nodes2.rect),
    ...widgetFindings(classic.widgets, nodes2.widgets),
    ...(nodes2.overflow >= MIN_OVERFLOW_PX
      ? [{ kind: 'overflow' as const, pixels: nodes2.overflow }]
      : []),
    ...drawingFindings(classic.drawing, nodes2),
    ...newErrors.map((message) => ({ kind: 'error' as const, message })),
    ...probeFindings(node.probes),
  ]
}

const FINDING_LABELS: Record<LayoutFinding['kind'], string> = {
  notRendered: 'Not rendered',
  classicUnavailable: 'Classic control unavailable',
  comparisonUnavailable: 'Comparison unavailable',
  tooBig: 'Too big',
  tooSmall: 'Too small',
  hidden: 'Control hidden',
  covered: 'Control covered',
  clipped: 'Drawing clipped',
  overflow: 'Content cut off',
  drawingMissing: 'Node drawing missing',
  error: 'Error',
  noResponse: 'Control does nothing',
  differentResponse: 'Control behaves differently',
}

export function findingText(finding: LayoutFinding) {
  const label = FINDING_LABELS[finding.kind]
  switch (finding.kind) {
    case 'notRendered':
      return label
    case 'tooBig':
    case 'tooSmall':
    case 'classicUnavailable':
      return `${label}: ${finding.detail}`
    case 'hidden':
      return `${label}: ${finding.widget}`
    case 'covered':
      return `${label}: ${finding.widget}${finding.by ? `, under ${finding.by}` : ''}`
    case 'clipped':
      return `${label}: ${finding.widget} (${finding.pixels} px outside its row)`
    case 'overflow':
      return `${label}: ${finding.pixels} px`
    case 'drawingMissing':
      return `${label}: on classic the pack's node draw hook adds ${finding.pixels} distinct-color px; Nodes 2.0 does not call the hook and spatially matches ${finding.found} of those px`
    case 'error':
      return `${label}: ${finding.message}`
    case 'noResponse':
    case 'differentResponse':
    case 'comparisonUnavailable':
      return `${label}: ${finding.widget}, ${finding.detail}`
  }
}
