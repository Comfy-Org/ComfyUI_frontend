import { useDebounceFn, useEventListener } from '@vueuse/core'
import { ref } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { isMiddleButtonEvent } from '@/base/pointerUtils'

interface TransformSettlingOptions {
  settleDelay?: number
  passive?: boolean
}

export function useTransformSettling(
  target: MaybeRefOrGetter<HTMLElement | null | undefined>,
  options: TransformSettlingOptions = {},
) {
  const { settleDelay = 256, passive = true } = options

  const isTransforming = ref(false)

  const markTransformSettled = useDebounceFn(() => {
    isTransforming.value = false
  }, settleDelay)

  function markInteracting() {
    isTransforming.value = true
    void markTransformSettled()
  }

  const eventOptions = { capture: true, passive }

  useEventListener(target, 'wheel', markInteracting, eventOptions)
  usePointerDrag(target, markInteracting, eventOptions)

  return {
    isTransforming,
  }
}

function startsCanvasPan(e: PointerEvent): boolean {
  return e.button === 0 || isMiddleButtonEvent(e)
}

function usePointerDrag(
  target: MaybeRefOrGetter<HTMLElement | null | undefined>,
  onDrag: () => void,
  eventOptions: AddEventListenerOptions,
) {
  const pointerCount = ref(0)

  useEventListener(
    target,
    'pointerdown',
    (e: PointerEvent) => {
      if (startsCanvasPan(e)) pointerCount.value++
    },
    eventOptions,
  )

  useEventListener(
    target,
    'pointermove',
    () => {
      if (pointerCount.value > 0) onDrag()
    },
    eventOptions,
  )

  useEventListener(
    window,
    'pointerup',
    () => {
      if (pointerCount.value > 0) pointerCount.value--
    },
    eventOptions,
  )

  useEventListener(
    window,
    'pointercancel',
    () => {
      if (pointerCount.value > 0) pointerCount.value--
    },
    eventOptions,
  )
}
