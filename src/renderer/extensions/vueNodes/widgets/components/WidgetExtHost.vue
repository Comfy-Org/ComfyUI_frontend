<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { NodeId as GraphNodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId as GraphWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  extRegistryVersion,
  getExtEphemeralWriter,
  getExtWidgetType,
  setExtWidgetValue
} from '@/platform/extApi/registryAccess'
import { toSafeJsonValue } from '@/platform/extApi/schema'
import { documentOfRoot, idOf } from '@/platform/nodeApi/shared/identities'
import type {
  JsonValue,
  NodeId as ExtNodeId,
  PackId,
  ThemeTokens,
  WidgetBinding,
  WidgetId as ExtWidgetId
} from '@/platform/extApi/types'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  widgetName,
  widgetOptions,
  widgetType
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'

const { widgetId, nodeId } = defineProps<{
  widgetId: GraphWidgetId
  nodeId?: GraphNodeId
}>()

const modelValue = defineModel<WidgetValue>()
const containerRef = ref<HTMLElement>()
const captureWheel = ref(false)
const canvasStore = useCanvasStore()
const themeStore = useThemeStore()

let mountController: AbortController | null = null

function pickToken(
  tokens: Record<string, string | undefined>,
  keys: readonly string[],
  fallback: string
): string {
  for (const key of keys) {
    const value = tokens[key]
    if (value) return value
  }
  return fallback
}

function readThemeTokens(): ThemeTokens {
  const tokens = themeStore.activeTheme.cssTokens as Record<
    string,
    string | undefined
  >
  return {
    surface: pickToken(tokens, ['input', 'background'], '#1e1e1e'),
    surfaceHover: pickToken(tokens, ['accent', 'muted'], '#2a2a2a'),
    border: pickToken(tokens, ['border', 'node-border'], '#3f3f46'),
    text: pickToken(tokens, ['foreground', 'node-foreground'], '#e4e4e7'),
    textMuted: pickToken(tokens, ['muted-foreground'], '#a1a1aa'),
    accent: pickToken(tokens, ['primary'], '#3b82f6')
  }
}

function isJsonRecord(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readSiblingWidgetValue(
  lgNode: LGraphNode,
  siblingName: string
): JsonValue | undefined {
  const sibling = lgNode.widgets?.find((w) => w.name === siblingName)
  return sibling ? toSafeJsonValue(sibling.value) : undefined
}

interface BoundNode {
  readonly graph: LGraph
  readonly lgNode: LGraphNode
  readonly extNodeId: ExtNodeId
}

function createWidgetBinding(
  controller: AbortController,
  packId: PackId,
  { graph, lgNode, extNodeId }: BoundNode
): WidgetBinding {
  const changeListeners = new Set<(next: JsonValue | undefined) => void>()
  const themeListeners = new Set<(theme: ThemeTokens) => void>()

  const stopValueWatch = watch(
    () => modelValue.value,
    (next) => {
      const safe = toSafeJsonValue(next)
      for (const listener of changeListeners) listener(safe)
    }
  )

  const stopThemeWatch = watch(
    () => themeStore.activeTheme,
    () => {
      const nextTheme = readThemeTokens()
      for (const listener of themeListeners) listener(nextTheme)
    }
  )

  controller.signal.addEventListener(
    'abort',
    () => {
      stopValueWatch()
      stopThemeWatch()
      changeListeners.clear()
      themeListeners.clear()
    },
    { once: true }
  )

  const rawOptions = toSafeJsonValue(widgetOptions(widgetId))
  const optionsRecord: Readonly<Record<string, JsonValue>> = isJsonRecord(
    rawOptions
  )
    ? rawOptions
    : {}

  const docUid = documentOfRoot(graph.rootGraph)
  const name = widgetName(widgetId) ?? ''

  return {
    documentUid: docUid,
    nodeId: extNodeId,
    widgetId: String(widgetId) as ExtWidgetId,
    name,
    options: optionsRecord,
    theme: readThemeTokens(),
    get ephemeral() {
      return getExtEphemeralWriter(packId, docUid)
    },
    getValue: () => toSafeJsonValue(modelValue.value),
    getSiblingValue: (siblingName) =>
      readSiblingWidgetValue(lgNode, siblingName),
    setValue: (value, options) => {
      if (controller.signal.aborted) return false
      if (
        options?.coalesceKey &&
        name &&
        setExtWidgetValue(docUid, extNodeId, name, value, options)
      ) {
        return true
      }
      modelValue.value = value as WidgetValue
      return true
    },
    onChange(listener) {
      changeListeners.add(listener)
      return () => changeListeners.delete(listener)
    },
    onThemeChange(listener) {
      themeListeners.add(listener)
      return () => themeListeners.delete(listener)
    }
  }
}

function unmountRenderer(): void {
  mountController?.abort()
  mountController = null
  containerRef.value?.replaceChildren()
}

function mountRenderer(): void {
  unmountRenderer()
  const el = containerRef.value
  const typeName = widgetType(widgetId)
  const graph = canvasStore.currentGraph
  const lgNode = nodeId === undefined ? undefined : graph?.getNodeById(nodeId)
  const extNodeId = lgNode && idOf(lgNode)
  if (!el || !typeName || !graph || !lgNode || !extNodeId) return
  const registered = getExtWidgetType(typeName)
  if (!registered) return

  captureWheel.value = registered.definition.interaction?.captureWheel === true
  const controller = new AbortController()
  mountController = controller
  const binding = createWidgetBinding(controller, registered.packId, {
    graph,
    lgNode,
    extNodeId
  })

  const defaultVal = registered.definition.defaultValue
  if (modelValue.value === undefined && defaultVal !== undefined) {
    modelValue.value = defaultVal as WidgetValue
  }

  registered.definition.render(el, binding, controller.signal)
}

onMounted(mountRenderer)
onBeforeUnmount(unmountRenderer)
watch([() => widgetId, () => extRegistryVersion.value], mountRenderer)
</script>

<template>
  <div
    ref="containerRef"
    data-part="widget-ext-host"
    :data-capture-wheel="captureWheel ? 'true' : undefined"
    class="flex size-full flex-col *:flex-1"
    @pointerdown.stop
    @pointermove.stop
    @pointerup.stop
  />
</template>
