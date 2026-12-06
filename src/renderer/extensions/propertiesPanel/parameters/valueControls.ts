import { widgetOptions } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { WidgetControlLink } from '@/stores/widgetValueStore'
import type { UUID } from '@/utils/uuid'
import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

function isOnNodeOf(targetId: WidgetId, controlId: WidgetId): boolean {
  return parseWidgetId(targetId).nodeId === parseWidgetId(controlId).nodeId
}

function targetsByControl(
  links: readonly WidgetControlLink[]
): Map<WidgetId, WidgetId[]> {
  const targets = new Map<WidgetId, WidgetId[]>()
  for (const { controlId, targetId } of links) {
    targets.set(controlId, [...(targets.get(controlId) ?? []), targetId])
  }
  return targets
}

/**
 * One link per control widget in a root graph that changes a value when the
 * workflow runs, to the widget it drives on its own node. A control whose
 * widgets are all linked or disabled is left out.
 */
export function activeValueControls(graphId: UUID): WidgetControlLink[] {
  const links = useWidgetValueStore().getWidgetControls(graphId)
  return [...targetsByControl(links)].flatMap(([controlId, targetIds]) => {
    const hasEditableTarget = targetIds.some(
      (id) => !widgetOptions(id).disabled
    )
    if (!hasEditableTarget) return []
    const targetId =
      targetIds.find((id) => isOnNodeOf(id, controlId)) ?? targetIds[0]
    return [{ controlId, targetId }]
  })
}
