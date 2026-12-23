import { tryOnScopeDispose, useEventListener } from '@vueuse/core'
import { shallowRef } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

export function useShiftKeySync() {
  const shiftKeyState = shallowRef(false)
  let canvasEl: HTMLCanvasElement | null = null

  function syncShiftState(isShiftPressed: boolean) {
    if (isShiftPressed === shiftKeyState.value) return

    if (!canvasEl) {
      canvasEl = useCanvasStore().canvas?.canvas ?? null
      if (!canvasEl) return
    }

    shiftKeyState.value = isShiftPressed
    canvasEl.dispatchEvent(
      new KeyboardEvent(isShiftPressed ? 'keydown' : 'keyup', {
        key: 'Shift',
        shiftKey: isShiftPressed,
        bubbles: true,
      }),
    )
  }

  function trackShiftKey(initialShiftKey: boolean): () => void {
    syncShiftState(initialShiftKey)

    const handleKeyEvent = (e: KeyboardEvent) => {
      if (e.key !== 'Shift') return
      syncShiftState(e.shiftKey)
    }

    const stopKeydown = useEventListener(window, 'keydown', handleKeyEvent, {
      passive: true,
    })
    const stopKeyup = useEventListener(window, 'keyup', handleKeyEvent, {
      passive: true,
    })

    return () => {
      stopKeydown()
      stopKeyup()
    }
  }

  tryOnScopeDispose(() => {
    shiftKeyState.value = false
    canvasEl = null
  })

  return { trackShiftKey, isShiftHeld: shiftKeyState }
}
