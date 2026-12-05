import { t } from '@/platform/extApiEcs/schema'
import {
  NodeMeta,
  WidgetMeta,
  Widgets,
  defineAction,
  defineExtension,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  EcsExtensionDefinition,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetRendererBinding,
  WidgetValue,
  WorldReader
} from '@/platform/extApiEcs/types'

interface SamPoint {
  readonly x: number
  readonly y: number
}

interface SamPointsState {
  readonly positive: readonly SamPoint[]
  readonly negative: readonly SamPoint[]
}

interface SetSamPointsPayload {
  readonly nodeId: string
  readonly widgetName: string
  readonly state: SamPointsState
}

interface ActivePointDrag {
  readonly pointerId: number
  readonly kind: 'positive' | 'negative'
  readonly index: number
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const SAM_WIDGET_TYPE = 'SAM_POINTS'
const POSITIVE_COLOR = '#22c55e'
const NEGATIVE_COLOR = '#ef4444'

const EMPTY_STATE: SamPointsState = { positive: [], negative: [] }
const DEFAULT_STATE: SamPointsState = {
  positive: [{ x: 0.5, y: 0.45 }],
  negative: [{ x: 0.18, y: 0.82 }]
}

const POINT_SCHEMA = t.object({
  x: t.number({ min: 0, max: 1 }),
  y: t.number({ min: 0, max: 1 })
})

const SET_SAM_POINTS_ACTION = defineAction<SetSamPointsPayload>(
  'sam:setPoints',
  {
    coalesce: true,
    schema: t.object({
      nodeId: t.string(),
      widgetName: t.string(),
      state: t.object({
        positive: t.array(POINT_SCHEMA),
        negative: t.array(POINT_SCHEMA)
      })
    })
  }
)

function clampUnit(value: number): number {
  const clamped = Math.max(0, Math.min(1, value))
  return Math.round(clamped * 10_000) / 10_000
}

function isJsonObject(
  value: WidgetValue
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parsePointList(raw: JsonValue | undefined): SamPoint[] {
  if (!Array.isArray(raw)) return []
  const points: SamPoint[] = []
  for (const item of raw) {
    if (!isJsonObject(item)) continue
    if (typeof item.x === 'number' && typeof item.y === 'number') {
      points.push({ x: clampUnit(item.x), y: clampUnit(item.y) })
    }
  }
  return points
}

function parsePointsState(value: WidgetValue): SamPointsState {
  if (!isJsonObject(value)) return EMPTY_STATE
  return {
    positive: parsePointList(value.positive),
    negative: parsePointList(value.negative)
  }
}

function serializePointsState(state: SamPointsState): JsonValue {
  return {
    positive: state.positive.map((pt) => ({
      x: clampUnit(pt.x),
      y: clampUnit(pt.y)
    })),
    negative: state.negative.map((pt) => ({
      x: clampUnit(pt.x),
      y: clampUnit(pt.y)
    }))
  }
}

function toNormalizedPoint(svg: SVGSVGElement, event: PointerEvent): SamPoint {
  const rect = svg.getBoundingClientRect()
  const rawX = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5
  const rawY = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5
  return { x: clampUnit(rawX), y: clampUnit(rawY) }
}

function replacePointInList(
  points: readonly SamPoint[],
  index: number,
  nextPoint: SamPoint
): readonly SamPoint[] {
  return points.map((pt, idx) => (idx === index ? nextPoint : pt))
}

function appendGridGuides(svg: SVGSVGElement, borderColor: string): void {
  const guides: readonly (readonly [string, string, string, string])[] = [
    ['50', '0', '50', '100'],
    ['0', '50', '100', '50']
  ]
  for (const [x1, y1, x2, y2] of guides) {
    const line = document.createElementNS(SVG_NS, 'line')
    line.setAttribute('x1', x1)
    line.setAttribute('y1', y1)
    line.setAttribute('x2', x2)
    line.setAttribute('y2', y2)
    line.setAttribute('stroke', borderColor)
    line.setAttribute('stroke-width', '0.6')
    line.setAttribute('stroke-dasharray', '2 2')
    svg.append(line)
  }
}

function appendMarkers(
  svg: SVGSVGElement,
  points: readonly SamPoint[],
  color: string,
  kind: 'positive' | 'negative'
): void {
  for (const pt of points) {
    const circle = document.createElementNS(SVG_NS, 'circle')
    circle.dataset.pointKind = kind
    circle.setAttribute('cx', String(pt.x * 100))
    circle.setAttribute('cy', String(pt.y * 100))
    circle.setAttribute('r', '3.5')
    circle.setAttribute('fill', color)
    circle.setAttribute('stroke', '#ffffff')
    circle.setAttribute('stroke-width', '0.9')
    svg.append(circle)
  }
}

function drawPointsSvg(
  svg: SVGSVGElement,
  state: SamPointsState,
  theme: ThemeTokens
): void {
  svg.replaceChildren()
  appendGridGuides(svg, theme.border)
  appendMarkers(svg, state.positive, POSITIVE_COLOR, 'positive')
  appendMarkers(svg, state.negative, NEGATIVE_COLOR, 'negative')
}

function applyCanvasTheme(
  root: HTMLElement,
  svg: SVGSVGElement,
  summary: HTMLElement,
  clearBtn: HTMLButtonElement,
  theme: ThemeTokens
): void {
  root.style.color = theme.text
  svg.style.border = `1px solid ${theme.border}`
  svg.style.background = theme.surface
  summary.style.color = theme.textMuted
  clearBtn.style.border = `1px solid ${theme.border}`
  clearBtn.style.background = theme.surfaceHover
  clearBtn.style.color = theme.text
}

function buildPointCanvasDom(theme: ThemeTokens) {
  const root = document.createElement('div')
  root.dataset.simulacrumWidget = SAM_WIDGET_TYPE
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.fontSize = '11px'

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.style.width = '100%'
  svg.style.height = '144px'
  svg.style.borderRadius = '6px'
  svg.style.cursor = 'crosshair'
  svg.style.display = 'block'
  svg.style.touchAction = 'none'

  const footer = document.createElement('div')
  footer.style.display = 'flex'
  footer.style.alignItems = 'center'
  footer.style.justifyContent = 'space-between'

  const summary = document.createElement('span')
  summary.dataset.role = 'summary'

  const clearBtn = document.createElement('button')
  clearBtn.type = 'button'
  clearBtn.dataset.action = 'clear'
  clearBtn.textContent = 'Clear'
  clearBtn.style.padding = '2px 8px'
  clearBtn.style.borderRadius = '4px'
  clearBtn.style.fontSize = '11px'
  clearBtn.style.cursor = 'pointer'

  footer.append(summary, clearBtn)
  root.append(svg, footer)
  applyCanvasTheme(root, svg, summary, clearBtn, theme)
  return { root, svg, summary, clearBtn }
}

function releasePointerSafe(svg: SVGSVGElement, pointerId: number): void {
  if (typeof svg.releasePointerCapture === 'function') {
    try {
      svg.releasePointerCapture(pointerId)
    } catch {
      // Ignore if pointer capture was not active.
    }
  }
}

function wirePointCanvasEvents(
  svg: SVGSVGElement,
  clearBtn: HTMLButtonElement,
  getState: () => SamPointsState,
  commit: (next: SamPointsState) => void,
  signal: AbortSignal
): void {
  let drag: ActivePointDrag | undefined

  svg.addEventListener(
    'pointerdown',
    (event) => {
      event.preventDefault()
      const kind: 'positive' | 'negative' =
        event.button === 2 || event.shiftKey ? 'negative' : 'positive'
      const point = toNormalizedPoint(svg, event)
      const current = getState()
      const next: SamPointsState =
        kind === 'negative'
          ? {
              positive: current.positive,
              negative: [...current.negative, point]
            }
          : {
              positive: [...current.positive, point],
              negative: current.negative
            }
      const index =
        kind === 'negative'
          ? next.negative.length - 1
          : next.positive.length - 1
      drag = { pointerId: event.pointerId, kind, index }
      if (typeof svg.setPointerCapture === 'function') {
        try {
          svg.setPointerCapture(event.pointerId)
        } catch {
          // Ignore synthetic events without active pointer.
        }
      }
      commit(next)
    },
    { signal }
  )

  svg.addEventListener(
    'pointermove',
    (event) => {
      if (!drag || drag.pointerId !== event.pointerId) return
      const point = toNormalizedPoint(svg, event)
      const current = getState()
      const next: SamPointsState =
        drag.kind === 'negative'
          ? {
              positive: current.positive,
              negative: replacePointInList(current.negative, drag.index, point)
            }
          : {
              positive: replacePointInList(current.positive, drag.index, point),
              negative: current.negative
            }
      commit(next)
    },
    { signal }
  )

  const finishDrag = (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    releasePointerSafe(svg, drag.pointerId)
    drag = undefined
  }

  svg.addEventListener('pointerup', finishDrag, { signal })
  svg.addEventListener('pointercancel', finishDrag, { signal })
  svg.addEventListener('contextmenu', (event) => event.preventDefault(), {
    signal
  })
  clearBtn.addEventListener('click', () => commit(EMPTY_STATE), { signal })
}

function renderSamPointsWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  let localState = parsePointsState(binding.getValue())
  const dom = buildPointCanvasDom(theme)

  const redraw = (state: SamPointsState) => {
    if (signal.aborted) return
    localState = state
    drawPointsSvg(dom.svg, state, theme)
    dom.summary.textContent = `+${state.positive.length} / -${state.negative.length} pts`
  }

  const commit = (next: SamPointsState) => {
    redraw(next)
    binding.dispatch(SET_SAM_POINTS_ACTION, {
      nodeId: binding.nodeId,
      widgetName: binding.widgetName,
      state: next
    })
  }

  wirePointCanvasEvents(dom.svg, dom.clearBtn, () => localState, commit, signal)
  redraw(localState)
  container.append(dom.root)

  const stopChange = binding.onChange((next) => redraw(parsePointsState(next)))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    applyCanvasTheme(dom.root, dom.svg, dom.summary, dom.clearBtn, theme)
    redraw(localState)
  })
  signal.addEventListener(
    'abort',
    () => {
      stopChange()
      stopTheme()
      dom.root.remove()
    },
    { once: true }
  )
}

function findSamPointsWidgetName(
  world: WorldReader,
  nodeId: NodeId
): string | undefined {
  const meta = world.get(nodeId, WidgetMeta)
  const typed = meta?.widgets.find((w) => w.type === SAM_WIDGET_TYPE)
  if (typed) return typed.name
  const nodeType = world.get(nodeId, NodeMeta)?.type
  const widgets = world.get(nodeId, Widgets)
  if (widgets && 'sam_points' in widgets) return 'sam_points'
  if (widgets && 'points_store' in widgets) return 'points_store'
  if (nodeType === 'SAMPointsEditor') return 'sam_points'
  return undefined
}

/** Simulacrum of SAM / SAM2 interactive point-prompt editor translated to Proposal D (`@comfyorg/ext-ecs`). */
export const samPointsEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/sam-points',
  version: '1.0.0',
  actions: [SET_SAM_POINTS_ACTION],
  systems: {
    present: [
      {
        id: 'sam-points-presentation',
        run(ctx) {
          for (const nodeId of ctx.query()) {
            const widgetName = findSamPointsWidgetName(ctx, nodeId)
            if (!widgetName) continue
            const state = parsePointsState(
              ctx.get(nodeId, Widgets)?.[widgetName]
            )
            ctx.setNodeUI(nodeId, {
              minSize: [280, 260],
              hideOutputImages: true
            })
            ctx.setBadge(nodeId, 'sam-counts', {
              text: `+${state.positive.length} / -${state.negative.length}`,
              tone: 'info',
              slot: 'header',
              tooltip: 'Positive / negative SAM point prompts'
            })
          }
        }
      }
    ]
  },
  observers: [
    observe('action', SET_SAM_POINTS_ACTION, (ctx) => {
      const nodeId = ctx.payload.nodeId as NodeId
      const widgetName = ctx.payload.widgetName
      ctx.cmd.setWidgets(
        nodeId,
        { [widgetName]: serializePointsState(ctx.payload.state) },
        { coalesceKey: `sam-points:${nodeId}:${widgetName}` }
      )
    })
  ],
  menus: [
    {
      target: 'node',
      items: [
        {
          id: 'sam-clear-points',
          label: 'Clear SAM Points',
          group: 'SAM',
          order: 10,
          when: (menuCtx) =>
            menuCtx.nodeId !== undefined &&
            findSamPointsWidgetName(menuCtx.world, menuCtx.nodeId) !==
              undefined,
          run(menuCtx) {
            if (!menuCtx.nodeId) return
            const widgetName = findSamPointsWidgetName(
              menuCtx.world,
              menuCtx.nodeId
            )
            if (!widgetName) return
            menuCtx.cmd.setWidgets(menuCtx.nodeId, {
              [widgetName]: serializePointsState(EMPTY_STATE)
            })
          }
        }
      ]
    }
  ],
  widgetRenderers: [
    {
      id: 'sam-points-renderer',
      widgetType: SAM_WIDGET_TYPE,
      sizing: { minHeight: 180, grow: true },
      interaction: { captureDrag: true, captureWheel: true },
      defaultValue: serializePointsState(DEFAULT_STATE),
      render: renderSamPointsWidget
    }
  ]
})
