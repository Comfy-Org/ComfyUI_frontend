import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { toggleCanvasReadOnly } from '@/lib/litegraph/src/canvas/readOnly'
import { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createMockCanvasRenderingContext2D } from '@/utils/__tests__/canvasTestUtils'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))

describe('LGraphCanvas link drag auto-pan', () => {
  let canvas: LGraphCanvas
  let canvasElement: HTMLCanvasElement

  beforeEach(() => {
    vi.useFakeTimers()

    canvasElement = document.createElement('canvas')
    canvasElement.width = 800
    canvasElement.height = 600

    canvasElement.getContext = vi
      .fn()
      .mockReturnValue(createMockCanvasRenderingContext2D())
    canvasElement.getBoundingClientRect = vi.fn().mockReturnValue({
      left: 0,
      top: 0,
      right: 800,
      bottom: 600,
      width: 800,
      height: 600,
      x: 0,
      y: 0,
      toJSON: () => {},
    })

    const graph = new LGraph()
    canvas = new LGraphCanvas(canvasElement, graph, {
      skip_render: true,
      skip_events: true,
    })
    vi.spyOn(canvas, 'draw').mockImplementation(() => {})
    canvas.startRendering()
  })

  afterEach(() => {
    canvas.pointer.finally?.()
    canvas.stopRendering()
  })

  function pressLink(clientX: number, clientY: number) {
    canvas.processMouseDown(
      new PointerEvent('pointerdown', {
        button: 0,
        buttons: 1,
        clientX,
        clientY,
        isPrimary: true,
      }),
    )
    canvas.linkConnector.state.connectingTo = 'output'
    canvas['_linkConnectorDrop']()
  }

  function movePointer(clientX: number, clientY: number) {
    canvas.processMouseMove(
      new PointerEvent('pointermove', {
        buttons: 1,
        clientX,
        clientY,
        isPrimary: true,
      }),
    )
  }

  function dragLinkTo(clientX: number, clientY: number) {
    pressLink(400, 300)
    movePointer(clientX, clientY)
  }

  function space(type: 'keydown' | 'keyup') {
    const event = new KeyboardEvent(type, { key: ' ' })
    Object.defineProperty(event, 'target', { value: canvasElement })
    canvas.processKey(event)
  }

  it('does not pan while a press near the edge stays within click drift', () => {
    pressLink(5, 300)
    const offsetBefore = [...canvas.ds.offset]

    vi.advanceTimersByTime(16)

    expect([...canvas.ds.offset]).toEqual(offsetBefore)
  })

  it('pans once a press near the edge drags past click drift', () => {
    pressLink(5, 300)
    movePointer(5, 340)
    const offsetBefore = [...canvas.ds.offset]

    vi.advanceTimersByTime(16)

    expect([...canvas.ds.offset]).not.toEqual(offsetBefore)
  })

  it('does not pan when Space is tapped during a still press near the edge', () => {
    pressLink(5, 300)
    space('keydown')
    space('keyup')
    const offsetBefore = [...canvas.ds.offset]

    vi.advanceTimersByTime(16)

    expect([...canvas.ds.offset]).toEqual(offsetBefore)
  })

  it.for([
    {
      name: 'a link drag',
      start: () => {
        dragLinkTo(5, 300)
        space('keydown')
      },
    },
    {
      name: 'a drag that starts while Space is held',
      start: () => {
        pressLink(5, 300)
        space('keydown')
        movePointer(5, 340)
      },
    },
  ])('auto-pans $name only once Space is released', ({ start }) => {
    start()
    const offsetWhileSpacePanning = [...canvas.ds.offset]

    vi.advanceTimersByTime(16)

    expect([...canvas.ds.offset]).toEqual(offsetWhileSpacePanning)

    space('keyup')
    vi.advanceTimersByTime(16)

    expect([...canvas.ds.offset]).not.toEqual(offsetWhileSpacePanning)
  })

  it('keeps graph_mouse consistent with offset after auto-pan', () => {
    dragLinkTo(5, 300)

    vi.advanceTimersByTime(16)

    const { scale } = canvas.ds
    expect(canvas.graph_mouse[0]).toBeCloseTo(
      canvas.mouse[0] / scale - canvas.ds.offset[0],
    )
    expect(canvas.graph_mouse[1]).toBeCloseTo(
      canvas.mouse[1] / scale - canvas.ds.offset[1],
    )
  })

  it('keeps graph_mouse consistent with zoom applied', () => {
    canvas.ds.scale = 2
    dragLinkTo(5, 300)

    vi.advanceTimersByTime(16)

    expect(canvas.graph_mouse[0]).toBeCloseTo(
      canvas.mouse[0] / 2 - canvas.ds.offset[0],
    )
    expect(canvas.graph_mouse[1]).toBeCloseTo(
      canvas.mouse[1] / 2 - canvas.ds.offset[1],
    )
  })

  it.for([false, true])(
    'ends Space panning on blur and restores read_only=%s without a keyup',
    (readOnly) => {
      dragLinkTo(300, 300)
      canvas.read_only = readOnly
      space('keydown')
      expect(canvas.dragging_canvas).toBe(true)

      window.dispatchEvent(new Event('blur'))
      const offset = [...canvas.ds.offset]
      canvas.processMouseMove(
        new PointerEvent('pointermove', {
          buttons: 0,
          clientX: 350,
          clientY: 320,
          isPrimary: true,
        }),
      )

      expect([...canvas.ds.offset]).toEqual(offset)
      expect(canvas.dragging_canvas).toBe(false)
      expect(canvas.read_only).toBe(readOnly)
      expect(canvas.linkConnector.isConnecting).toBe(false)
    },
  )

  function startZoom() {
    canvas.dragZoomEnabled = true
    canvas.processMouseDown(
      new PointerEvent('pointerdown', {
        buttons: 1,
        ctrlKey: true,
        shiftKey: true,
      }),
    )
  }

  it.for([false, true])(
    'restores read_only=%s after losing focus with Space during zoom and no link drag',
    (locked) => {
      canvas.read_only = locked
      startZoom()
      space('keydown')
      expect(canvas.read_only).toBe(true)

      window.dispatchEvent(new Event('blur'))

      expect(canvas.read_only).toBe(locked)
      expect(canvas.dragging_canvas).toBe(false)
    },
  )

  it('releases Space on blur after an off-canvas zoom release', () => {
    startZoom()
    space('keydown')
    document.body.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true }),
    )
    expect(canvas.read_only).toBe(true)

    window.dispatchEvent(new Event('blur'))
    canvas.processMouseMove(new PointerEvent('pointermove', { buttons: 0 }))
    expect(canvas.read_only).toBe(false)
    expect(canvas.dragging_canvas).toBe(false)
  })

  it('stops listening on Space keyup after an off-canvas zoom release', () => {
    startZoom()
    space('keydown')
    document.body.dispatchEvent(
      new PointerEvent('pointerup', { bubbles: true }),
    )
    space('keyup')
    expect(canvas.read_only).toBe(false)

    space('keydown')
    window.dispatchEvent(new Event('blur'))
    expect(canvas.read_only).toBe(true)
    space('keyup')
  })

  it('restores editing when zoom starts before Space during a link drag', () => {
    dragLinkTo(300, 300)
    startZoom()
    space('keydown')
    space('keyup')
    canvas.processMouseMove(new PointerEvent('pointermove', { buttons: 0 }))
    expect(canvas.read_only).toBe(false)
  })

  it('still ends Space panning on window blur after a vetoed Escape', () => {
    dragLinkTo(300, 300)
    space('keydown')
    canvas.linkConnector.events.addEventListener(
      'reset',
      (e) => e.preventDefault(),
      { once: true },
    )
    canvas.processKey(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(canvas.linkConnector.isConnecting).toBe(true)
    window.dispatchEvent(new Event('blur'))
    expect(canvas.read_only).toBe(false)
    expect(canvas.dragging_canvas).toBe(false)
    expect(canvas.linkConnector.isConnecting).toBe(false)
  })

  it('keeps the link pan active when an element loses focus', () => {
    dragLinkTo(300, 300)
    space('keydown')
    document.body.dispatchEvent(new FocusEvent('blur'))
    expect(canvas.dragging_canvas).toBe(true)
    expect(canvas.read_only).toBe(true)
    window.dispatchEvent(new Event('blur'))
    expect(canvas.read_only).toBe(false)
  })

  it('honors Unlock Canvas after the link ends without a Space keyup', () => {
    dragLinkTo(300, 300)
    space('keydown')
    canvas.pointer.reset()
    window.dispatchEvent(new Event('blur'))
    canvas.read_only = false
    expect(canvas.read_only).toBe(false)
  })

  it('keeps a lock requested by a second toggle during an active link pan', () => {
    dragLinkTo(300, 300)
    space('keydown')
    toggleCanvasReadOnly(canvas)
    expect(canvas.read_only).toBe(true)
    toggleCanvasReadOnly(canvas)
    window.dispatchEvent(new Event('blur'))
    expect(canvas.dragging_canvas).toBe(false)
    expect(canvas.read_only).toBe(true)
  })

  it('restores an editable canvas with one toggle after a missed Space keyup', () => {
    dragLinkTo(300, 300)
    space('keydown')
    canvas.pointer.reset()
    window.dispatchEvent(new Event('blur'))
    expect(canvas.read_only).toBe(true)

    toggleCanvasReadOnly(canvas)
    expect(canvas.read_only).toBe(false)
    space('keyup')
    expect(canvas.read_only).toBe(false)
  })

  it('honors Toggle Lock after the link ends without a Space keyup', () => {
    dragLinkTo(300, 300)
    space('keydown')
    canvas.read_only = true
    canvas.pointer.reset()
    window.dispatchEvent(new Event('blur'))
    expect(canvas.read_only).toBe(true)

    toggleCanvasReadOnly(canvas)
    expect(canvas.read_only).toBe(false)
    expect(canvas.dragging_canvas).toBe(false)
  })

  it('leaves an ordinary Space pan alone after the link press finishes', () => {
    dragLinkTo(300, 300)
    space('keydown')
    canvas.pointer.reset()
    canvas.processMouseDown(
      new PointerEvent('pointerdown', {
        button: 0,
        buttons: 1,
        clientX: 400,
        clientY: 300,
        isPrimary: true,
      }),
    )
    expect(canvas.dragging_canvas).toBe(true)
    window.dispatchEvent(new Event('blur'))
    expect(canvas.dragging_canvas).toBe(true)
    expect(canvas.read_only).toBe(true)
    space('keyup')
  })

  it('preserves a lock applied during zoom before Space starts', () => {
    dragLinkTo(300, 300)
    startZoom()
    canvas.read_only = true
    space('keydown')
    window.dispatchEvent(new Event('blur'))
    canvas.processMouseMove(new PointerEvent('pointermove', { buttons: 0 }))
    expect(canvas.read_only).toBe(true)
  })

  it('restores editing when Space is pressed again after zoom loses focus', () => {
    dragLinkTo(300, 300)
    space('keydown')
    startZoom()
    window.dispatchEvent(new Event('blur'))
    space('keydown')
    canvas.processMouseMove(new PointerEvent('pointermove', { buttons: 0 }))
    space('keyup')
    expect(canvas.read_only).toBe(false)
  })

  it('preserves a lock applied after link blur ends zoom', () => {
    dragLinkTo(300, 300)
    space('keydown')
    startZoom()
    window.dispatchEvent(new Event('blur'))
    canvas.read_only = true
    canvas.processMouseMove(new PointerEvent('pointermove', { buttons: 0 }))
    expect(canvas.read_only).toBe(true)
  })

  it('restores editing after a Space-panned link drag loses focus during zoom', () => {
    dragLinkTo(300, 300)
    space('keydown')
    startZoom()
    window.dispatchEvent(new Event('blur'))

    expect(canvas.read_only).toBe(false)
    expect(canvas.linkConnector.isConnecting).toBe(false)
  })

  it('preserves a canvas lock applied during a Space-panned link drag', () => {
    dragLinkTo(300, 300)
    space('keydown')
    canvas.read_only = true
    window.dispatchEvent(new Event('blur'))
    space('keyup')

    expect(canvas.read_only).toBe(true)
    expect(canvas.dragging_canvas).toBe(false)
    expect(canvas.linkConnector.isConnecting).toBe(false)
  })

  it('cancels the link and stops auto-pan when the window loses focus', () => {
    dragLinkTo(5, 300)
    expect(canvas.linkConnector.isConnecting).toBe(true)

    window.dispatchEvent(new Event('blur'))
    const offset = [...canvas.ds.offset]
    vi.advanceTimersByTime(16)

    expect(canvas.linkConnector.isConnecting).toBe(false)
    expect([...canvas.ds.offset]).toEqual(offset)
  })

  it('leaves a subsequent canvas press alone after a link drag ends', () => {
    dragLinkTo(5, 300)
    canvas.pointer.reset()
    canvas.processMouseDown(
      new PointerEvent('pointerdown', {
        button: 0,
        buttons: 1,
        clientX: 400,
        clientY: 300,
        isPrimary: true,
      }),
    )

    window.dispatchEvent(new Event('blur'))

    expect(canvas.pointer.isDown).toBe(true)
  })

  it('pans the viewport when pointer is near edge', () => {
    dragLinkTo(5, 300)

    const offsetBefore = canvas.ds.offset[0]

    vi.advanceTimersByTime(16)

    expect(canvas.ds.offset[0]).not.toBe(offsetBefore)
  })

  it('marks canvas dirty when auto-pan fires', () => {
    dragLinkTo(5, 300)

    canvas.dirty_canvas = false
    canvas.dirty_bgcanvas = false

    vi.advanceTimersByTime(16)

    expect(canvas.dirty_canvas).toBe(true)
    expect(canvas.dirty_bgcanvas).toBe(true)
  })

  it('stops auto-pan when pointer.finally fires', () => {
    pressLink(400, 300)
    expect(canvas['_autoPan']).not.toBeNull()

    canvas.pointer.finally!()

    expect(canvas['_autoPan']).toBeNull()
  })

  it('does not pan when pointer is in the center', () => {
    dragLinkTo(440, 300)

    const offsetBefore = [...canvas.ds.offset]

    vi.advanceTimersByTime(16)

    expect(canvas.ds.offset[0]).toBe(offsetBefore[0])
    expect(canvas.ds.offset[1]).toBe(offsetBefore[1])
  })
})
