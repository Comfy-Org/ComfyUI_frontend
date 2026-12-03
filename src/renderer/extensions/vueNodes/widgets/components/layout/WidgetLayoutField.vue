<script setup lang="ts">
import { useWidgetBorderStyle } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useHideLayoutField, useWidgetHeight } from '@/types/widgetTypes'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { cn } from '@comfyorg/tailwind-utils'

import WidgetLayoutFieldLabel from './WidgetLayoutFieldLabel.vue'

const {
  widgetId,
  displayLabel,
  rootClass,
  valueText,
  inputId,
  fullWidthControl,
  noBorder
} = defineProps<{
  widgetId: WidgetId
  displayLabel?: string
  rootClass?: string
  valueText?: string
  inputId?: string
  fullWidthControl?: boolean
  noBorder?: boolean
  fillWidth?: boolean
}>()

const hideLayoutField = useHideLayoutField()
const borderStyle = useWidgetBorderStyle(() => widgetId)

function measureLabelTruncation({ currentTarget: el }: PointerEvent) {
  if (!(el instanceof HTMLElement)) return
  const label = el.querySelector<HTMLElement>('[data-part="widget-label"]')
  if (label && label.scrollWidth > label.clientWidth) {
    el.dataset.nodeTooltipTitle = label.textContent?.trim()
  } else {
    delete el.dataset.nodeTooltipTitle
  }
}
</script>

<template>
  <div
    :class="
      cn(
        'relative isolate flex min-w-0 items-center rounded-(--node-widget-radius) border-(length:--node-widget-border-width) border-node-border bg-input focus-within:ring focus-within:ring-ring **:focus-visible:ring-0 **:focus-visible:outline-none',
        fullWidthControl ? 'py-2' : useWidgetHeight(),
        !noBorder && borderStyle,
        rootClass
      )
    "
    data-part="widget-field"
    @pointerenter="measureLabelTruncation"
    @pointerdown.stop
    @pointermove.stop
    @pointerup.stop
  >
    <label
      v-if="inputId && !hideLayoutField"
      :for="inputId"
      aria-hidden="true"
      data-testid="widget-row-hit-area"
      class="absolute inset-0 -z-10 cursor-[inherit]"
    />
    <slot name="leading" />
    <WidgetLayoutFieldLabel
      :widget-id
      :display-label
      :input-id
      :data-leading="$slots.leading ? '' : undefined"
      :class="cn($slots.leading ? 'pl-2' : 'pl-3', fullWidthControl && 'z-10')"
    />
    <slot name="between" />
    <div
      :data-value="valueText"
      :class="
        cn(
          'ml-auto grid min-w-0 shrink *:col-start-1 *:row-start-1 *:min-w-0',
          fillWidth && 'flex-1',
          valueText !== undefined &&
            'before:invisible before:col-start-1 before:row-start-1 before:truncate before:pl-2 before:content-[attr(data-value)]',
          valueText !== undefined &&
            (fullWidthControl ? 'before:pr-2' : 'before:pr-7')
        )
      "
    >
      <slot :border-style="borderStyle" />
    </div>
  </div>
</template>
