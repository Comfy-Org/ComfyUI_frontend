import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import {
  deriveWidgetVisibility,
  isWidgetVisibleOnSurface,
} from '@comfyorg/graph-model/widgetVisibility'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'

import { useSettingStore } from '@/platform/settings/settingStore'

export type NodeWidgetsList = Array<{ node: LGraphNode; widget: IBaseWidget }>
export type NodeWidgetsListList = Array<{
  node: LGraphNode
  widgets: NodeWidgetsList
}>

export function computedSectionDataList(nodes: MaybeRefOrGetter<LGraphNode[]>) {
  const settingStore = useSettingStore()

  const includesAdvanced = computed(() =>
    settingStore.get('Comfy.Node.AlwaysShowAdvancedWidgets'),
  )

  const widgetsSectionDataList = computed((): NodeWidgetsListList => {
    return toValue(nodes).map((node) => {
      const { widgets = [] } = node
      const shownWidgets = widgets
        .filter((w) =>
          isWidgetVisibleOnSurface(
            w.visibility ?? deriveWidgetVisibility(w),
            'panel',
            { showAdvanced: includesAdvanced.value },
          ),
        )
        .map((widget) => ({ node, widget }))
      return { widgets: shownWidgets, node }
    })
  })

  return {
    widgetsSectionDataList,
    includesAdvanced,
  }
}
