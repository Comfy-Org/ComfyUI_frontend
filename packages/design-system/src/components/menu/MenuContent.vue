<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useMediaQuery } from '@vueuse/core'
import type {
  DropdownMenuContentEmits,
  DropdownMenuContentProps,
} from 'reka-ui'
import {
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuPortal,
  injectDropdownMenuRootContext,
  useForwardPropsEmits,
} from 'reka-ui'
import { computed, provide } from 'vue'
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

const isMobileViewport = useMediaQuery('(max-width: 639px)')

function onSheetBackdropClick() {
  if (!mobileSheet || !isMobileViewport.value) return
  rootContext.onOpenChange(false)
}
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
            'max-sm:pointer-events-auto max-sm:inset-0! max-sm:top-0! max-sm:left-0! max-sm:ml-0! max-sm:h-dvh! max-sm:max-h-none! max-sm:w-screen! max-sm:max-w-none! max-sm:min-w-0! max-sm:translate-x-0! max-sm:translate-y-0! max-sm:overflow-hidden! max-sm:rounded-none! max-sm:border-0! max-sm:bg-transparent! max-sm:p-0! max-sm:shadow-none!',
          className,
        )
      "
      @click.self="onSheetBackdropClick"
    >
      <div @vue:mounted="trackContent" @vue:unmounted="releaseContent">
        <div
          :data-menu-mobile-sheet-panel="mobileSheet ? '' : undefined"
          :class="
            mobileSheet
              ? 'contents max-sm:absolute max-sm:inset-y-0 max-sm:left-[var(--menu-mobile-sheet-left,0px)] max-sm:flex max-sm:w-[calc(100vw-var(--menu-mobile-sheet-offset,0px))] max-sm:flex-col max-sm:overflow-y-auto max-sm:bg-background max-sm:p-2 max-sm:pb-[calc(0.5rem+env(safe-area-inset-bottom))]'
              : 'contents'
          "
        >
          <div
            v-if="mobileSheet && isMobileViewport"
            class="sticky top-0 z-10 -mx-2 -mt-2 mb-1 flex justify-end border-b border-border/50 bg-background px-2 py-1 max-sm:pt-[calc(0.25rem+env(safe-area-inset-top))] sm:hidden"
          >
            <DropdownMenuItem
              as-child
              @select.prevent="rootContext.onOpenChange(false)"
            >
              <button
                type="button"
                class="inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:bg-accent focus-visible:outline-none"
                :aria-label="mobileSheetCloseLabel"
              >
                <i class="icon-[lucide--x] text-lg" />
              </button>
            </DropdownMenuItem>
          </div>
          <slot />
        </div>
      </div>
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>
