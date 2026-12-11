import { uniqBy } from 'es-toolkit'
import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { widgetLive } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'
import type { UUID } from '@/utils/uuid'
import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { activeValueControls } from './valueControls'
import { searchWidgets } from './widgetSearch'

export interface ValueControlRow {
  targetId: WidgetId
  node: LGraphNode
  widget: IBaseWidget
  nodeTitle: string
}

/**
 * The controlled widgets of a root graph that a search query matches by widget
 * or node, and whether the query leaves any of them out.
 */
export function useValueControlRows(
  graphId: MaybeRefOrGetter<UUID | undefined>,
  query: MaybeRefOrGetter<string>
) {
  const { t } = useI18n()
  const nodeStore = useNodeDataStore()

  const controlled = computed(() => {
    const rootGraphId = toValue(graphId)
    if (!rootGraphId) return []
    const fallbackNodeTitle = t('rightSidePanel.fallbackNodeTitle')
    return activeValueControls(rootGraphId).flatMap(({ targetId }) => {
      const live = widgetLive(targetId)
      if (!live) return []
      const { nodeId } = parseWidgetId(targetId)
      const title = resolveNodeDisplayName(
        nodeStore.getNode(rootGraphId, nodeId),
        { emptyLabel: fallbackNodeTitle, untitledLabel: fallbackNodeTitle }
      )
      return [{ targetId, ...live, nodeId, title }]
    })
  })

  const titlesSharedByNodes = computed(() => {
    const titles = uniqBy(controlled.value, ({ nodeId }) => nodeId).map(
      ({ title }) => title
    )
    return new Set(
      titles.filter((title, index) => titles.indexOf(title) !== index)
    )
  })

  const allRows = computed((): ValueControlRow[] =>
    controlled.value.map(({ targetId, node, widget, nodeId, title }) => ({
      targetId,
      node,
      widget,
      nodeTitle: titlesSharedByNodes.value.has(title)
        ? t(
            'rightSidePanel.valueControls.nodeWithId',
            { title, id: nodeId },
            { escapeParameter: false }
          )
        : title
    }))
  )

  const rows = computed(() =>
    searchWidgets(allRows.value, toValue(query), (row) => row.nodeTitle)
  )

  const isFiltered = computed(() => rows.value.length < allRows.value.length)

  return { rows, isFiltered }
}
