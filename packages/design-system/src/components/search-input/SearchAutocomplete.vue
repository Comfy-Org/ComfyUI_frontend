<template>
  <ComboboxRoot
    ref="comboboxRef"
    v-model:open="isOpen"
    v-model="selectedKeys"
    data-slot="search-autocomplete"
    :multiple
    ignore-filter
    :reset-search-term-on-blur="false"
    :reset-search-term-on-select="false"
    :disabled
    :open-on-focus
    :open-on-click="openOnFocus"
    :class="className"
    @highlight="onHighlight"
  >
    <ComboboxAnchor
      :class="
        cn(
          searchInputVariants({ size }),
          disabled && 'pointer-events-none opacity-50',
          anchorClass,
        )
      "
      @click="focus"
      @keydown.capture="keepShiftSelectionNative"
    >
      <slot name="leading" />
      <Button
        v-if="modelValue"
        :class="cn('absolute', sizeConfig.clearPos)"
        variant="textonly"
        size="icon-sm"
        :aria-label="clearLabel"
        @click.stop="clearSearch"
      >
        <i :class="cn('icon-[lucide--x]', sizeConfig.icon)" />
      </Button>
      <i
        v-else-if="loading"
        :class="
          cn(
            'pointer-events-none absolute icon-[lucide--loader-circle] animate-spin',
            sizeConfig.iconPos,
            sizeConfig.icon,
          )
        "
      />
      <i
        v-else
        :class="
          cn(
            'pointer-events-none absolute',
            sizeConfig.iconPos,
            sizeConfig.icon,
            icon,
          )
        "
      />

      <ComboboxInput
        :id="inputId"
        ref="inputRef"
        v-model="modelValue"
        :class="
          cn(
            'h-full min-w-0 flex-1 border-none bg-transparent outline-none',
            sizeConfig.inputPl,
            sizeConfig.inputText,
            inputClass,
          )
        "
        :placeholder
        :aria-label="accessibleLabel"
        v-bind="
          activeDescendantId && {
            'aria-activedescendant': activeDescendantId,
            'aria-owns': activeDescendantOwnerId ?? activeDescendantId,
          }
        "
        :auto-focus="autofocus"
        @compositionstart="isComposing = true"
        @compositionend="isComposing = false"
        @keydown.enter="onEnterKey"
      />
    </ComboboxAnchor>

    <ComboboxPortal :key="Number(isOpen)">
      <ComboboxContent
        v-if="suggestions.length > 0"
        position="popper"
        :side-offset="4"
        :collision-padding="8"
        :style="contentStyle"
        :class="
          cn(
            'z-overlay max-h-60 w-(--reka-combobox-trigger-width) overflow-y-auto',
            'rounded-lg border bg-background p-1 shadow-lg',
          )
        "
      >
        <ComboboxItem
          v-for="(suggestion, index) in suggestions"
          :key="suggestionKey(suggestion, index)"
          :value="suggestionValue(suggestion, index)"
          :data-suggestion-index="index"
          :aria-label="multiple ? undefined : suggestionLabel(suggestion)"
          :class="
            cn(
              'cursor-pointer rounded-sm px-3 py-2 text-sm outline-none',
              'data-highlighted:bg-accent',
              multiple && 'flex items-center gap-2',
            )
          "
          @select="onSelectSuggestion(suggestion, $event)"
        >
          <slot name="suggestion" :suggestion>
            {{ suggestionLabel(suggestion) }}
          </slot>
          <ComboboxItemIndicator
            v-if="multiple"
            class="ml-auto flex shrink-0 items-center justify-center"
          >
            <i
              class="icon-[lucide--check] text-foreground"
              aria-hidden="true"
            />
          </ComboboxItemIndicator>
        </ComboboxItem>
      </ComboboxContent>
    </ComboboxPortal>
  </ComboboxRoot>
</template>

<script setup lang="ts" generic="T">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import {
  ComboboxAnchor,
  ComboboxContent,
  ComboboxInput,
  ComboboxItem,
  ComboboxItemIndicator,
  ComboboxRoot,
  ComboboxPortal,
} from 'reka-ui'
import type { HTMLAttributes, StyleValue } from 'vue'
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'

import type { SearchInputVariants } from './searchInput.variants'
import {
  searchInputSizeConfig,
  searchInputVariants,
} from './searchInput.variants'

const {
  placeholder,
  accessibleLabel,
  clearLabel,
  icon = 'icon-[lucide--search]',
  autofocus = false,
  inputId,
  loading = false,
  disabled = false,
  openOnFocus = false,
  updateModelOnSelect = true,
  size = 'md',
  suggestions = [],
  optionLabel,
  optionKey,
  class: className,
  anchorClass,
  inputClass,
  activeDescendantId,
  activeDescendantOwnerId,
  contentStyle,
} = defineProps<{
  placeholder?: string
  accessibleLabel: string
  clearLabel: string
  icon?: string
  autofocus?: boolean
  inputId?: string
  loading?: boolean
  disabled?: boolean
  openOnFocus?: boolean
  updateModelOnSelect?: boolean
  size?: SearchInputVariants['size']
  suggestions?: T[]
  optionLabel?: keyof T & string
  optionKey?: keyof T & string
  class?: HTMLAttributes['class']
  anchorClass?: HTMLAttributes['class']
  inputClass?: HTMLAttributes['class']
  /** Id of an outside element (such as a chip) to own and report as the input's active descendant instead of the highlighted option. */
  activeDescendantId?: string
  /** Id of the element the input owns when it differs from the active descendant, such as a list that contains the active item. */
  activeDescendantOwnerId?: string
  contentStyle?: StyleValue
}>()

const emit = defineEmits<{
  select: [item: T]
  highlight: [item: T | undefined]
}>()

const sizeConfig = computed(() => searchInputSizeConfig[size])
const selectedKeys = defineModel<string[]>('selectedKeys')
const multiple = computed(() => selectedKeys.value !== undefined)

const modelValue = defineModel<string>({ required: true })

const comboboxRef = useTemplateRef('comboboxRef')
const inputRef = ref<InstanceType<typeof ComboboxInput> | null>(null)
const isOpen = ref(false)
let stayClosed = false
let lastPicked: T | undefined
const isComposing = ref(false)

function focus({ keepClosed = false }: { keepClosed?: boolean } = {}) {
  inputRef.value?.$el?.focus()
  if (!keepClosed) return
  isOpen.value = false
  stayClosed = true
}

function open() {
  isOpen.value = true
}

defineExpose({ focus, open })

function clearSearch() {
  modelValue.value = ''
  focus()
}

function getItemProperty(item: T, key: keyof T & string): string {
  if (typeof item === 'object' && item !== null) {
    return String(item[key])
  }
  return String(item)
}

function suggestionLabel(item: T): string {
  if (optionLabel) return getItemProperty(item, optionLabel)
  return String(item)
}

function suggestionKey(item: T, index: number): string {
  if (optionKey) return getItemProperty(item, optionKey)
  return `${suggestionLabel(item)}-${index}`
}

function suggestionValue(item: T, index: number): string {
  return multiple.value ? suggestionKey(item, index) : suggestionLabel(item)
}

function isInputFocused() {
  return document.activeElement === inputRef.value?.$el
}

function onSelectSuggestion(item: T, event: Event) {
  if (!multiple.value) {
    event.preventDefault()
    isOpen.value = false
  }
  lastPicked = modelValue.value ? item : undefined
  if (updateModelOnSelect) modelValue.value = suggestionLabel(item)
  emit('select', item)
}

function onHighlight(payload: { ref: HTMLElement } | undefined) {
  const index = Number(payload?.ref.dataset.suggestionIndex)
  emit('highlight', Number.isInteger(index) ? suggestions[index] : undefined)
}

function keepShiftSelectionNative(e: KeyboardEvent) {
  if (e.target !== inputRef.value?.$el) return
  if (e.shiftKey && (e.key === 'Home' || e.key === 'End')) e.stopPropagation()
}

function onEnterKey(e: KeyboardEvent) {
  if (isComposing.value) {
    e.preventDefault()
    e.stopPropagation()
  }
}

watch(isOpen, (open) => {
  if (open) stayClosed = false
})

watch(
  () => suggestions,
  async (items) => {
    isOpen.value =
      items.length > 0 &&
      !stayClosed &&
      (!multiple.value || isInputFocused()) &&
      (!!modelValue.value || openOnFocus)
    if (!isOpen.value) return
    const pickedIndex =
      lastPicked === undefined || modelValue.value
        ? -1
        : items.indexOf(lastPicked)
    lastPicked = undefined
    await nextTick()
    if (multiple.value && pickedIndex >= 0)
      comboboxRef.value?.highlightItem?.(
        suggestionValue(items[pickedIndex], pickedIndex),
      )
    else comboboxRef.value?.highlightFirstItem?.()
  },
)
</script>
