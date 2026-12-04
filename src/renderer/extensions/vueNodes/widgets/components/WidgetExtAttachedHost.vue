<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { getExtensionNodeId } from '@/platform/extApi/nodeIdentity'
import { documentUidForGraphId } from '@/platform/extApi/registryAccess'
import type {
  AttachedWidgetDefinition,
  JsonValue,
  PackId,
  ThemeTokens,
  WidgetBinding,
  WidgetId as ExtWidgetId
} from '@/platform/extApi/types'
import { useThemeStore } from '@/platform/theme/themeStore'

const { packId, definition, node } = defineProps<{
  packId: PackId
  definition: AttachedWidgetDefinition
  node: LGraphNode
}>()

const containerRef = ref<HTMLElement>()
const themeStore = useThemeStore()
let mountController: AbortController | null = null
let localValue: JsonValue | undefined

function toSafeJson(value: unknown): JsonValue | undefined {
  if (value === undefined) return undefined
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'boolean'
  ) {
    return value
  }
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0
  try {
    return JSON.parse(JSON.stringify(value)) as JsonValue
  } catch {
    return undefined
  }
}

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

function mountAttachedWidget(): void {
  mountController?.abort()
  mountController = null
  const container = containerRef.value
  if (!container || !node.graph) return
  container.replaceChildren()

  const controller = new AbortController()
  mountController = controller
  const extNodeId = getExtensionNodeId(node.graph, node)
  const docUid = documentUidForGraphId(node.graph.rootGraph.id)
  const changeListeners = new Set<(next: JsonValue | undefined) => void>()
  const themeListeners = new Set<(theme: ThemeTokens) => void>()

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
      stopThemeWatch()
      changeListeners.clear()
      themeListeners.clear()
    },
    { once: true }
  )

  const binding: WidgetBinding = {
    documentUid: docUid,
    nodeId: extNodeId,
    widgetId: `${extNodeId}:${packId}:${definition.id}` as ExtWidgetId,
    name: definition.id,
    options: {},
    get theme() {
      return readThemeTokens()
    },
    getValue: () => localValue,
    getSiblingValue: (siblingName) => {
      const sibling = node.widgets?.find((w) => w.name === siblingName)
      return sibling ? toSafeJson(sibling.value) : undefined
    },
    setValue: (next) => {
      localValue = next
      for (const listener of changeListeners) listener(next)
      return true
    },
    onChange: (listener) => {
      changeListeners.add(listener)
      return () => changeListeners.delete(listener)
    },
    onThemeChange: (listener) => {
      themeListeners.add(listener)
      return () => themeListeners.delete(listener)
    }
  }

  definition.render(container, binding, controller.signal)
}

function onWheel(event: WheelEvent): void {
  if (definition.interaction?.captureWheel) {
    event.stopPropagation()
  }
}

function onPointerDown(event: PointerEvent): void {
  if (definition.interaction?.captureDrag) {
    event.stopPropagation()
  }
}

onMounted(mountAttachedWidget)
watch(() => [packId, definition.id, node], mountAttachedWidget)
onBeforeUnmount(() => {
  mountController?.abort()
  mountController = null
})
</script>

<template>
  <div
    ref="containerRef"
    :data-ext-attached-widget="`${packId}:${definition.id}`"
    class="ext-attached-widget px-2 py-1"
    :style="{
      minHeight: definition.sizing?.minHeight
        ? `${definition.sizing.minHeight}px`
        : undefined,
      maxHeight: definition.sizing?.maxHeight
        ? `${definition.sizing.maxHeight}px`
        : undefined
    }"
    @wheel="onWheel"
    @pointerdown="onPointerDown"
  />
</template>
