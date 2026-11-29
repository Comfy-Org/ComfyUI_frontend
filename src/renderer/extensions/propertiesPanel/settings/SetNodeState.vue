<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import LayoutField from '@comfyorg/design-system/field/LayoutField'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import { cn } from '@comfyorg/tailwind-utils'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LGraphEventMode } from '@/lib/litegraph/src/litegraph'
import { WidgetInputBaseClass } from '@/renderer/extensions/vueNodes/widgets/components/layout'

type PickedNode = Pick<LGraphNode, 'mode'>

const { nodes } = defineProps<{ nodes: PickedNode[] }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const { t } = useI18n()

const modeOptions = computed(() => [
  { label: t('rightSidePanel.normal'), value: LGraphEventMode.ALWAYS },
  { label: t('rightSidePanel.bypass'), value: LGraphEventMode.BYPASS },
  { label: t('rightSidePanel.mute'), value: LGraphEventMode.NEVER }
])

const currentMode = computed(() => {
  const [first, ...rest] = nodes
  if (!first) return null
  return rest.every((node) => node.mode === first.mode) ? first.mode : null
})

function selectMode(value: unknown) {
  const option = modeOptions.value.find((option) => option.value === value)
  if (!option) return
  for (const node of nodes) node.mode = option.value
  emit('changed')
}
</script>

<template>
  <LayoutField :label="t('rightSidePanel.nodeState')">
    <ToggleGroup
      type="single"
      :model-value="currentMode"
      :allow-empty="false"
      :class="cn(WidgetInputBaseClass, 'w-full min-w-0 p-1')"
      @update:model-value="selectMode"
    >
      <ToggleGroupItem
        v-for="option in modeOptions"
        :key="option.value"
        :value="option.value"
        size="sm"
        class="flex-1 truncate"
      >
        {{ option.label }}
      </ToggleGroupItem>
    </ToggleGroup>
  </LayoutField>
</template>
