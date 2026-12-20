<template>
  <div
    ref="rootRef"
    :class="
      cn(
        'transition-[height] duration-200 ease-out motion-reduce:transition-none',
        lockedHeight !== undefined && 'overflow-hidden',
      )
    "
    :style="
      lockedHeight === undefined ? undefined : { height: `${lockedHeight}px` }
    "
    data-testid="new-tab-start-grow"
    @transitionend.self="settle"
    @transitioncancel.self="settle"
  >
    <div ref="contentRef">
      <slot />
    </div>
  </div>
</template>

<script setup lang="ts">
import {
  useResizeObserver,
  usePreferredReducedMotion,
  useTimeoutFn,
} from '@vueuse/core'
import { nextTick, ref, useTemplateRef } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

const SETTLE_FALLBACK_MS = 300

const rootRef = useTemplateRef<HTMLElement>('rootRef')
const contentRef = useTemplateRef<HTMLElement>('contentRef')
const reducedMotion = usePreferredReducedMotion()
const lockedHeight = ref<number>()
let settledHeight: number | undefined

const fallback = useTimeoutFn(() => settle(), SETTLE_FALLBACK_MS, {
  immediate: false,
})

function settle(event?: TransitionEvent): void {
  if (event && event.propertyName !== 'height') return
  fallback.stop()
  lockedHeight.value = undefined
}

async function grow(from: number, to: number): Promise<void> {
  lockedHeight.value = from
  await nextTick()
  void rootRef.value?.offsetHeight
  lockedHeight.value = to
  fallback.start()
}

useResizeObserver(contentRef, ([entry]) => {
  const next = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height
  const from = lockedHeight.value ?? settledHeight
  settledHeight = next
  if (from === undefined || from === next || reducedMotion.value === 'reduce')
    return
  void grow(from, next)
})
</script>
