import { render, screen } from '@testing-library/vue'
import { SplitterGroup, SplitterPanel, SplitterResizeHandle } from 'reka-ui'
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent, h } from 'vue'

// Guards patches/reka-ui@2.11.0.patch: reka-ui's resize-handle registry compares
// stacking order between the pointerup target and each handle, and asserts the
// two share a DOM ancestor. When the target was removed from the DOM before
// pointerup, that assert threw "Assertion failed!" from a window listener.
const Layout = defineComponent({
  setup: () => () =>
    h(SplitterGroup, { direction: 'horizontal' }, () => [
      h(SplitterPanel, { defaultSize: 50 }, () => 'left'),
      h(SplitterResizeHandle, { 'data-testid': 'handle' }),
      h(SplitterPanel, { defaultSize: 50 }, () => 'right')
    ])
})

describe('reka-ui splitter pointerup on a detached target', () => {
  const cleanups: Array<() => void> = []
  afterEach(() => {
    while (cleanups.length) cleanups.pop()?.()
  })

  it('does not throw when the pointerup target left the DOM', () => {
    const { unmount } = render(Layout)
    cleanups.push(unmount)

    const errors: unknown[] = []
    const onError = (event: ErrorEvent) => errors.push(event.error)
    window.addEventListener('error', onError)
    cleanups.push(() => window.removeEventListener('error', onError))

    const handle = screen.getByTestId('handle')
    handle.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, clientX: 0, clientY: 0 })
    )

    const target = document.createElement('div')
    document.body.appendChild(target)
    const detach = () => target.remove()
    window.addEventListener('mouseup', detach, { capture: true })
    cleanups.push(() =>
      window.removeEventListener('mouseup', detach, { capture: true })
    )

    expect(() =>
      target.dispatchEvent(
        new MouseEvent('mouseup', { bubbles: true, clientX: 0, clientY: 0 })
      )
    ).not.toThrow()
    expect(target.isConnected).toBe(false)
    expect(errors).toEqual([])
  })
})
