import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { PlacedBodyRow } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayout'
import type { WidgetGridItem } from '@/renderer/extensions/vueNodes/types/widgetGrid'
import { mapLiveWidgetsById } from '@/utils/litegraphUtil'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

export interface LegacyWidgetGeometry {
  y: IBaseWidget['y']
  last_y: IBaseWidget['last_y']
  width: IBaseWidget['width']
  canvasHeight: LGraphNode['canvasHeight']
}

type WidgetCanvasGeometry = Omit<LegacyWidgetGeometry, 'canvasHeight'>

const widgetGeometryBeforeVueNodes = new WeakMap<
  IBaseWidget,
  Partial<WidgetCanvasGeometry>
>()
const canvasHeightBeforeVueNodes = new WeakMap<
  LGraphNode,
  LGraphNode['canvasHeight']
>()

function readLegacyWidgetGeometry(
  widget: IBaseWidget,
  node: LGraphNode
): LegacyWidgetGeometry {
  return {
    y: widget.y,
    last_y: widget.last_y,
    width: widget.width,
    canvasHeight: node.canvasHeight
  }
}

function writeLegacyWidgetGeometry(
  widget: IBaseWidget,
  node: LGraphNode,
  { y, last_y, width, canvasHeight }: LegacyWidgetGeometry
) {
  widget.y = y
  widget.last_y = last_y
  widget.width = width
  node.canvasHeight = canvasHeight
}

function rememberWidgetGeometryBeforeVueNodes(
  widget: IBaseWidget,
  geometry: Partial<WidgetCanvasGeometry>
) {
  widgetGeometryBeforeVueNodes.set(widget, {
    ...geometry,
    ...widgetGeometryBeforeVueNodes.get(widget)
  })
}

function rememberGeometryBeforeVueNodes(
  widget: IBaseWidget,
  node: LGraphNode,
  { canvasHeight, ...widgetGeometry }: LegacyWidgetGeometry
) {
  rememberWidgetGeometryBeforeVueNodes(widget, widgetGeometry)
  if (!canvasHeightBeforeVueNodes.has(node))
    canvasHeightBeforeVueNodes.set(node, canvasHeight)
}

/** Restores the canvas geometry a node and its legacy widgets had before Vue nodes drew them. */
export function restoreGeometryBeforeVueNodes(node: LGraphNode) {
  if (canvasHeightBeforeVueNodes.has(node)) {
    node.canvasHeight = canvasHeightBeforeVueNodes.get(node)
    canvasHeightBeforeVueNodes.delete(node)
  }
  for (const widget of node.widgets ?? []) {
    const geometry = widgetGeometryBeforeVueNodes.get(widget)
    if (!geometry) continue
    Object.assign(widget, geometry)
    widgetGeometryBeforeVueNodes.delete(widget)
  }
}

/** Runs `run` with the widget placed in its own canvas row, then gives back the geometry it had: on Vue nodes only `last_y`, the node row top that extensions read outside a draw. */
export function withLegacyWidgetCanvasRow(
  widget: IBaseWidget,
  node: LGraphNode,
  row: Omit<LegacyWidgetGeometry, 'last_y'>,
  run: () => void
): void {
  const geometry = readLegacyWidgetGeometry(widget, node)
  if (LiteGraph.vueNodesMode)
    rememberGeometryBeforeVueNodes(widget, node, geometry)
  writeLegacyWidgetGeometry(widget, node, { ...row, last_y: row.y })
  try {
    run()
  } finally {
    if (LiteGraph.vueNodesMode) widget.last_y = geometry.last_y
    else writeLegacyWidgetGeometry(widget, node, geometry)
  }
}

/** Sets each rendered widget's `last_y` to the top of its row relative to `node.pos`, as the canvas renderer does when it draws the row. */
export function writeLegacyWidgetRowTops(
  node: LGraphNode,
  items: readonly Pick<WidgetGridItem, 'renderKey' | 'widgetId'>[],
  rows: ReadonlyMap<string, PlacedBodyRow>,
  bodyTop: number
): void {
  const liveWidgets = mapLiveWidgetsById(node)
  for (const { renderKey, widgetId } of items) {
    const row = rows.get(renderKey)
    const widget = widgetId && liveWidgets.get(widgetId)
    if (!row || !widget) continue
    rememberWidgetGeometryBeforeVueNodes(widget, { last_y: widget.last_y })
    widget.last_y = bodyTop + row.y
  }
}
