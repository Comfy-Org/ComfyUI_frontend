<script setup lang="ts">
import EditableText from '@comfyorg/design-system/common/EditableText'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import WidgetControl from '@/renderer/extensions/vueNodes/components/WidgetControl.vue'
import { useProcessedWidgets } from '@/renderer/extensions/vueNodes/composables/useProcessedWidgets'
import { shouldExpand } from '@/renderer/extensions/vueNodes/widgets/registry/widgetRegistry'
import { widgetLabel } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { draggableItemClass } from '@/scripts/ui/draggableList'
import { getWidgetIdForNode } from '@/utils/litegraphUtil'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'
import { commitWidgetLabel } from '@/utils/widgetUtil'

import WidgetActions from './WidgetActions.vue'

const {
  widget,
  node,
  isDraggable = false,
  hiddenFavoriteIndicator = false,
  showNodeName = false,
  host,
} = defineProps<{
  widget: IBaseWidget
  node: LGraphNode
  isDraggable?: boolean
  hiddenFavoriteIndicator?: boolean
  showNodeName?: boolean
  host?: SubgraphNode
}>()

const { t } = useI18n()

const favoritedWidgetsStore = useFavoritedWidgetsStore()
const isEditing = ref(false)

const itemWidgetId = computed(() => getWidgetIdForNode(node, widget))
const { processedWidgets } = useProcessedWidgets(
  () => node._state,
  () => (itemWidgetId.value ? [itemWidgetId.value] : []),
  { contextMenu: false, mountDomWidgets: false },
)
const control = computed(() => processedWidgets.value[0])

const displayNodeName = computed(() => {
  const fallbackNodeTitle = t('rightSidePanel.fallbackNodeTitle')
  return resolveNodeDisplayName(node, {
    emptyLabel: fallbackNodeTitle,
    untitledLabel: fallbackNodeTitle,
  })
})

const displayLabel = computed(
  () =>
    (itemWidgetId.value && widgetLabel(itemWidgetId.value)) ||
    widget.label ||
    widget.name,
)

function commitLabel(rawLabel: string) {
  isEditing.value = false
  commitWidgetLabel(widget, node, rawLabel)
}
</script>

<template>
  <div
    :class="
      cn(
        'widget-item group col-span-full grid grid-cols-subgrid rounded-lg',
        isDraggable && [
          draggableItemClass,
          'bg-background outline-background will-change-auto [&.is-draggable]:opacity-70 [&.is-draggable]:outline-4',
        ],
      )
    "
  >
    <div
      :class="
        cn(
          'mb-1.5 flex min-h-8 min-w-0 items-center justify-between gap-1',
          isDraggable && 'pointer-events-none',
        )
      "
    >
      <EditableText
        v-if="widget.name"
        :model-value="displayLabel"
        :is-editing
        :input-attrs="{ placeholder: widget.name }"
        class="pointer-events-auto m-0 cursor-text truncate p-0 text-sm/8"
        @edit="commitLabel"
        @cancel="isEditing = false"
        @click="isEditing = true"
      />

      <span
        v-if="showNodeName"
        class="mx-1 my-0 min-w-10 flex-1 truncate text-right text-xs text-muted-foreground"
      >
        {{ displayNodeName }}
      </span>
      <div class="pointer-events-auto flex shrink-0 items-center gap-1">
        <WidgetActions :widget :node :host />
      </div>
    </div>
    <div
      v-if="
        !hiddenFavoriteIndicator &&
        favoritedWidgetsStore.isFavorited(node, widget.name)
      "
      class="pointer-events-none relative z-2"
    >
      <i
        class="pi pi-star-fill pointer-events-none absolute -top-1 -right-1 text-xs text-muted-foreground"
      />
    </div>
    <WidgetControl
      v-if="control"
      :widget="control"
      :node-id="node.id"
      :node-type="node.type"
      :node-title="displayNodeName"
      :class="
        cn(
          'col-span-1 grid min-w-0 grid-cols-1 text-xs text-node-foreground',
          shouldExpand(control.type, control.sizing) && 'min-h-36',
        )
      "
    />
    <div
      :class="
        cn(
          'pointer-events-none mx-auto mt-1.5 h-1 w-1/2 max-w-40 rounded-lg bg-transparent transition-colors duration-150',
          'group-hover:bg-border group-[.is-draggable]:bg-muted-foreground',
          !isDraggable && 'opacity-0',
        )
      "
    />
  </div>
</template>
