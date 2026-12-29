<script setup lang="ts">
import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import type { SlotId } from '@comfyorg/graph-model/slotId'
import { cn } from '@comfyorg/tailwind-utils'
import type { ClassValue } from '@comfyorg/tailwind-utils'
import { computed, useId } from 'vue'

import { getSlotColor, MAX_MULTITYPE_SLICES } from '@/constants/slotColors'
import type { INodeSlot } from '@/lib/litegraph/src/litegraph'

const props = defineProps<{
  slotData?: INodeSlot
  class?: ClassValue
  hasError?: boolean
  multi?: boolean
  slotKey?: SlotId
  connected?: boolean
  shape?: RenderShape
}>()

const drawnShape = computed(() => props.shape ?? props.slotData?.shape)

const squareClipId = `${useId()}-square`
const hollowClipId = `${useId()}-hollow`

const clipPath = computed(() => {
  switch (drawnShape.value) {
    case RenderShape.GRID:
      return `url(#${squareClipId})`
    case RenderShape.HollowCircle:
      return `url(#${hollowClipId})`
    default:
      return undefined
  }
})

const fillColors = computed(() => {
  if (props.hasError) return ['var(--destructive)']
  const fallback = 'var(--slot-fallback-color)'
  const { slotData, connected } = props
  if (!slotData) return [getSlotColor(undefined, fallback)]
  const typeColors =
    slotData.type === '*'
      ? ['']
      : `${slotData.type}`
          .split(',')
          .map((type) => getSlotColor(type, fallback))
          .slice(0, MAX_MULTITYPE_SLICES)
  const slotColor = connected ? slotData.color_on : slotData.color_off
  const shape = drawnShape.value
  const fillsWhole =
    typeColors.length === 1 ||
    shape === RenderShape.BOX ||
    shape === RenderShape.ARROW ||
    shape === RenderShape.GRID
  if (typeof slotColor === 'string' && slotColor && fillsWhole)
    return [slotColor]
  return typeColors
})

const dotClass = 'slot-dot transition duration-150'
const pointerClass = 'size-2 cursor-crosshair group-hover/slot:scale-125'

const slotClass = computed(() =>
  cn(
    dotClass,
    'bg-ink-100',
    drawnShape.value === RenderShape.GRID ? 'rounded-[1px]' : 'rounded-full',
    'border border-solid border-foreground/10',
    props.multi
      ? 'h-5 w-2'
      : cn(pointerClass, 'group-hover/slot:border-foreground/50'),
  ),
)
</script>

<template>
  <div
    data-testid="slot-connection-dot"
    data-part="slot-dot"
    :class="
      cn(
        'group/slot relative flex size-6 items-center justify-center [--slot-fallback-color:#AAA] after:absolute after:inset-y-0 after:w-5/2',
        props.class,
      )
    "
  >
    <div
      v-if="
        fillColors.length === 1 &&
        (drawnShape == undefined ||
          drawnShape === RenderShape.CIRCLE ||
          drawnShape === RenderShape.GRID)
      "
      :data-slot-key="slotKey"
      :style="{ backgroundColor: fillColors[0] }"
      :class="slotClass"
      data-testid="slot-dot"
    />
    <svg
      v-else-if="drawnShape === RenderShape.ARROW"
      :data-slot-key="slotKey"
      :class="cn(dotClass, pointerClass, 'overflow-visible')"
      data-testid="slot-dot"
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
    >
      <polygon
        data-testid="slot-arrow"
        points="0,0 100,50 0,100"
        :fill="fillColors[0] || 'var(--color-ink-100)'"
      />
    </svg>
    <svg
      v-else
      :data-slot-key="slotKey"
      :class="cn(slotClass, 'overflow-visible')"
      data-testid="slot-dot"
      viewBox="0 0 100 100"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <clipPath :id="squareClipId">
          <rect x="20" y="20" width="60" height="60" />
        </clipPath>
        <clipPath :id="hollowClipId">
          <path
            d="M-50 50
           A100 100 0 0 1 150 50
           A100 100 0 0 1 -50 50
           M30 50
           A20 20 0 0 0 70 50
           A20 20 0 0 0 30 50"
          />
        </clipPath>
      </defs>
      <circle
        v-if="fillColors.length === 1"
        data-testid="slot-fill"
        :clip-path
        cx="50"
        cy="50"
        r="50"
        :fill="fillColors[0]"
      />
      <g v-else-if="fillColors.length === 2" :clip-path stroke-width="4">
        <path
          data-testid="slot-slice"
          d="M0 50 A 50 50 0 0 1 100 50"
          :fill="fillColors[0]"
        />
        <path
          data-testid="slot-slice"
          d="M100 50 A 50 50 0 0 1 0 50"
          :fill="fillColors[1]"
        />
        <path d="M0 50L100 50" stroke="var(--inner-stroke, black)" />
        <path
          d="M50 2A48 48 0 0 1 50 98A48 48 0 0 1 50 2"
          fill="transparent"
          stroke="var(--outer-stroke, transparent)"
        />
      </g>
      <g v-else :clip-path stroke-width="4">
        <path
          data-testid="slot-slice"
          d="M0 50A50 50 0 0 0 75 93L50 50"
          :fill="fillColors[0]"
        />
        <path
          data-testid="slot-slice"
          d="M75 93A50 50 0 0 0 75 7L50 50"
          :fill="fillColors[1]"
        />
        <path
          data-testid="slot-slice"
          d="M75 7A50 50 0 0 0 0 50L50 50"
          :fill="fillColors[2]"
        />
        <path
          d="M50 50L0 50M50 50L75 93M50 50L75 7"
          stroke="var(--inner-stroke, black)"
        />
        <path
          d="M50 2A48 48 0 0 1 50 98A48 48 0 0 1 50 2"
          fill="transparent"
          stroke="var(--outer-stroke, transparent)"
        />
      </g>
    </svg>
  </div>
</template>
