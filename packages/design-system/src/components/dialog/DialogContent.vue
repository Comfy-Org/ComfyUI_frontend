<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'
import { useMediaQuery, useWindowSize } from '@vueuse/core'
import type { DialogContentEmits, DialogContentProps } from 'reka-ui'
import { DialogContent, useForwardPropsEmits } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from 'vue'

import type { DialogContentSize, DialogContentSurface } from './dialog.variants'
import { dialogContentVariants } from './dialog.variants'

const {
  class: customClass = '',
  maximized = false,
  growsDown = false,
  mobileFullscreen = undefined,
  size,
  surface,
  ...restProps
} = defineProps<
  DialogContentProps & {
    class?: HTMLAttributes['class']
    maximized?: boolean
    /** Keeps the top where the dialog opened, so taller content grows downward. */
    growsDown?: boolean
    mobileFullscreen?: boolean
    size?: DialogContentSize
    surface?: DialogContentSurface
  }
>()

const emits = defineEmits<DialogContentEmits>()
const forwarded = useForwardPropsEmits(restProps, emits)

const PHONE_LAYOUT_QUERY =
  '(max-width: 639px), (max-height: 500px) and (pointer: coarse)'
const PHONE_FULLSCREEN_CLASS =
  'inset-0 top-0 left-0 h-dvh max-h-none w-screen max-w-none translate-x-0 translate-y-0 rounded-none border-0'

const VIEWPORT_GUTTER_PX = 16
const content = useTemplateRef('content')
const openedHeight = ref<number>()
const { height: viewportHeight } = useWindowSize()

function centeredTop(height: number): number {
  return Math.max(VIEWPORT_GUTTER_PX, (viewportHeight.value - height) / 2)
}

const openedTop = ref<number>()
const pinnedTop = computed(() => {
  if (openedTop.value === undefined || openedHeight.value === undefined) {
    return undefined
  }
  return Math.min(openedTop.value, centeredTop(openedHeight.value))
})

const fullscreenOnMobile = computed(
  () => mobileFullscreen ?? surface !== 'none',
)
const isMobile = useMediaQuery(PHONE_LAYOUT_QUERY)
const showPinnedGeometry = computed(
  () =>
    pinnedTop.value !== undefined &&
    !(fullscreenOnMobile.value && isMobile.value),
)

function measurePinnedHeight() {
  const element: unknown = content.value?.$el
  if (!growsDown || !(element instanceof HTMLElement)) return
  openedHeight.value = element.offsetHeight
  openedTop.value = centeredTop(element.offsetHeight)
}

onMounted(() => {
  if (!(fullscreenOnMobile.value && isMobile.value)) measurePinnedHeight()
})

watch([isMobile, fullscreenOnMobile], async ([mobile, fullscreen]) => {
  if (!growsDown) return
  if (mobile && fullscreen) {
    openedHeight.value = undefined
    openedTop.value = undefined
    return
  }
  await nextTick()
  measurePinnedHeight()
})

function focusAutofocusTarget(event: Event) {
  if (event.defaultPrevented || !(event.target instanceof HTMLElement)) return
  const target = event.target.querySelector<HTMLElement>('[autofocus]')
  if (!target) return
  target.focus()
  if (document.activeElement === target) event.preventDefault()
}
</script>

<template>
  <DialogContent
    ref="content"
    v-bind="forwarded"
    data-reka-dialog-content
    :data-maximized="maximized || undefined"
    :class="
      cn(
        dialogContentVariants({ maximized, size, surface }),
        customClass,
        maximized &&
          'top-2 left-2 size-auto max-h-none max-w-none sm:max-w-none',
        fullscreenOnMobile &&
          'max-sm:inset-0 max-sm:top-0 max-sm:left-0 max-sm:h-dvh max-sm:max-h-none max-sm:w-screen max-sm:max-w-none max-sm:translate-x-0 max-sm:translate-y-0 max-sm:rounded-none max-sm:border-0',
        fullscreenOnMobile && isMobile && PHONE_FULLSCREEN_CLASS,
        showPinnedGeometry && 'translate-y-0',
      )
    "
    :style="
      showPinnedGeometry && pinnedTop !== undefined
        ? {
            top: `${pinnedTop}px`,
            maxHeight: `calc(100dvh - ${pinnedTop + VIEWPORT_GUTTER_PX}px)`,
          }
        : undefined
    "
    @open-auto-focus="focusAutofocusTarget"
    @focus="focusAutofocusTarget"
  >
    <slot />
  </DialogContent>
</template>
