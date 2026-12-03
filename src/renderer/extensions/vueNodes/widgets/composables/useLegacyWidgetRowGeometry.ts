import { toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import type { PlacedBodyRow } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayout'
import type { WidgetGridItem } from '@/renderer/extensions/vueNodes/types/widgetGrid'
import { useWidgetHostNode } from '@/renderer/extensions/vueNodes/widgets/composables/useWidgetHostNode'
import { writeLegacyWidgetRowTops } from '@/renderer/extensions/vueNodes/widgets/utils/legacyWidgetCanvasGeometry'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'

/** Keeps each rendered widget's `last_y` at its laid-out row top, following the live node across graph configuration. */
export function useLegacyWidgetRowGeometry({
  nodeId,
  nodeLocatorId,
  items,
  rows,
  bodyTop
}: {
  nodeId: MaybeRefOrGetter<NodeId>
  nodeLocatorId: MaybeRefOrGetter<NodeLocatorId | undefined>
  items: MaybeRefOrGetter<
    readonly Pick<WidgetGridItem, 'renderKey' | 'widgetId'>[]
  >
  rows: MaybeRefOrGetter<ReadonlyMap<string, PlacedBodyRow> | undefined>
  bodyTop: MaybeRefOrGetter<number>
}): void {
  const node = useWidgetHostNode(nodeId, nodeLocatorId)
  watch(
    [node, () => toValue(items), () => toValue(rows), () => toValue(bodyTop)],
    ([host, rowItems, placedRows, top]) => {
      if (host && placedRows)
        writeLegacyWidgetRowTops(host, rowItems, placedRows, top)
    },
    { immediate: true }
  )
}
