<script setup lang="ts">
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'

import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  nodeColorChoiceName,
  nodeColorChoices,
} from '@comfyorg/graph-model/nodeColorChoices'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { LGraphCanvas, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { adjustColor } from '@comfyorg/shared-frontend-utils/colorUtil'
import { cn } from '@comfyorg/tailwind-utils'

import LayoutField from '@comfyorg/design-system/field/LayoutField'

type PickedNode = Pick<LGraphNode, 'getColorOption' | 'setColorOption'>

const { nodes } = defineProps<{ nodes: PickedNode[] }>()
const emit = defineEmits<{ (e: 'changed'): void }>()

const { t } = useI18n()

function getColorValue(color: string) {
  const adjusted = (lightness: number) => adjustColor(color, { lightness })
  return {
    swatch: `light-dark(${adjusted(0.4)}, ${adjusted(0.3)})`,
    ring: `light-dark(${adjusted(0.1)}, ${adjusted(0.5)})`,
  }
}

const colorOptions = nodeColorChoices(LGraphCanvas.node_colors).map(
  ({ name, option }) => ({
    name,
    option,
    localizedName: () => t(`color.${name}`),
    value: getColorValue(option?.bgcolor ?? LiteGraph.NODE_DEFAULT_BGCOLOR),
  }),
)

const nodeColor = computed<string | null>({
  get() {
    if (nodes.length === 0) return null
    const [first, ...rest] = nodes.map((item) => item.getColorOption())
    if (rest.some((option) => option !== first)) return null
    return nodeColorChoiceName(LGraphCanvas.node_colors, first)
  },
  set(colorName) {
    const choice = colorOptions.find((option) => option.name === colorName)
    if (!choice) return

    for (const item of nodes) item.setColorOption(choice.option)

    emit('changed')
  },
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
                option.name === nodeColor ? 'bg-muted' : 'hover:bg-muted',
              )
            "
            @click="nodeColor = option.name"
          >
            <div
              :class="cn('size-4 rounded-full ring-2 ring-gray-500/10')"
              :style="{
                backgroundColor: option.value.swatch,
                '--tw-ring-color':
                  option.name === nodeColor ? option.value.ring : undefined,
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
