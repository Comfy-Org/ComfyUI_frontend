import type {
  ExtensionActivate,
  JsonValue,
  Point,
  WidgetBinding
} from '@/platform/extApi/types'

const SVG_NS = 'http://www.w3.org/2000/svg'
const DEFAULT_POINTS: readonly Point[] = [
  { x: 16, y: 80 },
  { x: 96, y: 24 },
  { x: 184, y: 72 }
]

function parsePoints(value: JsonValue | undefined): Point[] {
  if (!Array.isArray(value)) return [...DEFAULT_POINTS]
  const points: Point[] = []
  for (const item of value) {
    if (
      typeof item === 'object' &&
      item !== null &&
      !Array.isArray(item) &&
      typeof item.x === 'number' &&
      typeof item.y === 'number'
    ) {
      points.push({ x: Math.round(item.x), y: Math.round(item.y) })
    }
  }
  return points.length > 0 ? points : [...DEFAULT_POINTS]
}

function serializePoints(points: readonly Point[]): JsonValue {
  return points.map((pt) => ({ x: pt.x, y: pt.y }))
}

function renderSplineSvg(
  svg: SVGSVGElement,
  points: readonly Point[],
  accent: string
): void {
  svg.replaceChildren()
  const polyline = document.createElementNS(SVG_NS, 'polyline')
  polyline.setAttribute(
    'points',
    points.map((pt) => `${pt.x},${pt.y}`).join(' ')
  )
  polyline.setAttribute('fill', 'none')
  polyline.setAttribute('stroke', accent)
  polyline.setAttribute('stroke-width', '2')
  svg.append(polyline)

  for (const pt of points) {
    const circle = document.createElementNS(SVG_NS, 'circle')
    circle.setAttribute('cx', String(pt.x))
    circle.setAttribute('cy', String(pt.y))
    circle.setAttribute('r', '4')
    circle.setAttribute('fill', accent)
    svg.append(circle)
  }
}

function renderSplineWidget(
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.dataset.simulacrumWidget = 'SPLINE_COORDS'
  svg.setAttribute('viewBox', '0 0 200 100')
  svg.style.width = '100%'
  svg.style.height = '110px'
  svg.style.borderRadius = '6px'
  svg.style.border = `1px solid ${theme.border}`
  svg.style.background = theme.surface
  svg.style.cursor = 'crosshair'

  const redraw = (value: JsonValue | undefined) => {
    if (signal.aborted) return
    renderSplineSvg(svg, parsePoints(value), theme.accent)
  }

  svg.addEventListener('click', (event) => {
    const rect = svg.getBoundingClientRect()
    const x =
      rect.width > 0
        ? Math.round(((event.clientX - rect.left) / rect.width) * 200)
        : 100
    const y =
      rect.height > 0
        ? Math.round(((event.clientY - rect.top) / rect.height) * 100)
        : 50
    const next = [...parsePoints(binding.getValue()), { x, y }].slice(-8)
    binding.setValue(serializePoints(next))
  })

  redraw(binding.getValue())
  container.append(svg)

  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    svg.style.border = `1px solid ${theme.border}`
    svg.style.background = theme.surface
    redraw(binding.getValue())
  })
  signal.addEventListener(
    'abort',
    () => {
      stopChange()
      stopTheme()
      svg.remove()
    },
    { once: true }
  )
}

/** Simulacrum of ComfyUI-KJNodes built strictly on `@comfyorg/ext`. */
export const activateKjNodesSimulacrum: ExtensionActivate = (ctx) => {
  ctx.widgets.defineType('SPLINE_COORDS', {
    sizing: { minHeight: 118, grow: true },
    defaultValue: serializePoints(DEFAULT_POINTS),
    render: renderSplineWidget
  })

  ctx.menus.addAction({
    id: 'kj-align-row',
    target: 'selection',
    group: 'KJNodes',
    order: 10,
    label: 'Align Selected Horizontally',
    when: (menuCtx) => menuCtx.selectedNodeIds.length >= 2,
    run(menuCtx) {
      const nodes = menuCtx.selectedNodeIds
        .map((id) => menuCtx.doc.getNode(id))
        .filter((node): node is NonNullable<typeof node> => node !== undefined)
      if (nodes.length < 2) return
      const targetY = nodes[0].position.y
      menuCtx.doc.dispatch([
        {
          op: 'moveNodes',
          moves: nodes.map((node) => ({
            nodeId: node.id,
            position: { x: node.position.x, y: targetY }
          }))
        }
      ])
    }
  })

  ctx.menus.addAction({
    id: 'kj-tint-slate',
    target: 'node',
    group: 'KJNodes',
    order: 20,
    label: 'Tint Node Slate',
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      menuCtx.doc.dispatch([
        {
          op: 'setNodeFields',
          nodeId: menuCtx.nodeId,
          color: '#334155',
          bgColor: '#1e293b'
        }
      ])
      ctx.nodes.setStatus(menuCtx.doc.info.uid, menuCtx.nodeId, {
        level: 'info',
        text: 'KJNodes styled'
      })
    }
  })
}
