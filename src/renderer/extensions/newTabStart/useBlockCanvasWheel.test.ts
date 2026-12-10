import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import { useBlockCanvasWheel } from './useBlockCanvasWheel'

function dispatchWheel(target: EventTarget): WheelEvent {
  const event = new WheelEvent('wheel', {
    deltaY: 120,
    bubbles: true,
    cancelable: true
  })
  target.dispatchEvent(event)
  return event
}

function setup(initialActive = true) {
  const canvas = document.createElement('canvas')
  const list = document.createElement('div')
  document.body.append(canvas, list)

  const onCanvasWheel = vi.fn()
  const onListWheel = vi.fn()
  canvas.addEventListener('wheel', onCanvasWheel, false)
  list.addEventListener('wheel', onListWheel, false)

  const active = ref(initialActive)
  const scope = effectScope()
  scope.run(() => useBlockCanvasWheel(active, () => canvas))

  onTestFinished(() => {
    scope.stop()
    canvas.removeEventListener('wheel', onCanvasWheel, false)
    list.removeEventListener('wheel', onListWheel, false)
    canvas.remove()
    list.remove()
  })

  return { active, canvas, list, onCanvasWheel, onListWheel, scope }
}

describe('useBlockCanvasWheel', () => {
  it('blocks wheel events targeting the canvas while active', () => {
    const { canvas, onCanvasWheel } = setup(true)

    const event = dispatchWheel(canvas)

    expect(event.defaultPrevented).toBe(true)
    expect(onCanvasWheel).not.toHaveBeenCalled()
  })

  it('does not interfere with wheel events targeting scrollable content', () => {
    const { list, onListWheel } = setup(true)

    const event = dispatchWheel(list)

    expect(event.defaultPrevented).toBe(false)
    expect(onListWheel).toHaveBeenCalledTimes(1)
  })

  it('does not attach when inactive and removes the listener once hidden', () => {
    const { active, canvas, onCanvasWheel } = setup(false)

    expect(dispatchWheel(canvas).defaultPrevented).toBe(false)
    expect(onCanvasWheel).toHaveBeenCalledTimes(1)

    active.value = true
    expect(dispatchWheel(canvas).defaultPrevented).toBe(true)
    expect(onCanvasWheel).toHaveBeenCalledTimes(1)

    active.value = false
    expect(dispatchWheel(canvas).defaultPrevented).toBe(false)
    expect(onCanvasWheel).toHaveBeenCalledTimes(2)
  })

  it('removes the listener when the scope is disposed', () => {
    const { canvas, onCanvasWheel, scope } = setup(true)

    scope.stop()
    const event = dispatchWheel(canvas)

    expect(event.defaultPrevented).toBe(false)
    expect(onCanvasWheel).toHaveBeenCalledTimes(1)
  })
})
