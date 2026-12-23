import { createMockCanvas } from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, ref } from 'vue'
import type { EffectScope } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useChromeZoomForwarding } from '@/renderer/core/canvas/useChromeZoomForwarding'

type WheelOnOptions = WheelEventInit
type ChromeOptions = { html?: string }
type MountForwardingOptions = { appMode?: boolean }

function wheelOn(
  target: EventTarget,
  init: WheelOnOptions = { ctrlKey: true, deltaY: -10 },
): WheelEvent {
  const event = new WheelEvent('wheel', {
    ...init,
    bubbles: true,
    cancelable: true,
  })
  Object.defineProperty(event, 'ctrlKey', { value: !!init.ctrlKey })
  target.dispatchEvent(event)
  return event
}

vi.mock(import('@/composables/useAppMode'))

const appModeActive = ref(false)

function mockAppMode() {
  const appMode = useAppMode()
  vi.mocked(useAppMode).mockReturnValue({
    ...appMode,
    isAppMode: computed(() => appModeActive.value),
  })
}

describe('useChromeZoomForwarding', () => {
  let scope: EffectScope | undefined
  let canvasEl: HTMLCanvasElement
  let forwarded: WheelEvent[]

  function mountForwarding({ appMode = false }: MountForwardingOptions = {}) {
    appModeActive.value = appMode
    mockAppMode()
    useCanvasStore().canvas = createMockCanvas({ canvas: canvasEl })
    scope = effectScope()
    scope.run(() => useChromeZoomForwarding())
  }

  beforeEach(() => {
    canvasEl = document.createElement('canvas')
    document.body.append(canvasEl)
    forwarded = []
    canvasEl.addEventListener('wheel', (e) => forwarded.push(e))
  })

  afterEach(() => {
    scope?.stop()
    scope = undefined
  })

  function chrome({
    html = '<aside><input /></aside>',
  }: ChromeOptions = {}): HTMLElement {
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.append(host)
    return host.querySelector('input') ?? host
  }

  it('zooms the graph instead of the page for a pinch over a sidebar', () => {
    mountForwarding()
    const event = wheelOn(chrome())

    expect(event.defaultPrevented).toBe(true)
    expect(forwarded).toHaveLength(1)
    expect(forwarded[0].deltaY).toBe(-10)
  })

  it('leaves plain scrolling over the chrome to the browser', () => {
    mountForwarding()
    const event = wheelOn(chrome(), { deltaY: 40 })

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })

  it('does not re-forward a gesture made on the canvas itself', () => {
    mountForwarding()
    wheelOn(canvasEl)

    expect(forwarded).toHaveLength(1)
  })

  it.for([
    '<div role="dialog"><input /></div>',
    '<div role="menu"><input /></div>',
    '<div data-reka-popper-content-wrapper><input /></div>',
    '<div class="comfy-modal"><input /></div>',
    '<div class="litegraph litecontextmenu"><input /></div>',
    '<div class="litegraph litesearchbox graphdialog rounded"><input /></div>',
    '<div class="graphdialog"><input /></div>',
    '<div data-slot="dialog-overlay"><input /></div>',
  ])('keeps browser handling inside an open overlay: %s', (html) => {
    mountForwarding()
    const event = wheelOn(chrome({ html }))

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })

  it('keeps browser handling on a modal backdrop outside the dialog card', () => {
    mountForwarding()
    const modal = document.createElement('div')
    modal.setAttribute('aria-modal', 'true')
    document.body.append(modal)
    const event = wheelOn(
      chrome({ html: '<div class="scrim"><input /></div>' }),
    )

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })

  it.for([
    '<div hidden><div aria-modal="true"></div></div>',
    '<div style="display: none"><div aria-modal="true"></div></div>',
    '<div aria-modal="true" style="display: none"></div>',
  ])('still zooms the graph when a modal is mounted but hidden: %s', (html) => {
    mountForwarding()
    const host = document.createElement('div')
    host.innerHTML = html
    document.body.append(host)
    const event = wheelOn(chrome())

    expect(event.defaultPrevented).toBe(true)
    expect(forwarded).toHaveLength(1)
  })

  it('skips gestures a component already handled', () => {
    mountForwarding()
    const host = chrome()
    host.addEventListener('wheel', (e) => e.preventDefault())
    wheelOn(host)

    expect(forwarded).toHaveLength(0)
  })

  it('does nothing in app mode, where the graph is hidden', () => {
    mountForwarding({ appMode: true })
    const event = wheelOn(chrome())

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })
  it('follows a switch to app mode made after mounting', () => {
    mountForwarding()
    appModeActive.value = true
    const event = wheelOn(chrome())

    expect(event.defaultPrevented).toBe(false)
    expect(forwarded).toHaveLength(0)
  })

  it('follows a switch back to graph mode made after mounting', () => {
    mountForwarding({ appMode: true })
    appModeActive.value = false
    const event = wheelOn(chrome())

    expect(event.defaultPrevented).toBe(true)
    expect(forwarded).toHaveLength(1)
  })
})
