import { toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

export function useNumberScrub({
  value,
  min,
  max,
  step,
  disabled,
  onScrub,
  onClick,
}: {
  value: MaybeRefOrGetter<number>
  min: MaybeRefOrGetter<number>
  max: MaybeRefOrGetter<number>
  step: MaybeRefOrGetter<number>
  disabled: MaybeRefOrGetter<boolean>
  onScrub: (value: number) => void
  onClick: () => void
}) {
  let dragged = false
  let active: AbortController | undefined

  function start(event: PointerEvent) {
    if (active || (event.buttons !== 1 && event.buttons !== 0)) return
    dragged = false
    const { currentTarget, target, pointerId, clientX, clientY } = event
    if (
      toValue(disabled) ||
      isEditingControl(target) ||
      !(target instanceof Element) ||
      !(currentTarget instanceof HTMLElement)
    )
      return

    target.setPointerCapture(pointerId)
    const gesture = new AbortController()
    active = gesture
    let startValue = 0

    function move(event: PointerEvent) {
      if (
        event.pointerId !== pointerId ||
        (event.buttons !== 1 && event.buttons !== 0) ||
        toValue(disabled)
      )
        return
      const dx = event.clientX - clientX
      if (!dragged) {
        if (
          Math.abs(dx) < 3 ||
          Math.abs(dx) <= Math.abs(event.clientY - clientY)
        )
          return
        startValue = toValue(value)
        dragged = true
      }
      if (!(Math.abs(startValue) <= Number.MAX_SAFE_INTEGER)) return
      const offset = Math.round(dx) * toValue(step)
      const nextValue = Math.min(
        toValue(max),
        Math.max(toValue(min), startValue + offset),
      )
      onScrub(nextValue)
    }

    function finish(event: Event) {
      if (!(event instanceof PointerEvent) || event.pointerId !== pointerId)
        return
      gesture.abort()
      active = undefined
    }

    const options = { passive: true, signal: gesture.signal }
    currentTarget.addEventListener('pointermove', move, options)
    currentTarget.addEventListener('pointerup', finish, options)
    currentTarget.addEventListener('pointercancel', finish, options)
    target.addEventListener('lostpointercapture', finish, options)
  }

  function click(event: MouseEvent) {
    if (dragged) event.preventDefault()
    else if (!toValue(disabled) && !isEditingControl(event.target)) onClick()
  }

  return { start, click }
}

function isEditingControl(target: EventTarget | null) {
  return target instanceof HTMLElement && !!target.closest('button, input')
}
