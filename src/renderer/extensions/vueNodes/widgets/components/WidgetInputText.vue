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
    <button
      v-if="pathProvider"
      :id="inputId"
      type="button"
      :aria-label="widgetName(widgetId)"
      :disabled="isReadOnly"
      class="absolute inset-0 h-full w-full truncate px-2 text-right text-xs"
      data-part="widget-text-input"
      :data-size="size"
      @pointerdown.stop
      @click.stop="openPathEditor"
    >
      {{ modelValue || $t('pathCompletion.title') }}
    </button>
    <Input
      v-else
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
    />
    <PathCompletionDialog
      v-if="session && pathProvider && pathTarget"
      :provider="pathProvider"
      :widget="pathTarget"
      :initial-value="session.value"
      :label="pathLabel"
      :maxlength
      @close="session = undefined"
      @confirm="confirmPath"
    />
  </WidgetLayoutField>
</template>

<script setup lang="ts">
import { computed, shallowRef, useId, watch } from 'vue'

import Loader from '@/components/loader/Loader.vue'
import Input from '@comfyorg/design-system/input/Input'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useWidgetAugmentations } from '@/platform/extensions/useWidgetAugmentations'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import PathCompletionDialog from '@/renderer/extensions/PathCompletionDialog.vue'
import {
  widgetHostNodeLocatorId,
  widgetLabel,
  widgetName,
  widgetOptions,
  widgetRootGraphId,
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { cn } from '@comfyorg/tailwind-utils'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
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
  nodeType,
} = defineProps<{
  widgetId: WidgetId
  displayLabel?: string
  size?: 'medium' | 'large'
  invalid?: boolean
  loading?: boolean
  nodeType?: string
}>()

const options = computed(() => widgetOptions(widgetId))

const modelValue = defineModel<string>({ default: '' })
const inputId = useId()

const filteredProps = computed(() =>
  filterWidgetProps(options.value, INPUT_EXCLUDED_PROPS),
)

const isReadOnly = computed(() =>
  Boolean(options.value.read_only || options.value.disabled),
)

const { widget: pathTarget, contributions } = useWidgetAugmentations(() => {
  return nodeType
    ? {
        nodeType,
        widgetName: widgetName(widgetId),
        nodeLocator: widgetHostNodeLocatorId(widgetId),
        rootGraphId: widgetRootGraphId(widgetId),
      }
    : undefined
})
const pathProvider = computed(() => {
  const providers = contributions.value.flatMap(({ augmentation }) =>
    augmentation.kind === 'path-completion' ? [augmentation] : [],
  )
  return providers.length === 1 ? providers[0] : undefined
})
const session = shallowRef<{ value: string }>()
const pathLabel = computed(
  () => displayLabel || widgetLabel(widgetId) || widgetName(widgetId),
)
const maxlength = computed(() =>
  'maxlength' in filteredProps.value &&
  typeof filteredProps.value.maxlength === 'number'
    ? filteredProps.value.maxlength
    : undefined,
)

watch(
  contributions,
  (items) => {
    if (
      items.filter(
        ({ augmentation }) => augmentation.kind === 'path-completion',
      ).length > 1
    ) {
      reportError(new Error('Conflicting path-completion providers'), {
        errorType: 'error_evaluating_widget_augmentation',
        surface: 'platform',
        context: {
          nodeType,
          widgetName: widgetName(widgetId),
        },
      })
    }
  },
  { immediate: true },
)

function openPathEditor() {
  if (!isReadOnly.value) session.value = { value: modelValue.value }
}

function confirmPath(value: string) {
  if (
    session.value &&
    pathProvider.value &&
    !isReadOnly.value &&
    modelValue.value === session.value.value &&
    value !== modelValue.value
  ) {
    modelValue.value = value
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
  }
  session.value = undefined
}

watch(
  [pathProvider, isReadOnly, modelValue, () => widgetId],
  () => {
    session.value = undefined
  },
  { flush: 'sync' },
)
</script>
