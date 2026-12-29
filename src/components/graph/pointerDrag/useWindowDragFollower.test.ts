import { describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import { useWindowDragFollower } from './useWindowDragFollower'

function followPointer(pointerId: number) {
  const isDragging = ref(true)
  const handlers = { move: vi.fn(), commit: vi.fn(), cancel: vi.fn() }
  const scope = effectScope()
  scope.run(() =>
    useWindowDragFollower(() => isDragging.value).follow(pointerId, handlers),
  )
  return { isDragging, handlers, scope }
}

describe('useWindowDragFollower', () => {
  it.for([
    {
      name: 'the pointer is cancelled',
      interrupt: () => new PointerEvent('pointercancel', { pointerId: 1 }),
    },
    { name: 'the window loses focus', interrupt: () => new Event('blur') },
  ])('cancels the drag without committing when $name', ({ interrupt }) => {
    const { handlers, scope } = followPointer(1)

    window.dispatchEvent(interrupt())
    scope.stop()

    expect(handlers.cancel).toHaveBeenCalledTimes(1)
    expect(handlers.commit).not.toHaveBeenCalled()
  })

  it.for<{
    name: string
    end: (drag: ReturnType<typeof followPointer>) => void
  }>([
    {
      name: 'the drag is over',
      end: ({ isDragging }) => {
        isDragging.value = false
      },
    },
    { name: 'its scope is disposed', end: ({ scope }) => scope.stop() },
  ])('stops following once $name', ({ end }) => {
    const drag = followPointer(1)

    end(drag)
    window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1 }))
    drag.scope.stop()

    expect(drag.handlers.commit).not.toHaveBeenCalled()
  })
})
