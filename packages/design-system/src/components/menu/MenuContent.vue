<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import type {
  DropdownMenuContentEmits,
  DropdownMenuContentProps,
} from 'reka-ui'
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  injectDropdownMenuRootContext,
  useForwardPropsEmits,
} from 'reka-ui'
import { computed, provide, watch } from 'vue'
import type { HTMLAttributes } from 'vue'

import { menuLevelKey, useSlotElement } from './menuLevel'
import { menuContentClass } from './menuStyles'

defineOptions({ inheritAttrs: false })

const {
  class: className,
  mobileSheet = false,
  mobileSheetCloseLabel = 'Close',
  mobileSheetLeftOffset = '0px',
  mobileSheetSide = 'left',
  to,
  width = 'default',
  maxHeight = 'available',
  ...restProps
} = defineProps<
  DropdownMenuContentProps & {
    class?: HTMLAttributes['class']
    mobileSheet?: boolean
    mobileSheetCloseLabel?: string
    mobileSheetLeftOffset?: string
    mobileSheetSide?: 'left' | 'right'
    to?: string | HTMLElement
    width?: 'default' | 'trigger' | 'compact'
    maxHeight?: 'available' | 'compact' | 'viewport'
  }
>()
const emits = defineEmits<DropdownMenuContentEmits>()
const forwarded = useForwardPropsEmits(restProps, emits)
const rootContext = injectDropdownMenuRootContext()
const {
  element: contentElement,
  track: trackContent,
  release: releaseContent,
} = useSlotElement()
provide(menuLevelKey, {
  element: contentElement,
  side: computed(() => 'right' as const),
})

watch(
  () => mobileSheet && rootContext.open.value,
  (isSheetOpen, _, onCleanup) => {
    if (
      !isSheetOpen ||
      typeof window === 'undefined' ||
      !window.matchMedia('(max-width: 639px)').matches
    )
      return
    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (contentElement.value?.contains(target)) return
      event.stopPropagation()
      rootContext.onOpenChange(false)
    }
    document.addEventListener('click', closeOnOutsideClick, true)
    onCleanup(() => {
      document.removeEventListener('click', closeOnOutsideClick, true)
    })
  },
  { immediate: true },
)
</script>

<template>
  <DropdownMenuPortal :key="Number(rootContext.open.value)" :to>
    <DropdownMenuContent
      v-bind="{ ...forwarded, ...$attrs }"
      as-child
      data-part="menu"
      :data-menu-mobile-sheet="mobileSheet ? '' : undefined"
      :style="
        mobileSheet
          ? {
              '--menu-mobile-sheet-offset': mobileSheetLeftOffset,
              '--menu-mobile-sheet-left':
                mobileSheetSide === 'left' ? mobileSheetLeftOffset : '0px',
            }
          : undefined
      "
      :class="
        cn(
          menuContentClass,
          width === 'trigger' &&
            'w-(--reka-dropdown-menu-trigger-width) min-w-0 overflow-hidden',
          width === 'compact' && 'w-max min-w-46.5',
          maxHeight === 'available' &&
            'max-h-(--reka-dropdown-menu-content-available-height)',
          maxHeight === 'compact' && 'max-h-64',
          maxHeight === 'viewport' &&
            'max-h-[min(40vh,var(--reka-dropdown-menu-content-available-height))]',
          mobileSheet &&
            'max-sm:pointer-events-auto max-sm:inset-0! max-sm:top-0! max-sm:ml-[var(--menu-mobile-sheet-left,0px)]! max-sm:h-dvh! max-sm:max-h-none! max-sm:w-[calc(100vw-var(--menu-mobile-sheet-offset,0px))]! max-sm:max-w-none! max-sm:min-w-0! max-sm:translate-x-0! max-sm:translate-y-0! max-sm:overflow-y-auto max-sm:rounded-none! max-sm:border-0! max-sm:p-2 max-sm:pb-[calc(0.5rem+env(safe-area-inset-bottom))]',
          className,
        )
      "
    >
      <div @vue:mounted="trackContent" @vue:unmounted="releaseContent">
        <div
          v-if="mobileSheet"
          class="sticky top-0 z-10 -mx-2 -mt-2 mb-1 flex justify-end border-b border-border/50 bg-background px-2 py-1 max-sm:pt-[calc(0.25rem+env(safe-area-inset-top))] sm:hidden"
        >
          <button
            type="button"
            class="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-none"
            :aria-label="mobileSheetCloseLabel"
            @click="rootContext.onOpenChange(false)"
          >
            <i class="icon-[lucide--x] text-lg" />
          </button>
        </div>
        <slot />
      </div>
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>
