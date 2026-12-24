<template>
  <div class="relative">
    <Button
      :tooltip="localizedCurrentColorName ?? t('color.noColor')"
      variant="muted-textonly"
      :aria-label="t('g.color')"
      @click="() => (showColorPicker = !showColorPicker)"
    >
      <div class="flex items-center gap-1 px-0">
        <i
          class="pi pi-circle-fill"
          data-testid="color-picker-current-color"
          :style="{ color: currentColor ?? '' }"
        />
        <i class="icon-[lucide--chevron-down]" />
      </div>
    </Button>
    <div
      v-if="showColorPicker"
      class="absolute -top-10 left-1/2 -translate-x-1/2"
    >
      <ToggleGroup
        :model-value="selectedColorOption?.name"
        type="single"
        @update:model-value="applyColorName"
      >
        <TextTooltip
          v-for="option in colorOptions"
          :key="option.name"
          :text="option.localizedName"
        >
          <ToggleGroupItem
            :value="option.name"
            :aria-label="option.localizedName"
            class="px-1 py-2 aria-pressed:bg-secondary aria-pressed:text-foreground"
          >
            <i
              class="pi pi-circle-fill"
              :style="{
                color: themeStore.toNodeColor(option.value),
              }"
              :data-testid="option.name"
            />
          </ToggleGroupItem>
        </TextTooltip>
      </ToggleGroup>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import {
  nodeColorChoiceName,
  nodeColorChoices,
} from '@comfyorg/graph-model/nodeColorChoices'
import { useEventListener } from '@vueuse/core'
import type { Raw } from 'vue'
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type {
  ColorOption as CanvasColorOption,
  LiteGraphCanvasEvent,
  Positionable,
} from '@/lib/litegraph/src/litegraph'
import {
  LGraphCanvas,
  LiteGraph,
  isColorable,
} from '@/lib/litegraph/src/litegraph'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { getItemsColorOption } from '@/utils/litegraphUtil'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const themeStore = useThemeStore()
const workflowStore = useWorkflowStore()

const showColorPicker = ref(false)

const colorOptions = nodeColorChoices(LGraphCanvas.node_colors).map(
  ({ name, option }) => ({
    name,
    option,
    localizedName: t(`color.${name}`),
    value: option?.bgcolor ?? LiteGraph.NODE_DEFAULT_BGCOLOR,
  }),
)
type ColorOption = (typeof colorOptions)[number]

const selectedColorOption = ref<ColorOption | null>(null)
const applyColorName = (value: unknown) => {
  if (typeof value === 'string') {
    applyColor(colorOptions.find((option) => option.name === value) ?? null)
  } else {
    applyColor(null)
  }
}
const applyColor = (colorOption: ColorOption | null) => {
  const canvasColorOption = colorOption?.option ?? null

  for (const item of canvasStore.selectedItems) {
    if (isColorable(item)) {
      item.setColorOption(canvasColorOption)
    }
  }

  canvasStore.canvas?.setDirty(true, true)
  selectedColorOption.value = colorOption
  currentColorOption.value = canvasColorOption
  showColorPicker.value = false
  workflowStore.activeWorkflow?.changeTracker?.captureCanvasState()
}

const currentColorOption = shallowRef<CanvasColorOption | null>(null)
const currentColor = computed(() =>
  currentColorOption.value
    ? themeStore.toNodeColor(currentColorOption.value.bgcolor)
    : null,
)

const localizedCurrentColorName = computed(() => {
  if (!currentColorOption.value?.bgcolor) return null
  const name = nodeColorChoiceName(
    LGraphCanvas.node_colors,
    currentColorOption.value,
  )
  return colorOptions.find((option) => option.name === name)?.localizedName
})
const updateColorSelectionFromNode = (
  newSelectedItems: Raw<Positionable[]>,
) => {
  showColorPicker.value = false
  selectedColorOption.value = null
  currentColorOption.value = getItemsColorOption(newSelectedItems)
}
useEventListener(
  document,
  'litegraph:canvas',
  (event: LiteGraphCanvasEvent) => {
    if (event.detail.subType === 'after-change') {
      updateColorSelectionFromNode(canvasStore.selectedItems)
    }
  },
)
watch(
  () => canvasStore.selectedItems,
  (newSelectedItems) => {
    updateColorSelectionFromNode(newSelectedItems)
  },
  { immediate: true },
)
</script>
