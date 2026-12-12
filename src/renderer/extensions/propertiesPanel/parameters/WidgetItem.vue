<script setup lang="ts">
import { computed, customRef, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import EditableText from '@comfyorg/design-system/common/EditableText'
import { useFocusNode } from '@/composables/canvas/useFocusNode'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import LocateNodeButton from '@/platform/workflowErrors/panel/LocateNodeButton.vue'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { draggableItemClass } from '@/scripts/ui/draggableList'
import WidgetLegacy from '@/renderer/extensions/vueNodes/widgets/components/WidgetLegacy.vue'
import {
  getComponent,
  shouldExpand
} from '@/renderer/extensions/vueNodes/widgets/registry/widgetRegistry'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import { getWidgetIdForNode } from '@/utils/litegraphUtil'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { renameWidget } from '@/utils/widgetUtil'
import type { WidgetValue } from '@/utils/widgetUtil'

import WidgetActions from './WidgetActions.vue'

const {
  widget,
  node,
  isDraggable = false,
  hiddenFavoriteIndicator = false,
  hiddenWidgetActions = false,
  showNodeName = false,
  nodeNameOverride,
  showLocateButton = false,
  parents = [],
  isShownOnParents = false
} = defineProps<{
  widget: IBaseWidget
  node: LGraphNode
  isDraggable?: boolean
  hiddenFavoriteIndicator?: boolean
  hiddenWidgetActions?: boolean
  showNodeName?: boolean
  nodeNameOverride?: string
  showLocateButton?: boolean
  parents?: SubgraphNode[]
  isShownOnParents?: boolean
}>()

const emit = defineEmits<{
  'update:widgetValue': [value: WidgetValue]
  resetToDefault: [value: WidgetValue]
}>()

const { t } = useI18n()

const canvasStore = useCanvasStore()
const favoritedWidgetsStore = useFavoritedWidgetsStore()
const isEditing = ref(false)

const widgetComponent = computed(() => {
  const component = getComponent(widget.type)
  return component || WidgetLegacy
})

const itemWidgetId = computed(() => getWidgetIdForNode(node, widget))

const displayNodeName = computed((): string | null => {
  if (!node) return null
  const fallbackNodeTitle = t('rightSidePanel.fallbackNodeTitle')
  return resolveNodeDisplayName(node, {
    emptyLabel: fallbackNodeTitle,
    untitledLabel: fallbackNodeTitle
  })
})

const shownNodeName = computed(() => nodeNameOverride ?? displayNodeName.value)

const hasParents = computed(() => parents.length > 0)
const favoriteNode = computed(() =>
  isShownOnParents && hasParents.value ? parents[0] : node
)

const widgetValue = computed({
  get: () => widget.value,
  set: (newValue: WidgetValue) => {
    emit('update:widgetValue', newValue)
  }
})

const displayLabel = customRef((track, trigger) => {
  return {
    get() {
      track()
      return widget.label || widget.name
    },
    set(newValue: string) {
      isEditing.value = false

      const trimmedLabel = newValue.trim()

      const success = renameWidget(widget, node, trimmedLabel)

      if (success) {
        canvasStore.canvas?.setDirty(true)
        trigger()
      }
    }
  }
})

async function locateNode() {
  await useFocusNode().focusNodeInstance(node)
}

const locateTargetName = computed(() =>
  shownNodeName.value
    ? `${displayLabel.value} (${shownNodeName.value})`
    : displayLabel.value
)
</script>

<template>
  <div
    :class="
      cn(
        'widget-item group col-span-full grid grid-cols-subgrid rounded-lg',
        isDraggable && [
          draggableItemClass,
          'bg-background outline-background will-change-auto [&.is-draggable]:opacity-70 [&.is-draggable]:outline-4'
        ]
      )
    "
  >
    <div
      :class="
        cn(
          'mb-1.5 flex min-h-8 min-w-0 items-center justify-between gap-1',
          isDraggable && 'pointer-events-none'
        )
      "
    >
      <EditableText
        v-if="widget.name"
        :model-value="displayLabel"
        :is-editing
        :input-attrs="{ placeholder: widget.name }"
        class="pointer-events-auto m-0 cursor-text truncate p-0 text-sm/8"
        @edit="displayLabel = $event"
        @cancel="isEditing = false"
        @click="isEditing = true"
      />

      <span
        v-if="(showNodeName || hasParents) && shownNodeName"
        class="mx-1 my-0 min-w-10 flex-1 truncate text-right text-xs text-muted-foreground"
        :title="shownNodeName"
      >
        {{ shownNodeName }}
      </span>
      <LocateNodeButton
        v-if="showLocateButton"
        class="pointer-events-auto"
        :label="
          t(
            'rightSidePanel.locateNodeFor',
            { item: locateTargetName },
            { escapeParameter: false }
          )
        "
        @locate="locateNode"
      />
      <div
        v-if="!hiddenWidgetActions"
        class="pointer-events-auto flex shrink-0 items-center gap-1"
      >
        <WidgetActions
          v-model:label="displayLabel"
          :widget
          :node
          :parents
          :is-shown-on-parents
          @reset-to-default="emit('resetToDefault', $event)"
        />
      </div>
    </div>
    <div
      v-if="
        !hiddenFavoriteIndicator &&
        favoritedWidgetsStore.isFavorited(favoriteNode, widget.name)
      "
      class="pointer-events-none relative z-2"
    >
      <i
        class="pi pi-star-fill pointer-events-none absolute -top-1 -right-1 text-xs text-muted-foreground"
      />
    </div>
    <component
      :is="widgetComponent"
      v-if="itemWidgetId"
      v-model="widgetValue"
      :widget-id="itemWidgetId"
      :node-id="node.id"
      :node-type="node.type"
      :node-title="displayNodeName ?? undefined"
      :class="
        cn(
          'col-span-1 text-xs text-node-foreground',
          shouldExpand(widget.type) && 'min-h-36'
        )
      "
    />
    <div
      :class="
        cn(
          'pointer-events-none mx-auto mt-1.5 h-1 w-1/2 max-w-40 rounded-lg bg-transparent transition-colors duration-150',
          'group-hover:bg-border group-[.is-draggable]:bg-muted-foreground',
          !isDraggable && 'opacity-0'
        )
      "
    />
  </div>
</template>
