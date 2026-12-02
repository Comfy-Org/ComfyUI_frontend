import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { PlacedBodyRow } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayout'
import type { WidgetGridItem } from '@/renderer/extensions/vueNodes/types/widgetGrid'
import { mapLiveWidgetsById } from '@/utils/litegraphUtil'

/** Sets each rendered widget's `last_y` to the top of its row relative to `node.pos`, as the canvas renderer does when it draws the row. */
export function writeWidgetRowTops(
  node: LGraphNode,
  items: readonly Pick<WidgetGridItem, 'renderKey' | 'widgetId'>[],
  rows: ReadonlyMap<string, PlacedBodyRow>,
  bodyTop: number
): void {
  const liveWidgets = mapLiveWidgetsById(node)
  for (const { renderKey, widgetId } of items) {
    const row = rows.get(renderKey)
    const widget = widgetId && liveWidgets.get(widgetId)
    if (row && widget) widget.last_y = bodyTop + row.y
  }
}
