import { tryOnScopeDispose } from '@vueuse/core'
import { ref, unref } from 'vue'
import type { MaybeRef } from 'vue'

interface PreventableEvent {
  preventDefault(): void
}

export function useRestoreFocusOnViewportPointer(
  focusInput: MaybeRef<() => boolean>,
) {
  const isViewportPointerDownInFlight = ref(false)
  let clearPointerDownTimer: number | undefined

  function clearPointerDown() {
    isViewportPointerDownInFlight.value = false
    window.clearTimeout(clearPointerDownTimer)
    clearPointerDownTimer = undefined
    window.removeEventListener('pointerup', clearPointerDown)
    window.removeEventListener('pointercancel', clearPointerDown)
  }

  function handleViewportPointerDown() {
    clearPointerDown()
    isViewportPointerDownInFlight.value = true
    clearPointerDownTimer = window.setTimeout(clearPointerDown, 0)
    window.addEventListener('pointerup', clearPointerDown, { once: true })
    window.addEventListener('pointercancel', clearPointerDown, { once: true })
  }

  function handleFocusOutside(event: PreventableEvent) {
    if (!isViewportPointerDownInFlight.value) return
    if (!unref(focusInput)()) {
      clearPointerDown()
      return
    }

    event.preventDefault()
    clearPointerDown()
  }

  tryOnScopeDispose(clearPointerDown)

  return {
    handleFocusOutside,
    handleViewportPointerDown,
  }
}
