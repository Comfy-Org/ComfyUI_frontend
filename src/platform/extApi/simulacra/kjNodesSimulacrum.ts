import { t } from '@/platform/extApi/schema'
import { defineCommand, defineComponent } from '@/platform/extApi/tokens'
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

const KJ_STYLE_TAG = defineComponent('kjnodes.style', {
  target: 'node',
  persist: true,
  schema: t.object({
    theme: t.string()
  })
})

const KJ_ALIGN_ROW_CMD = defineCommand('kjnodes.alignRow', {
  label: 'KJNodes: Align Selected Horizontally',
  scope: 'canvas'
})

/** Simulacrum of ComfyUI-KJNodes built on Proposal H (`@comfyorg/ext`). */
export const activateKjNodesSimulacrum: ExtensionActivate = (ctx) => {
  ctx.components.register(KJ_STYLE_TAG)
  ctx.defs.setTypeColor('SPLINE_COORDS', '#38bdf8')

  ctx.widgets.defineType('SPLINE_COORDS', {
    sizing: { minHeight: 118, grow: true },
    interaction: { captureDrag: true },
    defaultValue: serializePoints(DEFAULT_POINTS),
    render: renderSplineWidget
  })

  ctx.present.forAllNodes((node) => {
    const spline = node.widgets.find((w) => w.type === 'SPLINE_COORDS')
    if (!spline) return undefined
    const count = parsePoints(spline.value).length
    return {
      badges: [
        {
          id: 'spline-pts',
          text: `${count} pts`,
          tone: 'info',
          slot: 'header'
        }
      ]
    }
  })

  const alignSelected = (
    doc: NonNullable<ReturnType<typeof ctx.documents.active>>,
    selectedNodeIds: readonly (typeof doc extends never ? never : string)[]
  ) => {
    const nodes = selectedNodeIds
      .map((id) => doc.getNode(id as never))
      .filter((node): node is NonNullable<typeof node> => node !== undefined)
    if (nodes.length < 2) return
    const targetY = nodes[0].position.y
    doc.edit((tx) => {
      for (const node of nodes) {
        tx.node(node.id).move({ x: node.position.x, y: targetY })
      }
    })
  }

  ctx.commands.register(KJ_ALIGN_ROW_CMD, () => {
    const doc = ctx.documents.active()
    if (!doc) return
    alignSelected(doc, doc.getSelection())
  })

  ctx.menus.addAction({
    id: 'kj-align-row',
    target: 'selection',
    group: 'KJNodes',
    order: 10,
    label: 'Align Selected Horizontally',
    when: (menuCtx) => menuCtx.selectedNodeIds.length >= 2,
    run(menuCtx) {
      alignSelected(menuCtx.doc, menuCtx.selectedNodeIds)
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
      const targetNodeId = menuCtx.nodeId
      menuCtx.doc.edit((tx) => {
        tx.node(targetNodeId)
          .color('#334155')
          .bgColor('#1e293b')
          .set(KJ_STYLE_TAG, { theme: 'slate' })
      })
      ctx.nodes.setStatus(menuCtx.doc.info.uid, targetNodeId, {
        level: 'info',
        text: 'KJNodes styled'
      })
    }
  })
}
