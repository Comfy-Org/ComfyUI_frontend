<template>
  <ComboboxRoot
    data-slot="search-input"
    :open="false"
    ignore-filter
    :disabled
    :class="className"
  >
    <ComboboxAnchor
      :class="
        cn(
          searchInputVariants({ size, invalid }),
          disabled && 'pointer-events-none opacity-50',
        )
      "
      @click="focus"
    >
      <slot
        name="trailing"
        :icon-class="sizeConfig.icon"
        :position-class="sizeConfig.iconPos"
      >
        <Button
          v-if="modelValue"
          :class="cn('absolute', sizeConfig.clearPos)"
          variant="textonly"
          size="icon-sm"
          :disabled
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
      </slot>

      <ComboboxInput
        ref="inputRef"
        v-model="modelValue"
        :class="
          cn(
            'size-full border-none bg-transparent outline-none',
            sizeConfig.inputPl,
            sizeConfig.inputText,
          )
        "
        :placeholder
        :aria-label="accessibleLabel"
        :aria-invalid="invalid"
        :auto-focus="autofocus"
        @blur="emit('blur')"
      />
    </ComboboxAnchor>
  </ComboboxRoot>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { watchDebounced } from '@vueuse/core'
import { ComboboxAnchor, ComboboxInput, ComboboxRoot } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { computed, ref } from 'vue'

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
  debounceTime = 300,
  autofocus = false,
  loading = false,
  invalid = false,
  disabled = false,
  size = 'md',
  class: className,
} = defineProps<{
  placeholder?: string
  accessibleLabel: string
  clearLabel: string
  icon?: string
  debounceTime?: number
  autofocus?: boolean
  loading?: boolean
  invalid?: boolean
  disabled?: boolean
  size?: SearchInputVariants['size']
  class?: HTMLAttributes['class']
}>()

const emit = defineEmits<{
  search: [value: string]
  blur: []
}>()

const sizeConfig = computed(() => searchInputSizeConfig[size])

const modelValue = defineModel<string>({ required: true })

const inputRef = ref<InstanceType<typeof ComboboxInput> | null>(null)

function focus() {
  const el: unknown = inputRef.value?.$el
  if (el instanceof HTMLElement) el.focus()
}

defineExpose({ focus })

function clearSearch() {
  modelValue.value = ''
  focus()
}

watchDebounced(
  modelValue,
  (value: string) => {
    emit('search', value)
  },
  { debounce: debounceTime },
)
</script>
