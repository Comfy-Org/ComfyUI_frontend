import { describe, expect, it } from 'vitest'
import { effectScope } from 'vue'

import { useDragInProgress } from './useDragInProgress'

function drag(
  type: string,
  {
    relatedTarget = null,
    types = []
  }: { relatedTarget?: EventTarget | null; types?: string[] } = {}
): void {
  const event = new Event(type, { bubbles: true })
  Object.defineProperty(event, 'relatedTarget', { value: relatedTarget })
  Object.defineProperty(event, 'dataTransfer', { value: { types } })
  window.dispatchEvent(event)
}

function setup() {
  const scope = effectScope()
  const state = scope.run(() => useDragInProgress())!
  return { ...state, stop: () => scope.stop() }
}

describe('useDragInProgress', () => {
  it('marks non-file drags as active without flagging file drags', () => {
    const { isDragging, isDraggingFiles, stop } = setup()

    drag('dragstart', { types: ['text/plain'] })
    expect(isDragging.value).toBe(true)
    expect(isDraggingFiles.value).toBe(false)

    drag('dragend')
    expect(isDragging.value).toBe(false)
    expect(isDraggingFiles.value).toBe(false)
    stop()
  })

  it('tracks file drags from outside until dropped', () => {
    const { isDragging, isDraggingFiles, stop } = setup()

    drag('dragenter', { types: ['Files'] })
    expect(isDragging.value).toBe(true)
    expect(isDraggingFiles.value).toBe(true)

    drag('drop')
    expect(isDragging.value).toBe(false)
    expect(isDraggingFiles.value).toBe(false)
    stop()
  })

  it('turns off when the drag leaves the window', () => {
    const { isDragging, isDraggingFiles, stop } = setup()

    drag('dragenter', { types: ['Files'] })
    drag('dragleave', { relatedTarget: document.body, types: ['Files'] })
    expect(isDragging.value).toBe(true)
    expect(isDraggingFiles.value).toBe(true)

    drag('dragleave')
    expect(isDragging.value).toBe(false)
    expect(isDraggingFiles.value).toBe(false)
    stop()
  })
})
