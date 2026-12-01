<script setup lang="ts">
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'

import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  NO_COLOR_OPTION_NAME,
  applyColorOption,
  getNodeColorOptions
} from '@/composables/graph/useNodeCustomization'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { adjustColor } from '@comfyorg/shared-frontend-utils/colorUtil'
import { cn } from '@comfyorg/tailwind-utils'
import { getItemsColorOption } from '@/utils/litegraphUtil'

import LayoutField from '@comfyorg/design-system/field/LayoutField'

type PickedNode = Pick<LGraphNode, 'getColorOption' | 'setColorOption'>

const { nodes } = defineProps<{ nodes: PickedNode[] }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const { t } = useI18n()

function getSwatchColors(color: string) {
  const adjusted = (lightness: number) => adjustColor(color, { lightness })
  return {
    swatch: `light-dark(${adjusted(0.4)}, ${adjusted(0.3)})`,
    ring: `light-dark(${adjusted(0.1)}, ${adjusted(0.5)})`
  }
}

const nodeColorOptions = getNodeColorOptions()

const colorOptions = nodeColorOptions.map(({ name, bgcolor }) => ({
  name,
  localizedName: () => t(`color.${name}`),
  value: getSwatchColors(bgcolor)
}))

const nodeColor = computed<string | null>({
  get() {
    if (nodes.length === 0) return null
    const colorOption = getItemsColorOption(nodes)
    if (colorOption === null) {
      return nodes.every((node) => node.getColorOption() === null)
        ? NO_COLOR_OPTION_NAME
        : null
    }
    if (!colorOption.bgcolor && !colorOption.color) return NO_COLOR_OPTION_NAME
    return (
      nodeColorOptions.find((option) => option.bgcolor === colorOption.bgcolor)
        ?.name ?? null
    )
  },
  set(colorName) {
    if (colorName === null) return
    applyColorOption(nodes, colorName)
    emit('changed')
  }
})
</script>

<template>
  <LayoutField :label="t('rightSidePanel.color')">
    <div
      class="grid grid-cols-5 justify-items-center gap-1 rounded-lg bg-secondary p-1"
    >
      <Tooltip v-for="option of colorOptions" :key="option.name">
        <TooltipTrigger as-child>
          <button
            :aria-label="option.localizedName()"
            :class="
              cn(
                'flex size-8 cursor-pointer items-center justify-center rounded-lg border-0 bg-transparent text-left ring-0 outline-0',
                option.name === nodeColor ? 'bg-muted' : 'hover:bg-muted'
              )
            "
            @click="nodeColor = option.name"
          >
            <div
              class="size-4 rounded-full ring-2 ring-border"
              :style="{
                backgroundColor: option.value.swatch,
                '--tw-ring-color':
                  option.name === nodeColor ? option.value.ring : undefined
              }"
              :data-testid="option.name"
            />
          </button>
        </TooltipTrigger>
        <TooltipContent>{{ option.localizedName() }}</TooltipContent>
      </Tooltip>
    </div>
  </LayoutField>
</template>
