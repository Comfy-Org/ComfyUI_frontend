import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import type { EffectScope, Ref } from 'vue'

import type { useAppMode } from '@/composables/useAppMode'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useChromeZoomForwarding } from '@/renderer/core/canvas/useChromeZoomForwarding'

function wheelOn(
  target: EventTarget,
  init: WheelEventInit = { ctrlKey: true, deltaY: -10 }
): WheelEvent {
  const event = new WheelEvent('wheel', {
    ...init,
    bubbles: true,
    cancelable: true
  })
  Object.defineProperty(event, 'ctrlKey', { value: !!init.ctrlKey })
  target.dispatchEvent(event)
  return event
}

const mocks = vi.hoisted(() => ({
  isAppMode: null as unknown as Ref<boolean>
}))
vi.mock(import('@/composables/useAppMode'), async () => {
  const { computed, ref } = await import('vue')
  mocks.isAppMode = ref(false)
  const appMode: Partial<ReturnType<typeof useAppMode>> = {
    isAppMode: computed(() => mocks.isAppMode.value),
    setMode: vi.fn()
  }
  return { useAppMode: () => appMode as ReturnType<typeof useAppMode> }
})

describe('useChromeZoomForwarding', () => {
  let scope: EffectScope
  let canvasEl: HTMLCanvasElement
  let forwarded: WheelEvent[]

  beforeEach(() => {
    document.body.innerHTML = ''
    canvasEl = document.createElement('canvas')
    document.body.append(canvasEl)
    forwarded = []
    canvasEl.addEventListener('wheel', (e) => forwarded.push(e))
    const canvas: Partial<LGraphCanvas> = { canvas: canvasEl }
    useCanvasStore().canvas = canvas as LGraphCanvas
    mocks.isAppMode.value = false
    scope = effectScope()
    scope.run(() => useChromeZoomForwarding())
  })

  afterEach(() => scope.stop())

  function chrome(html = '<aside><input /></aside>'): HTMLElement {
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.append(host)
    return host.querySelector('input') ?? host
  }

  it('zooms the graph instead of the page for a pinch over a sidebar', () => {
    const event = wheelOn(chrome())

    expect(event.defaultPrevented).toBe(true)
    expect(forwarded).toHaveLength(1)
    expect(forwarded[0].deltaY).toBe(-10)
  })

  it('leaves plain scrolling over the chrome to the browser', () => {
    const event = wheelOn(chrome(), { deltaY: 40 })

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })

  it('does not re-forward a gesture made on the canvas itself', () => {
    wheelOn(canvasEl)

    expect(forwarded).toHaveLength(1)
  })

  it.for([
    '<div role="dialog"><input /></div>',
    '<div role="menu"><input /></div>',
    '<div class="p-popover"><input /></div>'
  ])('keeps browser handling inside an open overlay: %s', (html) => {
    const event = wheelOn(chrome(html))

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })

  it('keeps browser handling on a modal backdrop outside the dialog card', () => {
    const modal = document.createElement('div')
    modal.setAttribute('aria-modal', 'true')
    document.body.append(modal)
    const event = wheelOn(chrome('<div class="scrim"><input /></div>'))

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })

  it('skips gestures a component already handled', () => {
    const host = chrome()
    host.addEventListener('wheel', (e) => e.preventDefault())
    wheelOn(host)

    expect(forwarded).toHaveLength(0)
  })

  it('does nothing in app mode, where the graph is hidden', () => {
    mocks.isAppMode.value = true
    const event = wheelOn(chrome())

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })
})
