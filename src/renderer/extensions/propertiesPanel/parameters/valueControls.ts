import { widgetOptions } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { UUID } from '@/utils/uuid'
import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

export interface ValueControl {
  targetId: WidgetId
  controlId: WidgetId
}

function isOnNodeOf(targetId: WidgetId, controlId: WidgetId): boolean {
  return parseWidgetId(targetId).nodeId === parseWidgetId(controlId).nodeId
}

/**
 * One entry per control widget in a root graph that changes a value when the
 * workflow runs, with the widget it drives on its own node. A control whose
 * widgets are all linked or disabled is left out.
 */
export function activeValueControls(graphId: UUID): ValueControl[] {
  const controls = useWidgetValueStore().getWidgetControls(graphId)
  return [...controls].flatMap(([controlId, targetIds]) => {
    const hasEditableTarget = targetIds.some(
      (id) => !widgetOptions(id).disabled
    )
    if (!hasEditableTarget) return []
    const targetId =
      targetIds.find((id) => isOnNodeOf(id, controlId)) ?? targetIds[0]
    return [{ controlId, targetId }]
  })
}
