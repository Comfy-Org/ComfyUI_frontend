<template>
  <Teleport to="body" :disabled="!teleported">
    <div
      v-if="matches.length"
      :id="listId"
      ref="floating"
      role="listbox"
      :aria-label="$t('textEditor.suggestions')"
      :style="floatingStyles"
      class="z-overlay w-64 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-lg border border-border bg-background p-1 text-foreground shadow-lg"
      @pointerdown.prevent
      @mousedown.stop
    >
      <div class="px-3 py-2 text-xs text-muted-foreground">
        {{ $t('textEditor.suggestions') }}
      </div>
      <div
        v-for="(match, index) in matches"
        :id="`${listId}-${index}`"
        :key="match.key"
        role="option"
        :aria-selected="index === active"
        :class="
          cn(
            'cursor-pointer rounded-sm px-3 py-2 text-sm',
            index === active && 'bg-accent',
          )
        "
        @pointermove="active = index"
        @click="accept(index)"
      >
        <div class="flex items-center gap-2">
          <i
            v-if="match.color"
            class="size-2 shrink-0 rounded-full"
            :style="{ backgroundColor: match.color }"
            aria-hidden="true"
          />
          {{ match.label }}
        </div>
        <div v-if="match.detail" class="truncate text-xs text-muted-foreground">
          {{ match.detail }}
        </div>
      </div>
    </div>
  </Teleport>
  <span role="status" class="sr-only">
    {{ matches.length ? $t('textEditor.suggestionCount', matches.length) : '' }}
  </span>
</template>

<script setup lang="ts">
import { useId, useTemplateRef, watch, watchEffect } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'
import type {
  TextCompletionProvider,
  WidgetAugmentationTarget,
} from '@/platform/extensions/widgetAugmentation'
import { useTextareaAutocomplete } from '@/renderer/extensions/textEditor/useTextareaAutocomplete'

const {
  element,
  enabled,
  providers,
  widget,
  teleported = false,
} = defineProps<{
  element: () => HTMLTextAreaElement | undefined
  enabled: boolean
  providers: readonly (TextCompletionProvider & { key: string })[]
  widget?: WidgetAugmentationTarget
  teleported?: boolean
}>()

const listId = useId()
const floating = useTemplateRef<HTMLElement>('floating')
const { matches, active, floatingStyles, accept, close, sync } =
  useTextareaAutocomplete({
    element,
    floating,
    enabled: () => enabled,
    providers: () => providers,
    widget: () => widget,
  })

watch(
  active,
  () => {
    floating.value
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: 'nearest' })
  },
  { flush: 'post' },
)

watch(() => providers, sync)
watch(
  [() => widget?.nodeType, () => widget?.widgetName, () => widget?.widgetId],
  close,
)

watchEffect((onCleanup) => {
  const input = element()
  if (!input) return
  const attributes = {
    'aria-autocomplete': 'list',
    'aria-haspopup': 'listbox',
    'aria-controls': matches.value.length ? listId : null,
    'aria-activedescendant': matches.value.length
      ? `${listId}-${active.value}`
      : null,
  }
  const previous = Object.keys(attributes).map(
    (name) => [name, input.getAttribute(name)] as const,
  )
  for (const [name, value] of Object.entries(attributes)) {
    if (value === null) input.removeAttribute(name)
    else input.setAttribute(name, value)
  }
  onCleanup(() => {
    for (const [name, value] of previous) {
      if (value === null) input.removeAttribute(name)
      else input.setAttribute(name, value)
    }
  })
})
</script>
