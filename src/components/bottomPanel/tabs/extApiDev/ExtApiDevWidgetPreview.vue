<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

import {
  extRegistryVersion,
  getExtWidgetType
} from '@/platform/extApi/registryAccess'
import type {
  DocumentUid,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetBinding,
  WidgetId
} from '@/platform/extApi/types'

const { widgetType } = defineProps<{
  widgetType: string
}>()

const S = {
  inactive: 'Activate the owning simulacrum pack to mount this widget.',
  valueHeading: 'Live widget JSON'
} as const

const PREVIEW_THEME: ThemeTokens = {
  surface: '#18181b',
  surfaceHover: '#27272a',
  border: '#3f3f46',
  text: '#f4f4f5',
  textMuted: '#a1a1aa',
  accent: '#3b82f6'
}

const hostRef = ref<HTMLElement>()
const isRegistered = ref(false)
const liveJson = ref('')

let mountController: AbortController | null = null

function teardown(): void {
  mountController?.abort()
  mountController = null
  hostRef.value?.replaceChildren()
}

function mountPreview(): void {
  teardown()
  const registered = getExtWidgetType(widgetType)
  isRegistered.value = Boolean(registered)
  if (!registered || !hostRef.value) {
    liveJson.value = ''
    return
  }

  let currentValue: JsonValue | undefined = registered.definition.defaultValue
  liveJson.value = JSON.stringify(currentValue ?? null, null, 2)

  const controller = new AbortController()
  mountController = controller
  const listeners = new Set<(next: JsonValue | undefined) => void>()

  const binding: WidgetBinding = {
    documentUid: 'doc:devtools-sandbox' as DocumentUid,
    nodeId: 'devtools-node' as NodeId,
    widgetId: `devtools:${widgetType}` as WidgetId,
    name: widgetType.toLowerCase(),
    options: {},
    theme: PREVIEW_THEME,
    getValue: () => currentValue,
    setValue(next, _options) {
      if (controller.signal.aborted) return false
      currentValue = next
      liveJson.value = JSON.stringify(next, null, 2)
      for (const listener of listeners) listener(next)
      return true
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    onThemeChange: () => () => {}
  }

  controller.signal.addEventListener('abort', () => listeners.clear(), {
    once: true
  })

  registered.definition.render(hostRef.value, binding, controller.signal)
}

onMounted(mountPreview)
onBeforeUnmount(teardown)
watch([() => widgetType, () => extRegistryVersion.value], mountPreview)
</script>

<template>
  <div class="flex flex-col gap-2">
    <div ref="hostRef" class="min-h-16" />
    <p v-if="!isRegistered" class="text-xs text-muted-foreground">
      {{ S.inactive }}
    </p>
    <div v-else class="flex flex-col gap-1">
      <span class="text-2xs font-medium text-muted-foreground">
        {{ S.valueHeading }}
      </span>
      <pre
        class="max-h-28 overflow-auto rounded-sm border border-border bg-secondary/40 p-2 font-mono text-2xs text-foreground"
        >{{ liveJson }}</pre>
    </div>
  </div>
</template>
