<script setup lang="ts">
import type {
  DropdownMenuSubContentEmits,
  DropdownMenuSubContentProps
} from 'reka-ui'
import { useElementSize, useWindowSize } from '@vueuse/core'
import { DropdownMenuSubContent, useForwardPropsEmits } from 'reka-ui'
import { computed, useTemplateRef } from 'vue'
import type { HTMLAttributes } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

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

const probe = useTemplateRef('probe')
const contentElement = computed(
  () => probe.value?.closest<HTMLElement>('[role="menu"]') ?? undefined
)
const { width: viewportWidth } = useWindowSize()
const { width: contentWidth } = useElementSize(contentElement, undefined, {
  box: 'border-box'
})

function triggerOf(menu: Element): HTMLElement | undefined {
  const triggerId = menu.getAttribute('aria-labelledby')
  return (triggerId && document.getElementById(triggerId)) || undefined
}

function parentMenuOf(menu: Element): HTMLElement | undefined {
  return triggerOf(menu)?.closest<HTMLElement>('[role="menu"]') ?? undefined
}

function menuSpan(menu: Element) {
  const { left, right } = menu.getBoundingClientRect()
  return { left, right }
}

const placement = computed(() => {
  const element = contentElement.value
  const trigger = element && triggerOf(element)
  const parent = element && parentMenuOf(element)
  if (!trigger || !parent || !contentWidth.value)
    return { prioritizePosition: false, collisionPadding: 0 }
  const ancestors: HTMLElement[] = []
  for (let menu = parentMenuOf(parent); menu; menu = parentMenuOf(menu))
    ancestors.push(menu)
  const parentSpan = menuSpan(parent)
  const side = chooseSubmenuSide({
    parent: parentSpan,
    ancestors: ancestors.map(menuSpan),
    parentSide: parent.dataset.side === 'left' ? 'left' : 'right',
    width: contentWidth.value,
    gap: restProps.sideOffset ?? 0,
    viewportWidth: viewportWidth.value
  })
  const gap = restProps.sideOffset ?? 0
  const triggerSpan = menuSpan(trigger)
  const [inset, room] =
    side === 'right'
      ? [
          parentSpan.right - triggerSpan.right,
          viewportWidth.value - parentSpan.right - contentWidth.value
        ]
      : [
          triggerSpan.left - parentSpan.left,
          parentSpan.left - contentWidth.value
        ]
  return {
    prioritizePosition: true,
    sideOffset: inset + Math.min(gap, Math.max(0, room)),
    collisionPadding:
      side === 'right'
        ? { left: Math.max(0, parentSpan.left) }
        : { right: Math.max(0, viewportWidth.value - parentSpan.left) }
  }
})
</script>

<template>
  <DropdownMenuSubContent
    v-bind="{ ...forwarded, ...placement }"
    data-part="menu"
    :class="
      cn(
        menuContentClass,
        width === 'compact' && 'min-w-46.5',
        maxHeight === 'available' &&
          'max-h-(--reka-dropdown-menu-content-available-height)',
        maxHeight === 'compact' && 'max-h-64',
        className
      )
    "
    @pointermove.stop
  >
    <span ref="probe" hidden />
    <slot />
  </DropdownMenuSubContent>
</template>
