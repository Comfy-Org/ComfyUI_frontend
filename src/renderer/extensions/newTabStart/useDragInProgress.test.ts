import { describe, expect, it } from 'vitest'
import { effectScope } from 'vue'

import { useDragInProgress } from './useDragInProgress'

function drag(type: string, relatedTarget: EventTarget | null = null): void {
  const event = new Event(type, { bubbles: true })
  Object.defineProperty(event, 'relatedTarget', { value: relatedTarget })
  window.dispatchEvent(event)
}

function setup() {
  const scope = effectScope()
  const dragging = scope.run(() => useDragInProgress())!
  return { dragging, stop: () => scope.stop() }
}

describe('useDragInProgress', () => {
  it('is on from a drag inside the page until it ends', () => {
    const { dragging, stop } = setup()

    drag('dragstart')
    expect(dragging.value).toBe(true)

    drag('dragend')
    expect(dragging.value).toBe(false)
    stop()
  })

  it('is on while a file is dragged in from outside, until it is dropped', () => {
    const { dragging, stop } = setup()

    drag('dragenter')
    expect(dragging.value).toBe(true)

    drag('drop')
    expect(dragging.value).toBe(false)
    stop()
  })

  it('turns off when the drag leaves the window', () => {
    const { dragging, stop } = setup()

    drag('dragenter')
    drag('dragleave', document.body)
    expect(dragging.value).toBe(true)

    drag('dragleave')
    expect(dragging.value).toBe(false)
    stop()
  })
})
