import { camelCase, uniqBy } from 'es-toolkit'
import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ValueControlMode } from '@/core/graph/widgets/controlWidget'
import {
  widgetControl,
  widgetLabel,
  widgetName
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'
import type { UUID } from '@/utils/uuid'
import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import { activeValueControls } from './valueControls'
import { searchByWidgetText } from './widgetSearch'

export interface ValueControlRow {
  targetId: WidgetId
  label: string
  nodeTitle: string
  mode: ValueControlMode
  modeOptions: { value: ValueControlMode; name: string }[]
}

/**
 * The value controls of a root graph that a search query matches by widget or
 * node, and whether the query leaves any of them out.
 */
export function useValueControlRows(
  graphId: MaybeRefOrGetter<UUID | undefined>,
  query: MaybeRefOrGetter<string>
) {
  const { t } = useI18n()
  const nodeStore = useNodeDataStore()

  const controls = computed(() => {
    const rootGraphId = toValue(graphId)
    if (!rootGraphId) return []
    const fallbackNodeTitle = t('rightSidePanel.fallbackNodeTitle')
    return activeValueControls(rootGraphId).flatMap(({ targetId }) => {
      const control = widgetControl(targetId)
      if (!control) return []
      const { nodeId } = parseWidgetId(targetId)
      const title = resolveNodeDisplayName(
        nodeStore.getNode(rootGraphId, nodeId),
        { emptyLabel: fallbackNodeTitle, untitledLabel: fallbackNodeTitle }
      )
      return [{ targetId, control, nodeId, title }]
    })
  })

  const titlesSharedByNodes = computed(() => {
    const titles = uniqBy(controls.value, ({ nodeId }) => nodeId).map(
      ({ title }) => title
    )
    return new Set(
      titles.filter((title, index) => titles.indexOf(title) !== index)
    )
  })

  const allRows = computed((): ValueControlRow[] =>
    controls.value.map(({ targetId, control, nodeId, title }) => ({
      targetId,
      label: widgetLabel(targetId) || widgetName(targetId),
      nodeTitle: titlesSharedByNodes.value.has(title)
        ? t(
            'rightSidePanel.valueControls.nodeWithId',
            { title, id: nodeId },
            { escapeParameter: false }
          )
        : title,
      mode: control.value,
      modeOptions: control.modes.map((mode) => ({
        value: mode,
        name: t(`widgets.valueControl.${camelCase(mode)}`)
      }))
    }))
  )

  const rows = computed(() =>
    searchByWidgetText(allRows.value, toValue(query), (row) => ({
      name: row.label,
      nodeTitle: row.nodeTitle
    }))
  )

  const isFiltered = computed(() => rows.value.length < allRows.value.length)

  return { rows, isFiltered }
}
