import { tryOnScopeDispose } from '@vueuse/core'
import { watch } from 'vue'

import { historyShortcut } from '@/scripts/changeTracker'

const MODIFIER_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'AltGraph',
  'Meta',
  'CapsLock',
])

function cancelsDrag(event: KeyboardEvent) {
  return !MODIFIER_KEYS.has(event.key) && historyShortcut(event) === undefined
}

interface DragHandlers {
  move: (event: PointerEvent) => void
  commit: () => void
  cancel: () => void
}

export function useWindowDragFollower(isDragging: () => boolean) {
  let listeners: AbortController | undefined

  function stop() {
    listeners?.abort()
    listeners = undefined
  }

  function follow(pointerId: number, { move, commit, cancel }: DragHandlers) {
    stop()
    listeners = new AbortController()
    const { signal } = listeners
    const isDragPointer = (event: PointerEvent) => event.pointerId === pointerId
    window.addEventListener(
      'pointermove',
      (moveEvent) => {
        if (!isDragPointer(moveEvent)) return
        if (moveEvent.buttons === 0) commit()
        else move(moveEvent)
      },
      { signal },
    )
    window.addEventListener(
      'pointerup',
      (upEvent) => {
        if (isDragPointer(upEvent)) commit()
      },
      { signal, capture: true },
    )
    window.addEventListener(
      'pointercancel',
      (cancelEvent) => {
        if (isDragPointer(cancelEvent)) cancel()
      },
      { signal, capture: true },
    )
    window.addEventListener('blur', cancel, { signal })
    window.addEventListener(
      'keydown',
      (keyEvent) => {
        if (!cancelsDrag(keyEvent)) return
        keyEvent.preventDefault()
        keyEvent.stopImmediatePropagation()
        cancel()
      },
      { signal, capture: true },
    )
  }

  watch(
    isDragging,
    (dragging) => {
      if (!dragging) stop()
    },
    { flush: 'sync' },
  )
  tryOnScopeDispose(stop)

  return { follow }
}
