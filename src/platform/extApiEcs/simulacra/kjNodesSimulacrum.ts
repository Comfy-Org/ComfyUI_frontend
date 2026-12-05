import { t } from '@/platform/extApiEcs/schema'
import {
  NodeBounds,
  Selection,
  Slots,
  WORKSPACE,
  WidgetMeta,
  Widgets,
  defineAction,
  defineCommand,
  defineComponent,
  defineExtension,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  DeferredCommandBuffer,
  EcsExtensionDefinition,
  EditCtx,
  JsonValue,
  LoadCtx,
  NodeId,
  PresentCtx,
  SlotSpec,
  WidgetRendererBinding,
  WidgetValue,
  WorldReader
} from '@/platform/extApiEcs/types'

interface SplinePoint {
  readonly x: number
  readonly y: number
}

interface SplineStateValue {
  readonly theme?: string
  readonly pointCount: number
}

interface UpdateSplinePayload {
  readonly nodeId: string
  readonly widgetName: string
  readonly points: readonly SplinePoint[]
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const SMART_SWITCH_TYPES = ['SmartSwitch', 'KJNodes_SmartSwitch'] as const
const DYNAMIC_INPUT_PATTERN = /^input_(\d+)$/
const SLATE_TINT = '#334155'

const DEFAULT_POINTS: readonly SplinePoint[] = [
  { x: 16, y: 80 },
  { x: 96, y: 24 },
  { x: 184, y: 72 }
]

const SplinePointSchema = t.object({
  x: t.number(),
  y: t.number()
})

const SplineState = defineComponent<SplineStateValue>('kjnodes:splineState', {
  target: 'node',
  persist: true,
  schema: t.object({
    theme: t.optional(t.string()),
    pointCount: t.number({ min: 0 })
  }),
  defaultValue: () => ({ pointCount: DEFAULT_POINTS.length })
})

const UpdateSplineAction = defineAction<UpdateSplinePayload>(
  'kjnodes:updateSpline',
  {
    coalesce: true,
    schema: t.object({
      nodeId: t.string(),
      widgetName: t.string(),
      points: t.array(SplinePointSchema)
    })
  }
)

const ALIGN_ROW_CMD = defineCommand('kjnodes:alignRow', {
  label: 'KJNodes: Align Selected Horizontally'
})

function isPointRecord(value: JsonValue): value is {
  readonly x: number
  readonly y: number
} {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  const record = value as Readonly<Record<string, JsonValue>>
  return typeof record.x === 'number' && typeof record.y === 'number'
}

function parsePoints(value: WidgetValue): SplinePoint[] {
  if (!Array.isArray(value)) return [...DEFAULT_POINTS]
  const points: SplinePoint[] = []
  for (const item of value) {
    if (isPointRecord(item)) {
      points.push({ x: Math.round(item.x), y: Math.round(item.y) })
    }
  }
  return points.length > 0 ? points : [...DEFAULT_POINTS]
}

function serializePoints(points: readonly SplinePoint[]): JsonValue {
  return points.map((pt) => ({ x: pt.x, y: pt.y }))
}

function renderSplineSvg(
  svg: SVGSVGElement,
  points: readonly SplinePoint[],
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

function computeSvgClickPoint(
  svg: SVGSVGElement,
  event: MouseEvent
): SplinePoint {
  const rect = svg.getBoundingClientRect()
  const x =
    rect.width > 0
      ? Math.round(((event.clientX - rect.left) / rect.width) * 200)
      : 100
  const y =
    rect.height > 0
      ? Math.round(((event.clientY - rect.top) / rect.height) * 100)
      : 50
  return { x, y }
}

function renderSplineWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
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

  const redraw = (value: WidgetValue) => {
    if (signal.aborted) return
    renderSplineSvg(svg, parsePoints(value), theme.accent)
  }

  svg.addEventListener('click', (event) => {
    const point = computeSvgClickPoint(svg, event)
    const next = [...parsePoints(binding.getValue()), point].slice(-8)
    binding.dispatch(UpdateSplineAction, {
      nodeId: binding.nodeId,
      widgetName: binding.widgetName,
      points: next
    })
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

interface NumberedSlot {
  readonly index: number
  readonly slot: SlotSpec
}

function collectNumberedInputs(slots: readonly SlotSpec[]): NumberedSlot[] {
  const numbered: NumberedSlot[] = []
  for (const slot of slots) {
    const match = DYNAMIC_INPUT_PATTERN.exec(slot.name)
    if (!match) continue
    numbered.push({ index: Number(match[1]), slot })
  }
  return numbered.sort((a, b) => a.index - b.index)
}

function reconcileSmartSwitchInputs(
  world: WorldReader,
  cmd: Pick<DeferredCommandBuffer, 'addInput' | 'removeInput'>,
  nodeId: NodeId
): void {
  const slots = world.get(nodeId, Slots)
  const numbered = collectNumberedInputs(slots?.inputs ?? [])
  if (numbered.length === 0) {
    cmd.addInput(nodeId, { name: 'input_1', type: '*' })
    return
  }

  const last = numbered[numbered.length - 1]
  if (last.slot.isConnected) {
    cmd.addInput(nodeId, { name: `input_${last.index + 1}`, type: '*' })
    return
  }

  if (numbered.length > 1) {
    const prev = numbered[numbered.length - 2]
    if (!prev.slot.isConnected) {
      cmd.removeInput(nodeId, last.slot.name)
    }
  }
}

function loadSmartSwitches(ctx: LoadCtx): void {
  for (const nodeId of ctx.query({ type: SMART_SWITCH_TYPES })) {
    reconcileSmartSwitchInputs(ctx, ctx.cmd, nodeId)
  }
}

function editSmartSwitches(ctx: EditCtx): void {
  if (ctx.source !== 'local') return
  for (const nodeId of ctx.query({ type: SMART_SWITCH_TYPES })) {
    reconcileSmartSwitchInputs(ctx, ctx.cmd, nodeId)
  }
}

function alignSelectedHorizontally(
  world: WorldReader,
  cmd: DeferredCommandBuffer,
  nodeIds: readonly NodeId[]
): void {
  const positioned = nodeIds
    .map((id) => ({ id, bounds: world.get(id, NodeBounds) }))
    .filter(
      (
        entry
      ): entry is {
        readonly id: NodeId
        readonly bounds: NonNullable<typeof entry.bounds>
      } => entry.bounds !== undefined
    )
  if (positioned.length < 2) return
  const targetY = positioned[0].bounds.y
  for (const entry of positioned) {
    cmd.setNodePosition(entry.id, entry.bounds.x, targetY)
  }
}

function findSplineWidgetName(
  ctx: PresentCtx,
  nodeId: NodeId
): string | undefined {
  const meta = ctx.get(nodeId, WidgetMeta)
  const typed = meta?.widgets.find((w) => w.type === 'SPLINE_COORDS')
  if (typed) return typed.name
  const widgets = ctx.get(nodeId, Widgets)
  return widgets && 'spline_coords' in widgets ? 'spline_coords' : undefined
}

function presentKjNodes(ctx: PresentCtx): void {
  for (const nodeId of ctx.query()) {
    const splineName = findSplineWidgetName(ctx, nodeId)
    const state = ctx.get(nodeId, SplineState)

    if (splineName) {
      const widgets = ctx.get(nodeId, Widgets)
      const count = parsePoints(widgets?.[splineName]).length
      ctx.setBadge(nodeId, 'spline-pts', {
        text: `${count} pts`,
        tone: 'info',
        slot: 'header'
      })
    }

    if (state?.theme === 'slate') {
      ctx.setNodeUI(nodeId, { tint: SLATE_TINT })
      ctx.setBadge(nodeId, 'kj-style', {
        text: 'Slate',
        tone: 'neutral',
        slot: 'footer'
      })
    }
  }
}

/** Bevy ECS (`@comfyorg/ext-ecs`) simulacrum of ComfyUI-KJNodes. */
export const kjNodesEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/kjnodes',
  version: '0.1.0',
  components: [SplineState],
  actions: [UpdateSplineAction],
  commands: [
    {
      token: ALIGN_ROW_CMD,
      run({ world, cmd }) {
        const selection = world.get(WORKSPACE, Selection)
        if (!selection) return
        alignSelectedHorizontally(world, cmd, selection.nodeIds)
      }
    }
  ],
  systems: {
    load: [{ id: 'kjnodes-load-smart-switch', run: loadSmartSwitches }],
    edit: [{ id: 'kjnodes-edit-smart-switch', run: editSmartSwitches }],
    present: [{ id: 'kjnodes-present', run: presentKjNodes }]
  },
  observers: [
    observe('action', UpdateSplineAction, ({ world, cmd, payload }) => {
      const nodeId = payload.nodeId as NodeId
      const existing = world.get(nodeId, SplineState)
      cmd.setWidgets(
        nodeId,
        { [payload.widgetName]: serializePoints(payload.points) },
        { coalesceKey: `kjnodes:spline:${nodeId}:${payload.widgetName}` }
      )
      cmd.setComponent(nodeId, SplineState, {
        ...(existing?.theme ? { theme: existing.theme } : {}),
        pointCount: payload.points.length
      })
    })
  ],
  menus: [
    {
      target: 'selection',
      items: [
        {
          id: 'kj-align-row',
          group: 'KJNodes',
          order: 10,
          label: 'Align Selected Horizontally',
          command: ALIGN_ROW_CMD,
          when: (menuCtx) => menuCtx.selectedNodeIds.length >= 2,
          run(menuCtx) {
            alignSelectedHorizontally(
              menuCtx.world,
              menuCtx.cmd,
              menuCtx.selectedNodeIds
            )
          }
        }
      ]
    },
    {
      target: 'node',
      items: [
        {
          id: 'kj-tint-slate',
          group: 'KJNodes',
          order: 20,
          label: 'Tint Node Slate',
          when: (menuCtx) => menuCtx.nodeId !== undefined,
          run(menuCtx) {
            if (!menuCtx.nodeId) return
            const existing = menuCtx.world.get(menuCtx.nodeId, SplineState)
            menuCtx.cmd.setNodeColors(menuCtx.nodeId, {
              color: SLATE_TINT,
              bgcolor: '#1e293b'
            })
            menuCtx.cmd.setComponent(menuCtx.nodeId, SplineState, {
              theme: 'slate',
              pointCount: existing?.pointCount ?? DEFAULT_POINTS.length
            })
          }
        }
      ]
    }
  ],
  widgetRenderers: [
    {
      id: 'kjnodes-spline-renderer',
      widgetType: 'SPLINE_COORDS',
      sizing: { minHeight: 118, grow: true },
      interaction: { captureDrag: true },
      defaultValue: serializePoints(DEFAULT_POINTS),
      render: renderSplineWidget
    }
  ]
})
