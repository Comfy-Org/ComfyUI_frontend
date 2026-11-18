import { describe, expect, it } from 'vitest'

import { keepsWheel, scrollableThreadAt } from './canvasAgentWheel'

function overlay({ overflowing }: { overflowing: boolean }) {
  const layer = document.createElement('div')
  const thread = document.createElement('div')
  thread.dataset.wheelScroll = ''
  Object.defineProperty(thread, 'scrollHeight', {
    value: overflowing ? 900 : 200
  })
  Object.defineProperty(thread, 'clientHeight', { value: 200 })
  const message = document.createElement('p')
  const pin = document.createElement('button')
  thread.append(message)
  layer.append(thread, pin)
  return { layer, message, pin }
}

function wheelOn(target: Element, init: WheelEventInit = { deltaY: 120 }) {
  const event = new WheelEvent('wheel', init)
  Object.defineProperties(event, {
    target: { value: target },
    ctrlKey: { value: !!init.ctrlKey },
    metaKey: { value: !!init.metaKey }
  })
  return event
}

describe('wheel over the canvas agent overlays', () => {
  it('goes to the canvas over a pin', () => {
    const { layer, pin } = overlay({ overflowing: true })
    expect(keepsWheel(wheelOn(pin), layer)).toBe(false)
  })

  it('goes to the canvas over a thread too short to scroll', () => {
    const { layer, message } = overlay({ overflowing: false })
    expect(scrollableThreadAt(message, layer)).toBeUndefined()
    expect(keepsWheel(wheelOn(message), layer)).toBe(false)
  })

  it('stays in a long thread for a plain vertical wheel', () => {
    const { layer, message } = overlay({ overflowing: true })
    expect(keepsWheel(wheelOn(message), layer)).toBe(true)
  })

  it.for([
    { gesture: 'ctrl + wheel', init: { deltaY: -120, ctrlKey: true } },
    { gesture: 'pinch', init: { deltaY: -4, ctrlKey: true } },
    { gesture: '⌘ + wheel', init: { deltaY: -120, metaKey: true } },
    { gesture: 'a horizontal swipe', init: { deltaX: 80, deltaY: 4 } }
  ])(
    'still zooms or pans the canvas with $gesture over a long thread',
    ({ init }) => {
      const { layer, message } = overlay({ overflowing: true })
      expect(keepsWheel(wheelOn(message, init), layer)).toBe(false)
    }
  )

  it('ignores a thread outside the overlay', () => {
    const { message } = overlay({ overflowing: true })
    expect(
      scrollableThreadAt(message, document.createElement('div'))
    ).toBeUndefined()
  })
})
