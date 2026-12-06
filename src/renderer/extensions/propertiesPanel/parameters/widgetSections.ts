import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  deriveWidgetVisibility,
  isWidgetVisibleOnSurface,
  withUserHiddenOverride
} from '@/types/widgetVisibility'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { WidgetVisibilityComponent } from '@comfyorg/graph-model/widgetVisibility'

export type NodeWidgetsList = Array<{ node: LGraphNode; widget: IBaseWidget }>
export type NodeWidgetsListList = Array<{
  node: LGraphNode
  widgets: NodeWidgetsList
}>

/** Panel-facing visibility of a widget, with this node's user Hide applied. */
export function effectiveWidgetVisibility(
  node: LGraphNode,
  widget: IBaseWidget
): WidgetVisibilityComponent {
  const visibility = widget.visibility ?? deriveWidgetVisibility(widget)
  return node.isSubgraphNode() && node.isInputHidden(widget.name)
    ? withUserHiddenOverride(visibility)
    : visibility
}

export function computedSectionDataList(nodes: MaybeRefOrGetter<LGraphNode[]>) {
  const settingStore = useSettingStore()

  const includesAdvanced = computed(() =>
    settingStore.get('Comfy.Node.AlwaysShowAdvancedWidgets')
  )

  const widgetsSectionDataList = computed((): NodeWidgetsListList => {
    return toValue(nodes).map((node) => {
      const { widgets = [] } = node
      const shownWidgets = widgets
        .filter((w) =>
          isWidgetVisibleOnSurface(
            effectiveWidgetVisibility(node, w),
            'panel',
            {
              showAdvanced: includesAdvanced.value
            }
          )
        )
        .map((widget) => ({ node, widget }))
      return { widgets: shownWidgets, node }
    })
  })

  return {
    widgetsSectionDataList,
    includesAdvanced
  }
}
