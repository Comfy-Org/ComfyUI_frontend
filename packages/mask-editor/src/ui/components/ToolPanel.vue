<template>
  <div class="flex h-full flex-col bg-background">
    <div class="flex flex-col">
      <button
        v-for="tool in allTools"
        :key="tool"
        type="button"
        data-testid="tool-button"
        :data-tool="tool"
        :aria-label="tooltips[tool]"
        :aria-pressed="!extensionTools?.active.value && currentTool === tool"
        :class="
          cn(
            'maskEditor_toolPanelContainer',
            !extensionTools?.active.value &&
              currentTool === tool &&
              'maskEditor_toolPanelContainerSelected'
          )
        "
        @click="onToolSelect(tool)"
      >
        <span class="flex items-center justify-center">
          <MaskEditorToolIcon :tool="tool" />
        </span>
      </button>
      <Button
        v-for="tool in extensionTools?.tools.value"
        :key="tool.id"
        type="button"
        variant="textonly"
        size="unset"
        :aria-label="tool.label"
        :aria-pressed="extensionTools?.active.value?.tool.id === tool.id"
        :title="tool.label"
        :data-tool="tool.id"
        :class="
          cn(
            'maskEditor_toolPanelContainer',
            extensionTools?.active.value?.tool.id === tool.id &&
              'maskEditor_toolPanelContainerSelected'
          )
        "
        @click="extensionTools?.activate(tool.id)"
      >
        <i
          :class="cn('size-6', tool.icon ?? 'icon-[lucide--puzzle]')"
          aria-hidden="true"
        />
      </Button>
    </div>

    <div class="mt-auto flex flex-col items-center">
      <div v-if="showColorPicker" class="mb-3 flex justify-center">
        <div
          class="relative flex size-12 cursor-pointer items-center justify-center rounded-[10px] p-1"
        >
          <input
            ref="colorInputRef"
            v-model="store.rgbColor"
            type="color"
            :aria-label="t('maskEditor.colorSelector')"
            class="size-8 cursor-pointer overflow-hidden rounded-[6px] border-none bg-transparent p-0 [&::-moz-color-swatch]:rounded-[6px] [&::-moz-color-swatch]:border-none [&::-webkit-color-swatch]:rounded-[6px] [&::-webkit-color-swatch]:border-none [&::-webkit-color-swatch-wrapper]:p-0"
          />
        </div>
      </div>

      <Button
        variant="textonly"
        size="unset"
        class="mb-2 flex size-12 flex-col gap-0 font-normal whitespace-normal text-muted-foreground duration-200"
        @click="onResetZoom"
      >
        <span class="sr-only">{{ t('maskEditor.clickToResetZoom') }}</span>
        <span data-testid="zoom-percentage" class="text-sm">{{
          zoomText
        }}</span>
        <span data-testid="zoom-dimensions" class="text-xs">{{
          dimensionsText
        }}</span>
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, useTemplateRef, watchEffect } from 'vue'
import type { MaskEditorExtensionTools } from '@/renderer/extensions/maskEditor/composables/useMaskEditorExtensionTools'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'

import MaskEditorToolIcon from './MaskEditorToolIcon.vue'
import type { useToolManager } from '#/useToolManager'
import type { Tools as ToolName } from '#/types'
import { Tools, allTools } from '#/types'
import { useMaskEditorStore } from '#/maskEditorStore'

const { toolManager, extensionTools } = defineProps<{
  toolManager: ReturnType<typeof useToolManager>
  extensionTools?: MaskEditorExtensionTools
}>()

const { t } = useI18n()
const store = useMaskEditorStore()
const colorInputRef = useTemplateRef<HTMLInputElement>('colorInputRef')

const tooltips = computed((): Record<ToolName, string> => ({
  [Tools.MaskPen]: t('maskEditor.toolPen'),
  [Tools.PaintPen]: t('maskEditor.toolPaintPen'),
  [Tools.Eraser]: t('maskEditor.toolEraser'),
  [Tools.MaskBucket]: t('maskEditor.toolPaintBucket'),
  [Tools.MaskColorFill]: t('maskEditor.toolColorSelect')
}))

function onToolSelect(tool: ToolName) {
  toolManager.switchTool(tool)
}

const currentTool = computed(() => store.currentTool)
const showColorPicker = computed(() => currentTool.value === Tools.PaintPen)

const zoomText = computed(() => `${Math.round(store.displayZoomRatio * 100)}%`)
const dimensionsText = computed(() => {
  const img = store.canvasHistory.dimensions ?? store.image
  return img ? `${img.width}x${img.height}` : ' '
})

function onResetZoom() {
  store.resetZoom()
}

watchEffect(
  () => {
    store.colorInput = colorInputRef.value ?? null
  },
  { flush: 'post' }
)

onBeforeUnmount(() => {
  store.colorInput = null
})
</script>
