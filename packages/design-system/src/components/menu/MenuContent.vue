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

const PHONE_LAYOUT_QUERY =
  '(max-width: 639px), (max-height: 500px) and (pointer: coarse)'
const isMobileViewport = useMediaQuery(PHONE_LAYOUT_QUERY)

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
            isMobileViewport &&
            'pointer-events-auto inset-0! top-0! left-0! ml-0! h-dvh! max-h-none! w-screen! max-w-none! min-w-0! translate-x-0! translate-y-0! overflow-hidden! rounded-none! border-0! bg-transparent! p-0! shadow-none!',
          className,
        )
      "
      @click.self="onSheetBackdropClick"
    >
      <div @vue:mounted="trackContent" @vue:unmounted="releaseContent">
        <div
          :data-menu-mobile-sheet-panel="mobileSheet ? '' : undefined"
          :class="
            mobileSheet && isMobileViewport
              ? 'absolute inset-y-0 left-[var(--menu-mobile-sheet-left,0px)] flex w-[calc(100vw-var(--menu-mobile-sheet-offset,0px))] flex-col overflow-y-auto bg-background p-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))]'
              : 'contents'
          "
        >
          <div
            v-if="mobileSheet && isMobileViewport"
            class="sticky top-0 z-10 -mx-2 -mt-2 mb-1 flex justify-end border-b border-border/50 bg-background px-2 py-1 pt-[calc(0.25rem+env(safe-area-inset-top))]"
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
