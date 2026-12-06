<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { NodeId as GraphNodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId as GraphWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetValue as GraphWidgetValue } from '@comfyorg/graph-model/widgetValue'
import type {
  OwnedAttachedWidget,
  OwnedWidgetRenderer
} from '@/platform/extApiEcs/registries'
import {
  createEcsAttachedWidgetBinding,
  createEcsWidgetBinding,
  getEcsWidgetRenderer
} from '@/platform/extApiEcs/registryAccess'
import type {
  WidgetInteractionSpec,
  WidgetRendererBinding,
  WidgetSizingSpec,
  WidgetValue as EcsWidgetValue
} from '@/platform/extApiEcs/types'
import {
  widgetName as readWidgetName,
  widgetType as readWidgetType
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'

const props = defineProps<{
  attached?: OwnedAttachedWidget
  widgetId?: GraphWidgetId
  widgetType?: string
  widgetName?: string
  nodeId?: GraphNodeId | string
  nodeType?: string
}>()

const modelValue = defineModel<GraphWidgetValue>({ default: undefined })
const containerRef = ref<HTMLElement>()
let mountController: AbortController | null = null

const resolvedWidgetType = computed(
  () =>
    props.widgetType ??
    (props.widgetId ? (readWidgetType(props.widgetId) ?? '') : '')
)

const resolvedWidgetName = computed(
  () =>
    props.widgetName ??
    (props.widgetId ? (readWidgetName(props.widgetId) ?? '') : '')
)

const resolvedRenderer = computed<OwnedWidgetRenderer | undefined>(() =>
  props.attached ? undefined : getEcsWidgetRenderer(resolvedWidgetType.value)
)

const activeSizing = computed<WidgetSizingSpec | undefined>(
  () =>
    props.attached?.contribution.sizing ??
    resolvedRenderer.value?.contribution.sizing
)

const activeInteraction = computed<WidgetInteractionSpec | undefined>(
  () =>
    props.attached?.contribution.interaction ??
    resolvedRenderer.value?.contribution.interaction
)

const hostKey = computed(() => {
  if (props.attached) {
    return `${props.attached.packId}:${props.attached.contribution.id}`
  }
  const renderer = resolvedRenderer.value
  return renderer
    ? `${renderer.packId}:${renderer.contribution.widgetType}`
    : undefined
})

const containerStyle = computed(() => ({
  minHeight: activeSizing.value?.minHeight
    ? `${activeSizing.value.minHeight}px`
    : undefined,
  maxHeight: activeSizing.value?.maxHeight
    ? `${activeSizing.value.maxHeight}px`
    : undefined
}))

function createWrappedWidgetBinding(
  nodeId: string,
  name: string,
  type: string,
  signal: AbortSignal
): WidgetRendererBinding {
  const base = createEcsWidgetBinding(nodeId, name, type)
  return {
    get docUid() {
      return base.docUid
    },
    nodeId: base.nodeId,
    widgetName: base.widgetName,
    get options() {
      return base.options
    },
    get theme() {
      return base.theme
    },
    getValue: () =>
      modelValue.value !== undefined
        ? (modelValue.value as EcsWidgetValue)
        : base.getValue(),
    getSiblingValue: (sibling) => base.getSiblingValue(sibling),
    setValue: (value, opts) => {
      if (signal.aborted) return
      modelValue.value = value as GraphWidgetValue
      base.setValue(value, opts)
    },
    dispatch: (action, payload) => base.dispatch(action, payload),
    onChange: (listener) => base.onChange(listener),
    onThemeChange: (listener) => base.onThemeChange(listener)
  }
}

function unmountHost(): void {
  mountController?.abort()
  mountController = null
  containerRef.value?.replaceChildren()
}

function mountHost(): void {
  unmountHost()
  const container = containerRef.value
  const rawNodeId = props.nodeId
  if (!container || rawNodeId === undefined || rawNodeId === null) return

  const controller = new AbortController()
  mountController = controller

  if (props.attached) {
    const binding = createEcsAttachedWidgetBinding(rawNodeId, props.nodeType)
    props.attached.contribution.render(container, binding, controller.signal)
    return
  }

  const renderer = resolvedRenderer.value
  if (!renderer) return

  const defaultVal = renderer.contribution.defaultValue
  if (modelValue.value === undefined && defaultVal !== undefined) {
    modelValue.value = defaultVal as GraphWidgetValue
  }

  const binding = createWrappedWidgetBinding(
    String(rawNodeId),
    resolvedWidgetName.value,
    resolvedWidgetType.value,
    controller.signal
  )
  renderer.contribution.render(container, binding, controller.signal)
}

function onWheel(event: WheelEvent): void {
  if (activeInteraction.value?.captureWheel) {
    event.stopPropagation()
  }
}

function onPointerDown(event: PointerEvent): void {
  if (activeInteraction.value?.captureDrag) {
    event.stopPropagation()
  }
}

onMounted(mountHost)
watch(
  () => [
    props.attached?.packId,
    props.attached?.contribution.id,
    props.widgetId,
    props.widgetType,
    props.widgetName,
    props.nodeId
  ],
  mountHost
)
onBeforeUnmount(unmountHost)
</script>

<template>
  <div
    ref="containerRef"
    :data-ext-ecs-attached-widget="props.attached ? hostKey : undefined"
    :data-ext-ecs-widget-renderer="props.attached ? undefined : hostKey"
    class="ext-ecs-widget-host flex size-full flex-col px-2 py-1"
    :style="containerStyle"
    @wheel="onWheel"
    @pointerdown="onPointerDown"
  />
</template>
