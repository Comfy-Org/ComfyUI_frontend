<script setup lang="ts">
import type {
  DropdownMenuSubContentEmits,
  DropdownMenuSubContentProps,
} from 'reka-ui'
import { useElementSize, useWindowSize } from '@vueuse/core'
import { DropdownMenuSubContent, useForwardPropsEmits } from 'reka-ui'
import { computed, inject, provide } from 'vue'
import type { HTMLAttributes } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import { menuLevelKey, menuSubTriggerKey, useSlotElement } from './menuLevel'
import type { MenuLevel } from './menuLevel'
import { menuContentClass } from './menuStyles'
import { chooseSubmenuSide } from './submenuSide'

const {
  class: className,
  width = 'default',
  maxHeight = 'available',
  ...restProps
} = defineProps<
  DropdownMenuSubContentProps & {
    class?: HTMLAttributes['class']
    width?: 'default' | 'compact'
    maxHeight?: 'available' | 'compact'
  }
>()
const emits = defineEmits<DropdownMenuSubContentEmits>()
const forwarded = useForwardPropsEmits(restProps, emits)

const {
  element: contentElement,
  track: trackContent,
  release: releaseContent,
} = useSlotElement()
const parentLevel = inject(menuLevelKey, undefined)
const triggerElement = inject(menuSubTriggerKey, undefined)
const { width: viewportWidth } = useWindowSize()
const { width: contentWidth } = useElementSize(contentElement, undefined, {
  box: 'border-box',
})

function spanOf(element: HTMLElement) {
  const { left, right } = element.getBoundingClientRect()
  return { left, right }
}

function ancestorElements(level: MenuLevel | undefined): HTMLElement[] {
  if (!level) return []
  const element = level.element.value
  return [...(element ? [element] : []), ...ancestorElements(level.parent)]
}

const geometry = computed(() => {
  const trigger = triggerElement?.value
  const parent = parentLevel?.element.value
  if (!parentLevel || !trigger || !parent || !contentWidth.value) return
  const parentSpan = spanOf(parent)
  const gap = restProps.sideOffset ?? 0
  const side = chooseSubmenuSide({
    parent: parentSpan,
    ancestors: ancestorElements(parentLevel.parent).map(spanOf),
    parentSide: parentLevel.side.value,
    width: contentWidth.value,
    gap,
    viewportWidth: viewportWidth.value,
  })
  return { side, gap, parentSpan, triggerSpan: spanOf(trigger) }
})

const placement = computed(() => {
  if (!geometry.value) return { prioritizePosition: false, collisionPadding: 0 }
  const { side, gap, parentSpan, triggerSpan } = geometry.value
  const width = contentWidth.value
  const [inset, room] =
    side === 'right'
      ? [
          parentSpan.right - triggerSpan.right,
          viewportWidth.value - parentSpan.right - width,
        ]
      : [triggerSpan.left - parentSpan.left, parentSpan.left - width]
  return {
    prioritizePosition: true,
    sideOffset: inset + Math.min(gap, Math.max(0, room)),
    collisionPadding:
      side === 'right'
        ? { left: Math.max(0, parentSpan.left) }
        : { right: Math.max(0, viewportWidth.value - parentSpan.left) },
  }
})

provide(menuLevelKey, {
  element: contentElement,
  side: computed(() => geometry.value?.side ?? 'right'),
  parent: parentLevel,
})
</script>

<template>
  <DropdownMenuSubContent
    v-bind="{ ...forwarded, ...placement }"
    as-child
    data-part="menu"
    :class="
      cn(
        menuContentClass,
        width === 'compact' && 'min-w-46.5',
        maxHeight === 'available' &&
          'max-h-(--reka-dropdown-menu-content-available-height)',
        maxHeight === 'compact' && 'max-h-64',
        className,
      )
    "
    @pointermove.stop
  >
    <div @vue:mounted="trackContent" @vue:unmounted="releaseContent">
      <slot />
    </div>
  </DropdownMenuSubContent>
</template>
