<script setup lang="ts">
import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'
import { LGraphEventMode, TitleMode } from '@comfyorg/graph-model/globalEnums'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { deriveWidgetVisibility } from '@comfyorg/graph-model/widgetVisibility'
import type { LGraphCanvas } from '@comfyorg/litegraph/LGraphCanvas'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import { LiteGraph } from '@comfyorg/litegraph/litegraph'
import { nodeDefinition } from '@comfyorg/litegraph/nodeConstruction'
import { BaseWidget } from '@comfyorg/litegraph/widgets/BaseWidget'
import { cn } from '@comfyorg/tailwind-utils'
import { remove } from 'es-toolkit'
import { computed, ref, toValue } from 'vue'
import type { MaybeRef } from 'vue'
import { useI18n } from 'vue-i18n'

import AppModeWidgetList from '@/components/builder/AppModeWidgetList.vue'
import IoItem from '@/components/builder/IoItem.vue'
import { useResolvedSelectedInputs } from '@/components/builder/useResolvedSelectedInputs'
import type { ResolvedSelection } from '@/components/builder/useResolvedSelectedInputs'
import DraggableList from '@/components/common/DraggableList.vue'
import { useAppMode } from '@/composables/useAppMode'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import TransformPane from '@/renderer/core/layout/transform/TransformPane.vue'
import { useApp } from '@/scripts/appInstance'
import { DOMWidgetImpl } from '@/scripts/domWidget'
import { nodeTypeValidForApp, useAppModeStore } from '@/stores/appModeStore'
import { renameWidget } from '@/utils/widgetUtil'

type BoundStyle = { top: string; left: string; width: string; height: string }

const appModeStore = useAppModeStore()
const canvasInteractions = useCanvasInteractions()
const canvasStore = useCanvasStore()
const settingStore = useSettingStore()
const workflowStore = useWorkflowStore()
const { t } = useI18n()
const canvas: LGraphCanvas = canvasStore.getCanvas()

const { isSelectMode, isSelectInputsMode, isSelectOutputsMode, isArrangeMode } =
  useAppMode()
const hoveringSelectable = ref(false)

workflowStore.activeWorkflow?.changeTracker?.reset()

const resolvedInputs = useResolvedSelectedInputs()

const outputsWithState = computed<[NodeId, string][]>(() =>
  appModeStore.selectedOutputs.map((nodeId) => [
    nodeId,
    useApp().rootGraph.getNodeById(nodeId)?.title ?? String(nodeId),
  ]),
)

function getHovered(
  e: MouseEvent,
): undefined | [LGraphNode, undefined] | [LGraphNode, IBaseWidget] {
  const { graph } = canvas
  if (!canvas || !graph) return

  if (settingStore.get('Comfy.VueNodes.Enabled')) return undefined
  if (!e) return

  canvas.adjustMouseEvent(e)
  const node = graph.getNodeOnPos(e.canvasX, e.canvasY)
  if (!node) return

  const widget = node.getWidgetOnPos(e.canvasX, e.canvasY, false)

  if (widget || nodeDefinition(node)?.output_node) return [node, widget]
}

function getNodeBounding(nodeId: NodeId) {
  if (settingStore.get('Comfy.VueNodes.Enabled')) return undefined
  const node = useApp().rootGraph.getNodeById(nodeId)
  if (!node) return

  const titleOffset =
    node.title_mode === TitleMode.NORMAL_TITLE ? LiteGraph.NODE_TITLE_HEIGHT : 0

  return {
    width: `${node.size[0]}px`,
    height: `${node.size[1] + titleOffset}px`,
    left: `${node.pos[0]}px`,
    top: `${node.pos[1] - titleOffset}px`,
  }
}

function getWidgetBounding(entry: ResolvedSelection): BoundStyle | undefined {
  if (settingStore.get('Comfy.VueNodes.Enabled')) return undefined
  if (entry.status !== 'resolved') return undefined
  const { node, widget } = entry

  const margin = widget instanceof DOMWidgetImpl ? widget.margin : undefined
  const marginX = margin ?? BaseWidget.margin
  const height =
    (widget.computedHeight !== undefined
      ? widget.computedHeight - 4
      : LiteGraph.NODE_WIDGET_HEIGHT) - (margin ? 2 * margin - 4 : 0)
  return {
    width: `${node.size[0] - marginX * 2}px`,
    height: `${height}px`,
    left: `${node.pos[0] + marginX}px`,
    top: `${node.pos[1] + widget.y + (margin ?? 0)}px`,
  }
}

function removeSelectedWidgetId(widgetId: WidgetId): void {
  const index = appModeStore.selectedInputs.findIndex(([id]) => id === widgetId)
  if (index !== -1) appModeStore.selectedInputs.splice(index, 1)
}

function handleDown(e: MouseEvent) {
  const [node] = getHovered(e) ?? []
  if (!node || e.button > 0) canvasInteractions.forwardEventToCanvas(e)
}
function handleClick(e: MouseEvent) {
  const [node, widget] = getHovered(e) ?? []
  if (
    node?.mode !== LGraphEventMode.ALWAYS ||
    !nodeTypeValidForApp(node.type) ||
    node.has_errors
  )
    return canvasInteractions.forwardEventToCanvas(e)

  if (!widget) {
    if (!isSelectOutputsMode.value) return
    if (!nodeDefinition(node)?.output_node)
      return canvasInteractions.forwardEventToCanvas(e)
    const index = appModeStore.selectedOutputs.findIndex((id) => id === node.id)
    if (index === -1) appModeStore.selectedOutputs.push(node.id)
    else appModeStore.selectedOutputs.splice(index, 1)
    return
  }
  const visibility = widget.visibility ?? deriveWidgetVisibility(widget)
  if (!isSelectInputsMode.value || visibility.surfaces.panel === 'never') return

  const widgetId = widget.widgetId
  if (!widgetId) return
  const index = appModeStore.selectedInputs.findIndex(([id]) => id === widgetId)
  if (index === -1)
    appModeStore.selectedInputs.push([widgetId, widget.name, undefined])
  else appModeStore.selectedInputs.splice(index, 1)
}

function nodeToDisplayTuple(
  n: LGraphNode,
): [NodeId, MaybeRef<BoundStyle> | undefined, boolean] {
  return [
    n.id,
    getNodeBounding(n.id),
    appModeStore.selectedOutputs.some((id) => n.id === id),
  ]
}

const renderedOutputs = computed(() => {
  void appModeStore.selectedOutputs.length
  return canvas
    .graph!.nodes.filter(
      (n) =>
        nodeDefinition(n)?.output_node &&
        n.mode === LGraphEventMode.ALWAYS &&
        !n.has_errors,
    )
    .map(nodeToDisplayTuple)
})
const renderedInputs = computed<[string, MaybeRef<BoundStyle> | undefined][]>(
  () =>
    resolvedInputs.value.map(
      (entry) =>
        [entry.widgetId, getWidgetBounding(entry)] as [
          string,
          MaybeRef<BoundStyle> | undefined,
        ],
    ),
)
</script>
<template>
  <div class="flex h-full flex-col">
    <div
      class="flex h-12 items-center border-b border-border/50 px-4 font-bold"
    >
      {{
        isArrangeMode ? t('nodeHelpPage.inputs') : t('linearMode.builder.title')
      }}
    </div>
    <div class="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <DraggableList
        v-if="isArrangeMode"
        v-model="appModeStore.selectedInputs"
        class="overflow-x-clip"
      >
        <AppModeWidgetList builder-mode />
      </DraggableList>
      <PropertiesAccordionItem
        v-if="isSelectInputsMode"
        :label="t('nodeHelpPage.inputs')"
        enable-empty-state
        :disabled="!appModeStore.selectedInputs.length"
        :tooltip="`${t('linearMode.builder.inputsDesc')}\n${t('linearMode.builder.inputsExample')}`"
      >
        <template #label>
          <div class="flex gap-3">
            {{ t('nodeHelpPage.inputs') }}
            <i class="icon-[lucide--info] bg-muted-foreground" />
          </div>
        </template>
        <template #empty>
          <div
            class="p-4 text-muted-foreground"
            v-text="t('linearMode.builder.promptAddInputs')"
          />
        </template>
        <DraggableList
          v-slot="{ dragClass }"
          v-model="appModeStore.selectedInputs"
        >
          <template v-for="entry in resolvedInputs" :key="entry.widgetId">
            <IoItem
              v-if="entry.status === 'resolved'"
              :class="cn(dragClass, 'my-2 rounded-lg bg-primary/30 p-2')"
              :title="entry.widget.label ?? entry.displayName"
              :sub-title="entry.node.title"
              can-rename
              :remove="() => appModeStore.removeSelectedInput(entry.widget)"
              @rename="renameWidget(entry.widget, entry.node, $event)"
            />
            <IoItem
              v-else
              :class="cn(dragClass, 'my-2 rounded-lg bg-primary/30 p-2')"
              :title="entry.displayName"
              :sub-title="t('linearMode.builder.unknownWidget')"
              :remove="() => removeSelectedWidgetId(entry.widgetId)"
            />
          </template>
        </DraggableList>
      </PropertiesAccordionItem>
      <div
        v-if="isSelectInputsMode && !appModeStore.selectedInputs.length"
        class="m-4 flex flex-1 items-center justify-center rounded-lg border-2 border-dashed border-primary bg-primary/20 text-center text-sm text-primary"
      >
        {{ t('linearMode.builder.inputPlaceholder') }}
      </div>
      <PropertiesAccordionItem
        v-if="isSelectOutputsMode"
        :label="t('nodeHelpPage.outputs')"
        enable-empty-state
        :disabled="!appModeStore.selectedOutputs.length"
        :tooltip="`${t('linearMode.builder.outputsDesc')}\n${t('linearMode.builder.outputsExample')}`"
      >
        <template #label>
          <div class="flex gap-3">
            {{ t('nodeHelpPage.outputs') }}
            <i class="icon-[lucide--info] bg-muted-foreground" />
          </div>
        </template>
        <template #empty>
          <div
            class="p-4 text-muted-foreground"
            v-text="t('linearMode.builder.promptAddOutputs')"
          />
        </template>
        <DraggableList
          v-slot="{ dragClass }"
          v-model="appModeStore.selectedOutputs"
        >
          <IoItem
            v-for="([key, title], index) in outputsWithState"
            :key
            :class="
              cn(
                dragClass,
                'my-2 rounded-lg bg-warning/40 p-2',
                index === 0 && 'ring-2 ring-warning',
              )
            "
            :title
            :sub-title="String(key)"
            :remove="
              () => remove(appModeStore.selectedOutputs, (k) => k === key)
            "
          />
        </DraggableList>
      </PropertiesAccordionItem>
      <div
        v-if="isSelectOutputsMode && !appModeStore.selectedOutputs.length"
        data-testid="builder-output-placeholder"
        class="m-4 flex flex-1 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-warning bg-warning/20 text-center text-sm text-warning"
      >
        {{ t('linearMode.builder.outputPlaceholder') }}
        <span class="font-bold">
          {{ t('linearMode.builder.outputRequiredPlaceholder') }}
        </span>
      </div>
    </div>
  </div>

  <Teleport
    v-if="isSelectMode && !settingStore.get('Comfy.VueNodes.Enabled')"
    to="body"
  >
    <div
      data-testid="builder-selection-overlay"
      :class="
        cn(
          'pointer-events-auto absolute size-full',
          hoveringSelectable ? 'cursor-pointer' : 'cursor-grab',
        )
      "
      @pointerdown="handleDown"
      @pointermove="hoveringSelectable = !!getHovered($event)"
      @click="handleClick"
      @wheel="canvasInteractions.forwardEventToCanvas"
    >
      <TransformPane :canvas="canvasStore.getCanvas()">
        <template v-if="isSelectInputsMode">
          <div
            v-for="[key, style] in renderedInputs"
            :key
            :style="toValue(style)"
            class="fixed rounded-lg bg-primary/30"
          />
        </template>
        <template v-else>
          <div
            v-for="[key, style, isSelected] in renderedOutputs"
            :key
            :style="toValue(style)"
            :class="
              cn(
                'fixed rounded-2xl ring-5 ring-warning',
                !isSelected && 'ring-warning/50',
              )
            "
          >
            <div class="absolute top-0 right-0 size-8 cursor-pointer">
              <div
                v-if="isSelected"
                class="pointer-events-auto absolute -top-1/2 -right-1/2 size-full rounded-lg bg-warning p-2"
                @click.stop="
                  remove(appModeStore.selectedOutputs, (k) => k === key)
                "
                @pointerdown.stop
              >
                <i class="icon-[lucide--check] size-full bg-foreground" />
              </div>
              <div
                v-else
                class="pointer-events-auto absolute -top-1/2 -right-1/2 size-full rounded-lg bg-card ring-4 ring-warning/50 ring-inset"
                @click.stop="appModeStore.selectedOutputs.push(key)"
                @pointerdown.stop
              />
            </div>
          </div>
        </template>
      </TransformPane>
    </div>
  </Teleport>
</template>
