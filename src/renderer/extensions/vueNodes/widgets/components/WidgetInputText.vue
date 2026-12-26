<template>
  <WidgetLayoutField
    data-testid="widget-text-row"
    :widget-id
    :display-label
    :input-id
    :value-text="modelValue"
    full-width-control
    :root-class="
      cn(
        !isReadOnly && 'hover:bg-muted',
        size === 'large' && 'py-3 text-sm',
        invalid && 'border border-destructive',
      )
    "
  >
    <Loader
      v-if="loading"
      size="sm"
      class="absolute top-1/2 left-3 z-10 -translate-y-1/2 text-foreground"
    />
    <Input
      v-bind="filteredProps"
      :id="inputId"
      v-model="modelValue"
      :class="
        cn(
          WidgetInputBaseClass,
          'h-auto min-w-[4ch] truncate',
          size === 'large' ? 'py-3' : 'text-xs',
          'absolute inset-0 h-full px-2 text-right not-disabled:bg-transparent focus-visible:ring-0 aria-invalid:ring-0',
          loading && 'pl-9',
        )
      "
      :size="1"
      data-part="widget-text-input"
      :data-size="size"
      :aria-label="widgetName(widgetId)"
      :aria-invalid="invalid || undefined"
      :readonly="isReadOnly"
      @focus="editSession.start"
      @blur="editSession.end"
      @keydown.enter="editSession.commitAndContinue"
    />
  </WidgetLayoutField>
</template>

<script setup lang="ts">
import Input from '@comfyorg/design-system/input/Input'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, useId } from 'vue'

import Loader from '@/components/loader/Loader.vue'
import { useWidgetEditSession } from '@/renderer/extensions/vueNodes/widgets/composables/useWidgetEditSession'
import {
  beginWidgetValueEdit,
  widgetName,
  widgetOptions,
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import {
  INPUT_EXCLUDED_PROPS,
  filterWidgetProps,
} from '@/utils/widgetPropFilter'

import { WidgetInputBaseClass } from './layout'
import WidgetLayoutField from './layout/WidgetLayoutField.vue'

const {
  widgetId,
  displayLabel,
  size = 'medium',
  invalid = false,
  loading = false,
} = defineProps<{
  widgetId: WidgetId
  displayLabel?: string
  size?: 'medium' | 'large'
  invalid?: boolean
  loading?: boolean
}>()

const options = computed(() => widgetOptions(widgetId))

const modelValue = defineModel<string>({ default: '' })
const inputId = useId()

const editSession = useWidgetEditSession(() => beginWidgetValueEdit(widgetId))

const filteredProps = computed(() =>
  filterWidgetProps(options.value, INPUT_EXCLUDED_PROPS),
)

const isReadOnly = computed(() =>
  Boolean(options.value.read_only || options.value.disabled),
)
</script>
