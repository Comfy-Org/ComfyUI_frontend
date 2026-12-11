<script setup lang="ts" generic="T extends WidgetValue">
import { computed } from 'vue'
import type { Component } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { widgetControl } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import ValueControlButton from './ValueControlButton.vue'
import ValueControlPicker from './ValueControlPicker.vue'

const { widgetId, displayLabel, component } = defineProps<{
  widgetId: WidgetId
  displayLabel?: string
  component: Component
}>()

const modelValue = defineModel<T>()

const controlModes = computed(() => widgetControl(widgetId)?.modes ?? [])

const controlModel = computed({
  get: () => widgetControl(widgetId)?.value,
  set: (mode) => {
    widgetControl(widgetId)?.update(mode)
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
  }
})
</script>
<template>
  <component
    :is="component"
    v-model="modelValue"
    class="relative"
    :widget-id
    :display-label
  >
    <template #between>
      <ValueControlPicker
        v-if="controlModel"
        v-model="controlModel"
        :modes="controlModes"
      >
        <ValueControlButton
          :mode="controlModel"
          class="mx-1 self-center"
          @pointerdown.stop
          @pointermove.stop
          @pointerup.stop
        />
      </ValueControlPicker>
    </template>
  </component>
</template>
