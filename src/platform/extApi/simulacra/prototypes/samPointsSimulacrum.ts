import type {
  DocumentReader,
  ExtensionActivate,
  JsonValue,
  NodeId,
  Point,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

const SVG_NS = 'http://www.w3.org/2000/svg'
const POSITIVE_COLOR = '#22c55e'
const NEGATIVE_COLOR = '#ef4444'
const FALLBACK_THEME: ThemeTokens = {
  surface: '#14171f',
  surfaceHover: '#1e2430',
  border: '#334155',
  text: '#f1f5f9',
  textMuted: '#94a3b8',
  accent: '#38bdf8'
}

interface SamPointsState {
  readonly positive: readonly Point[]
  readonly negative: readonly Point[]
}

interface CanvasOptions {
  readonly heightPx: number
  readonly theme: ThemeTokens
  readonly getState: () => SamPointsState
  readonly commitState: (next: SamPointsState) => void
  readonly onClose?: () => void
}

const EMPTY_STATE: SamPointsState = { positive: [], negative: [] }
const DEFAULT_STATE: SamPointsState = {
  positive: [{ x: 0.5, y: 0.45 }],
  negative: [{ x: 0.18, y: 0.82 }]
}

function clampUnit(value: number): number {
  const clamped = Math.max(0, Math.min(1, value))
  return Math.round(clamped * 10_000) / 10_000
}

function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parsePointList(raw: JsonValue | undefined): Point[] {
  if (!Array.isArray(raw)) return []
  const points: Point[] = []
  for (const item of raw) {
    if (!isJsonObject(item)) continue
    if (typeof item.x === 'number' && typeof item.y === 'number') {
      points.push({ x: clampUnit(item.x), y: clampUnit(item.y) })
    }
  }
  return points
}

function parsePointsState(value: JsonValue | undefined): SamPointsState {
  if (!isJsonObject(value)) return EMPTY_STATE
  return {
    positive: parsePointList(value.positive),
    negative: parsePointList(value.negative)
  }
}

function serializePointsState(state: SamPointsState): JsonValue {
  return {
    positive: state.positive.map((pt) => ({ x: pt.x, y: pt.y })),
    negative: state.negative.map((pt) => ({ x: pt.x, y: pt.y }))
  }
}

function toNormalizedPoint(svg: SVGSVGElement, event: MouseEvent): Point {
  const rect = svg.getBoundingClientRect()
  const rawX = rect.width > 0 ? (event.clientX - rect.left) / rect.width : 0.5
  const rawY = rect.height > 0 ? (event.clientY - rect.top) / rect.height : 0.5
  return { x: clampUnit(rawX), y: clampUnit(rawY) }
}

function appendGridGuides(svg: SVGSVGElement, borderColor: string): void {
  const lines: readonly (readonly [string, string, string, string])[] = [
    ['50', '0', '50', '100'],
    ['0', '50', '100', '50']
  ]
  for (const [x1, y1, x2, y2] of lines) {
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
  points: readonly Point[],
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

function createActionButton(
  label: string,
  action: string,
  theme: ThemeTokens
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.dataset.action = action
  button.textContent = label
  button.style.padding = '2px 8px'
  button.style.borderRadius = '4px'
  button.style.border = `1px solid ${theme.border}`
  button.style.background = theme.surfaceHover
  button.style.color = theme.text
  button.style.fontSize = '11px'
  button.style.cursor = 'pointer'
  return button
}

function mountPointCanvas(
  container: HTMLElement,
  opts: CanvasOptions,
  signal: AbortSignal
): { redraw: () => void; applyTheme: (next: ThemeTokens) => void } {
  let theme = opts.theme

  const root = document.createElement('div')
  root.dataset.simulacrumWidget = 'SAM_POINT_EDITOR'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.color = theme.text
  root.style.fontSize = '11px'

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 100 100')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.style.width = '100%'
  svg.style.height = `${opts.heightPx}px`
  svg.style.borderRadius = '6px'
  svg.style.border = `1px solid ${theme.border}`
  svg.style.background = theme.surface
  svg.style.cursor = 'crosshair'
  svg.style.display = 'block'

  const footer = document.createElement('div')
  footer.style.display = 'flex'
  footer.style.alignItems = 'center'
  footer.style.justifyContent = 'space-between'
  footer.style.gap = '6px'

  const summary = document.createElement('span')
  summary.dataset.role = 'summary'
  summary.style.color = theme.textMuted

  const actions = document.createElement('div')
  actions.style.display = 'flex'
  actions.style.gap = '6px'

  const clearBtn = createActionButton('Clear', 'clear', theme)
  actions.append(clearBtn)

  const buttons: HTMLButtonElement[] = [clearBtn]
  if (opts.onClose) {
    const onClose = opts.onClose
    const closeBtn = createActionButton('Done', 'close', theme)
    closeBtn.addEventListener('click', () => onClose(), { signal })
    buttons.push(closeBtn)
    actions.append(closeBtn)
  }

  footer.append(summary, actions)
  root.append(svg, footer)
  container.append(root)

  const redraw = () => {
    if (signal.aborted) return
    const state = opts.getState()
    drawPointsSvg(svg, state, theme)
    summary.textContent = `+${state.positive.length} / -${state.negative.length} pts`
  }

  const addPoint = (point: Point, isNegative: boolean) => {
    const current = opts.getState()
    const next: SamPointsState = isNegative
      ? { positive: current.positive, negative: [...current.negative, point] }
      : { positive: [...current.positive, point], negative: current.negative }
    opts.commitState(next)
    redraw()
  }

  svg.addEventListener(
    'click',
    (event) => {
      addPoint(toNormalizedPoint(svg, event), event.shiftKey)
    },
    { signal }
  )

  svg.addEventListener(
    'contextmenu',
    (event) => {
      event.preventDefault()
      addPoint(toNormalizedPoint(svg, event), true)
    },
    { signal }
  )

  clearBtn.addEventListener(
    'click',
    () => {
      opts.commitState(EMPTY_STATE)
      redraw()
    },
    { signal }
  )

  const applyTheme = (nextTheme: ThemeTokens) => {
    theme = nextTheme
    root.style.color = theme.text
    svg.style.border = `1px solid ${theme.border}`
    svg.style.background = theme.surface
    summary.style.color = theme.textMuted
    for (const btn of buttons) {
      btn.style.border = `1px solid ${theme.border}`
      btn.style.background = theme.surfaceHover
      btn.style.color = theme.text
    }
    redraw()
  }

  redraw()
  signal.addEventListener('abort', () => root.remove(), { once: true })
  return { redraw, applyTheme }
}

function renderSamPointsWidget(
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  const view = mountPointCanvas(
    container,
    {
      heightPx: 140,
      theme: binding.theme,
      getState: () => parsePointsState(binding.getValue()),
      commitState: (next) => {
        binding.setValue(serializePointsState(next))
      }
    },
    signal
  )

  const stopChange = binding.onChange(() => view.redraw())
  const stopTheme = binding.onThemeChange((nextTheme) =>
    view.applyTheme(nextTheme)
  )
  signal.addEventListener(
    'abort',
    () => {
      stopChange()
      stopTheme()
    },
    { once: true }
  )
}

function resolvePointsWidgetName(doc: DocumentReader, nodeId: NodeId): string {
  const node = doc.getNode(nodeId)
  const match = node?.widgets.find(
    (widget) => widget.type === 'SAM_POINT_EDITOR'
  )
  return match?.name ?? 'points_store'
}

/** Simulacrum of SAM / SAM2 interactive point-prompt canvas built on Proposal H (`@comfyorg/ext`). */
export const activateSamPointsSimulacrum: ExtensionActivate = (ctx) => {
  ctx.widgets.defineType('SAM_POINT_EDITOR', {
    sizing: { minHeight: 176, grow: true },
    interaction: { captureDrag: true, captureWheel: true },
    defaultValue: serializePointsState(DEFAULT_STATE),
    render: renderSamPointsWidget
  })

  ctx.present.forAllNodes((node) => {
    const ptsWidget = node.widgets.find((w) => w.type === 'SAM_POINT_EDITOR')
    if (!ptsWidget) return undefined
    const state = parsePointsState(ptsWidget.value)
    return {
      badges: [
        {
          id: 'sam-counts',
          text: `+${state.positive.length} / -${state.negative.length}`,
          tone: 'info',
          slot: 'header'
        }
      ]
    }
  })

  const openExpandedEditor = (doc: DocumentReader, targetNodeId: NodeId) => {
    const widgetName = resolvePointsWidgetName(doc, targetNodeId)
    const dialogHandle = ctx.ui.openDialog({
      key: `sam-point-editor:${doc.info.uid}:${targetNodeId}`,
      title: 'Expanded SAM Point Editor',
      render(el, dialogSignal) {
        const hint = document.createElement('div')
        hint.textContent =
          'Left-click: positive (green) · Right-click or Shift+click: negative (red)'
        hint.style.fontSize = '12px'
        hint.style.color = FALLBACK_THEME.textMuted
        hint.style.marginBottom = '8px'
        el.append(hint)

        const view = mountPointCanvas(
          el,
          {
            heightPx: 320,
            theme: FALLBACK_THEME,
            getState: () =>
              parsePointsState(doc.getWidgetValue(targetNodeId, widgetName)),
            commitState: (next) => {
              doc.edit((tx) => {
                tx.node(targetNodeId).widgets({
                  [widgetName]: serializePointsState(next)
                })
              })
              ctx.nodes.setStatus(doc.info.uid, targetNodeId, {
                level: 'info',
                text: `SAM points: +${next.positive.length} / -${next.negative.length}`
              })
            },
            onClose: () => dialogHandle.close()
          },
          dialogSignal
        )

        const stopCommit = doc.onCommit(() => view.redraw())
        dialogSignal.addEventListener(
          'abort',
          () => {
            stopCommit()
            hint.remove()
          },
          { once: true }
        )
      }
    })
  }

  ctx.rules.onNodeDoubleClick(({ doc, nodeId }) => {
    const node = doc.getNode(nodeId)
    if (!node?.widgets.some((w) => w.type === 'SAM_POINT_EDITOR')) return
    openExpandedEditor(doc, nodeId)
  })

  ctx.menus.addAction({
    id: 'sam-open-expanded-point-editor',
    target: 'node',
    group: 'SAM',
    order: 10,
    label: 'Open Expanded Point Editor',
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      openExpandedEditor(menuCtx.doc, menuCtx.nodeId)
    }
  })
}
