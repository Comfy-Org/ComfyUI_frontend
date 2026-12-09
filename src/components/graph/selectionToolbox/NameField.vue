<template>
  <form
    ref="root"
    data-testid="name-field"
    class="flex h-8 items-center gap-2 pl-2"
    @submit.prevent="emit('submit', text)"
    @keydown.escape="onRootEscape"
  >
    <i
      aria-hidden="true"
      :class="names.icon"
      class="shrink-0 text-muted-foreground"
    />
    <span
      aria-hidden="true"
      class="text-xs whitespace-nowrap text-muted-foreground"
    >
      {{ names.label }}
    </span>
    <input
      ref="input"
      v-model="text"
      type="text"
      :aria-label="names.label"
      :placeholder="names.label"
      class="w-48 min-w-0 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
    />
    <Button
      type="submit"
      size="icon"
      variant="inverted"
      :aria-label="t('g.save')"
    >
      <i aria-hidden="true" class="icon-[lucide--check]" />
    </Button>
  </form>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useEventListener } from '@vueuse/core'
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { registerEscapeOverride } from '@/platform/keybindings/escapeOverride'

const { value, edits } = defineProps<{
  value: string
  edits: 'linkName' | 'slotLabel'
}>()
const emit = defineEmits<{ submit: [value: string]; cancel: [] }>()

const { t } = useI18n()
const names = computed(() =>
  edits === 'slotLabel'
    ? {
        label: t('contextMenu.Rename Slot'),
        icon: 'icon-[lucide--text-cursor-input]',
      }
    : { label: t('contextMenu.Name Output'), icon: 'icon-[lucide--tag]' },
)
const root = useTemplateRef<HTMLElement>('root')
const input = useTemplateRef<HTMLInputElement>('input')
const text = ref(value)

let unregisterEscapeOverride: (() => void) | undefined

function handleEscapeOverride(event: KeyboardEvent): boolean {
  if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented)
    return false
  event.preventDefault()
  emit('cancel')
  return true
}

onMounted(() => {
  input.value?.select()
  unregisterEscapeOverride = registerEscapeOverride(handleEscapeOverride)
})

onUnmounted(() => {
  unregisterEscapeOverride?.()
})

useEventListener(
  window,
  'pointerdown',
  (event: PointerEvent) => {
    const target = event.target
    if (root.value && target instanceof Node && !root.value.contains(target))
      emit('cancel')
  },
  true,
)

function onRootEscape(event: KeyboardEvent): void {
  if (event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  emit('cancel')
}
</script>
