<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { UNASSIGNED_NODE_ID } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { useLinkStore } from '@comfyorg/graph-state/linkStore'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import { deriveWidgetRenderState } from '@comfyorg/litegraph/utils/widget'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, provide, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import { useAppModeWidgetResizing } from '@/components/builder/useAppModeWidgetResizing'
import { getLoaderDropIndicator } from '@/components/builder/useLoaderDropIndicator'
import { useResolvedSelectedInputs } from '@/components/builder/useResolvedSelectedInputs'
import WidgetDescription from '@/components/builder/WidgetDescription.vue'
import { useTemplateInputDownloadStore } from '@/platform/workflow/templates/stores/templateInputDownloadStore'
import DropZone from '@/renderer/extensions/linearMode/DropZone.vue'
import { useMaskEditor } from '@/renderer/extensions/maskEditor/composables/useMaskEditor'
import NodeWidgets from '@/renderer/extensions/vueNodes/components/NodeWidgets.vue'
import { useApp } from '@/scripts/appInstance'
import { draggableItemClass } from '@/scripts/ui/draggableList'
import { useAppModeStore } from '@/stores/appModeStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { HideLayoutFieldKey, WidgetHeightKey } from '@/types/widgetTypes'
import { promptRenameWidget } from '@/utils/widgetUtil'

interface WidgetEntry {
  key: string
  persistedHeight: number | undefined
  nodeData: ReturnType<typeof nodeToNodeData>
  widgetIds: readonly WidgetId[]
  action: { widget: IBaseWidget; node: LGraphNode }
  description?: string
}

const { mobile = false, builderMode = false } = defineProps<{
  mobile?: boolean
  builderMode?: boolean
}>()

const { t } = useI18n()
const executionErrorStore = useExecutionErrorStore()
const appModeStore = useAppModeStore()
const templateInputDownloadStore = useTemplateInputDownloadStore()
const widgetValueStore = useWidgetValueStore()
const linkStore = useLinkStore()
const maskEditor = useMaskEditor()

const { onPointerDown, onPointerUp } = useAppModeWidgetResizing(
  (widget, config) => appModeStore.updateInputConfig(widget, config),
)

provide(HideLayoutFieldKey, true)
provide(WidgetHeightKey, mobile ? 'h-10' : 'h-7')

const resolvedInputs = useResolvedSelectedInputs()

function ensureSelectedWidgetState(
  widgetId: WidgetId,
  widget: IBaseWidget,
): void {
  if (widgetValueStore.getWidget(widgetId)) return

  widgetValueStore.registerWidget(
    widgetId,
    {
      type: widget.type,
      value: widget.value,
      options: widget.options,
      label: widget.label,
      serialize: widget.serialize,
      disabled: widget.disabled,
    },
    deriveWidgetRenderState(widget, widgetId),
  )
}

function isWidgetInputLinked(node: LGraphNode, widgetName: string): boolean {
  const graph = node.graph
  const slot = node.inputs?.findIndex((i) => i.widget?.name === widgetName)
  if (!graph || slot === undefined || slot < 0) return false
  return linkStore.isInputSlotConnected(graphScopeOf(graph), node.id, slot)
}

watchEffect(() => {
  for (const entry of resolvedInputs.value) {
    if (entry.status !== 'resolved') continue
    if (entry.node.mode !== LGraphEventMode.ALWAYS) continue
    ensureSelectedWidgetState(entry.widgetId, entry.widget)
  }
})

const mappedSelections = computed((): WidgetEntry[] => {
  return resolvedInputs.value.flatMap((entry) => {
    if (entry.status !== 'resolved') return []
    const { widgetId, node, widget, config } = entry
    if (node.mode !== LGraphEventMode.ALWAYS) return []

    if (isWidgetInputLinked(node, widget.name)) return []
    const fullNodeData = nodeToNodeData(node, widgetId)

    return [
      {
        key: widgetId,
        persistedHeight: config?.height,
        description: config?.description,
        nodeData: fullNodeData,
        widgetIds: [widgetId],
        action: { widget, node },
      },
    ]
  })
})

function getDropIndicator(node: LGraphNode, id: WidgetId) {
  return getLoaderDropIndicator(node, id, {
    mobile,
    label: t,
    onMaskEdit: maskEditor.openMaskEditor,
    widgetValueStore,
    previewRevision: templateInputDownloadStore.previewRevision,
  })
}

function nodeHasSurfacedErrors(node: LGraphNode): boolean {
  const rootGraph = node.graph?.rootGraph
  return (
    !!rootGraph &&
    !!executionErrorStore.diagnosticsFor(rootGraph).surfacedNodeErrors?.[
      node.id
    ]
  )
}

function nodeToNodeData(node: LGraphNode, id: WidgetId) {
  const dropIndicator = getDropIndicator(node, id)

  return {
    ...node._state,
    hasErrors: nodeHasSurfacedErrors(node),
    dropIndicator,
    onDragDrop: node.onDragDrop,
    onDragOver: node.onDragOver,
  }
}

async function handleDragDrop() {
  const onDragDrop = async (e: DragEvent) => {
    for (const { nodeData } of mappedSelections.value)
      if (nodeData?.onDragOver?.(e) && (await nodeData.onDragDrop?.(e)))
        return true
    return false
  }

  useApp().dragOverNode = { id: UNASSIGNED_NODE_ID, onDragDrop }
}

defineExpose({ handleDragDrop })
</script>
<template>
  <div
    v-for="{
      key,
      persistedHeight,
      nodeData,
      widgetIds,
      action,
      description,
    } in mappedSelections"
    :key
    :class="cn(builderMode && ['pointer-events-auto', draggableItemClass])"
    :aria-label="
      builderMode
        ? `${action.widget.label ?? action.widget.name} — ${action.node.title}`
        : undefined
    "
    :data-testid="builderMode ? 'builder-widget-item' : 'app-mode-widget-item'"
    :data-widget-key="key"
  >
    <div
      :class="
        cn(
          'mt-1.5 flex min-h-8 items-center gap-1 px-3',
          builderMode && 'drag-handle',
        )
      "
    >
      <span
        :class="cn('truncate text-sm/8', builderMode && 'pointer-events-none')"
        data-testid="builder-widget-label"
      >
        {{ action.widget.label || action.widget.name }}
      </span>
      <span
        v-if="builderMode"
        class="pointer-events-none mx-1 min-w-10 flex-1 truncate text-right text-xs text-muted-foreground"
      >
        {{ action.node.title }}
      </span>
      <div v-else class="flex-1" />
      <Menu
        :class="cn('shrink-0', builderMode && 'pointer-events-auto')"
        :items="[
          {
            label: t('g.rename'),
            // fallow-ignore-next-line css-token-drift
            icon: 'icon-[lucide--pencil]',
            command: () => promptRenameWidget(action.widget, action.node, t),
          },
          {
            label: t('g.remove'),
            icon: 'icon-[lucide--x]',
            command: () => appModeStore.removeSelectedInput(action.widget),
          },
        ]"
      >
        <template #trigger>
          <Button
            variant="textonly"
            size="icon"
            data-testid="widget-actions-menu"
          >
            <!-- fallow-ignore-next-line css-token-drift -->
            <i class="icon-[lucide--ellipsis]" />
          </Button>
        </template>
      </Menu>
    </div>
    <div
      v-if="description || builderMode"
      data-testid="app-mode-widget-description"
      class="h-5 px-5 text-muted-foreground"
    >
      <WidgetDescription
        :description
        label-class="drag-handle"
        label-type="div"
        :disabled="!builderMode"
        :widget="action.widget"
      />
    </div>
    <div
      :style="
        persistedHeight
          ? { '--persisted-height': `${persistedHeight}px` }
          : undefined
      "
      :class="
        cn(
          builderMode && 'pointer-events-none',
          persistedHeight &&
            '**:data-[slot=drop-zone-indicator]:h-(--persisted-height) [&_textarea]:h-(--persisted-height)',
        )
      "
      :inert="builderMode || undefined"
      @pointerdown.capture="(e) => onPointerDown(action.widget, e)"
      @pointerup.capture="onPointerUp"
      @pointercancel.capture="onPointerUp"
    >
      <DropZone
        :on-drag-over="nodeData.onDragOver"
        :on-drag-drop="nodeData.onDragDrop"
        :drop-indicator="nodeData.dropIndicator"
        class="text-muted-foreground"
      >
        <NodeWidgets
          :node-data
          :widget-ids
          :class="
            cn(
              'gap-y-3 rounded-lg py-1 [&_textarea]:basis-auto [&_textarea]:resize-y **:[.col-span-2]:grid-cols-1',
              nodeData.hasErrors && 'ring-2 ring-destructive ring-inset',
            )
          "
        />
      </DropZone>
    </div>
  </div>
</template>
