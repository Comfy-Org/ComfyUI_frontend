import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { MaybeRefOrGetter } from 'vue'
import { computed, toValue } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  deriveWidgetVisibility,
  isWidgetVisibleOnSurface,
} from '@/types/widgetVisibility'
import type { WidgetVisibilityComponent } from '@/types/widgetVisibility'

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

  function sectionsWhere(
    isListed: (visibility: WidgetVisibilityComponent) => boolean,
  ): NodeWidgetsListList {
    return toValue(nodes).map((node) => ({
      node,
      widgets: (node.widgets ?? [])
        .filter((w) => isListed(w.visibility ?? deriveWidgetVisibility(w)))
        .map((widget) => ({ node, widget })),
    }))
  }

  const widgetsSectionDataList = computed(() =>
    sectionsWhere((visibility) =>
      isWidgetVisibleOnSurface(visibility, 'panel', {
        showAdvanced: includesAdvanced.value,
      }),
    ),
  )

  const advancedWidgetsSectionDataList = computed(() =>
    includesAdvanced.value
      ? []
      : sectionsWhere(
          (visibility) =>
            isWidgetVisibleOnSurface(visibility, 'panel', {
              showAdvanced: true,
            }) &&
            !isWidgetVisibleOnSurface(visibility, 'panel', {
              showAdvanced: false,
            }),
        ).filter(({ widgets }) => widgets.length > 0),
  )

  return {
    widgetsSectionDataList,
    advancedWidgetsSectionDataList,
  }
}
