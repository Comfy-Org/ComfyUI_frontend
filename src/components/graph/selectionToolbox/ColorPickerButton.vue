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
                color: themeStore.toNodeColor(option.value)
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
import { useEventListener } from '@vueuse/core'
import type { Raw } from 'vue'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import ToggleGroup from '@comfyorg/design-system/toggle-group/ToggleGroup'
import ToggleGroupItem from '@comfyorg/design-system/toggle-group/ToggleGroupItem'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import type {
  ColorOption as CanvasColorOption,
  LiteGraphCanvasEvent,
  Positionable
} from '@/lib/litegraph/src/litegraph'
import {
  NO_COLOR_OPTION_NAME,
  applyColorOption,
  getNodeColorOptions
} from '@/composables/graph/useNodeCustomization'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useThemeStore } from '@/platform/theme/themeStore'
import { getItemsColorOption } from '@/utils/litegraphUtil'

const { t } = useI18n()
const canvasStore = useCanvasStore()
const themeStore = useThemeStore()
const workflowStore = useWorkflowStore()

const showColorPicker = ref(false)

type ColorOption = {
  name: string
  localizedName: string
  value: string
}

const colorOptions: ColorOption[] = getNodeColorOptions().map(
  ({ name, bgcolor }) => ({
    name,
    localizedName: t(`color.${name}`),
    value: bgcolor
  })
)
const noColorOption = colorOptions[0]

const selectedColorOption = ref<ColorOption | null>(null)
const applyColorName = (value: unknown) => {
  const colorOption =
    typeof value === 'string'
      ? (colorOptions.find((option) => option.name === value) ?? null)
      : null
  const canvasColorOption = applyColorOption(
    canvasStore.selectedItems,
    colorOption?.name ?? NO_COLOR_OPTION_NAME
  )
  canvasStore.canvas?.setDirty(true, true)
  selectedColorOption.value = colorOption
  currentColorOption.value = canvasColorOption
  showColorPicker.value = false
  workflowStore.activeWorkflow?.changeTracker?.captureCanvasState()
}

const currentColorOption = ref<CanvasColorOption | null>(null)
const currentColor = computed(() =>
  currentColorOption.value
    ? themeStore.toNodeColor(currentColorOption.value.bgcolor)
    : null
)

const localizedCurrentColorName = computed(() => {
  if (!currentColorOption.value?.bgcolor) return null
  const colorOption = colorOptions.find(
    (option) => option.value === currentColorOption.value?.bgcolor
  )
  return colorOption?.localizedName ?? noColorOption.localizedName
})
const updateColorSelectionFromNode = (
  newSelectedItems: Raw<Positionable[]>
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
  }
)
watch(
  () => canvasStore.selectedItems,
  (newSelectedItems) => {
    updateColorSelectionFromNode(newSelectedItems)
  },
  { immediate: true }
)
</script>
