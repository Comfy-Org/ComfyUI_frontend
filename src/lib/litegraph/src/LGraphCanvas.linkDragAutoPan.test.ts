import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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

  it.for([false, true])(
    'restores read_only=%s when the initiating pointer cancels before blur',
    (readOnly) => {
      dragLinkTo(300, 300)
      canvas.read_only = readOnly
      space('keydown')
      expect(canvas.dragging_canvas).toBe(true)
      canvas.processMouseCancel(
        new PointerEvent('pointercancel', { isPrimary: true }),
      )
      window.dispatchEvent(new Event('blur'))

      expect(canvas.linkConnector.isConnecting).toBe(false)
      expect(canvas.read_only).toBe(readOnly)
      expect(canvas.dragging_canvas).toBe(false)
    },
  )

  it('ignores Space auto-repeat after pointer cancellation until a fresh press', () => {
    dragLinkTo(300, 300)
    space('keydown')
    canvas.processMouseCancel(
      new PointerEvent('pointercancel', { isPrimary: true }),
    )
    expect(canvas.read_only).toBe(false)

    const repeat = new KeyboardEvent('keydown', {
      key: ' ',
      repeat: true,
      cancelable: true,
    })
    canvas.processKey(repeat)
    window.dispatchEvent(new Event('blur'))
    expect(repeat.defaultPrevented).toBe(true)
    expect(canvas.read_only).toBe(false)
    expect(canvas.dragging_canvas).toBe(false)

    space('keydown')
    expect(canvas.read_only).toBe(true)
    space('keyup')
    expect(canvas.read_only).toBe(false)
  })

  it.for(['pointerup', 'pointercancel'] as const)(
    'keeps blur cleanup on the original link press after a second primary pointer sends %s',
    (end) => {
      dragLinkTo(300, 300)
      space('keydown')
      const pen = {
        pointerType: 'pen',
        pointerId: 2,
        isPrimary: true,
        clientX: 350,
        clientY: 320,
      }
      canvas.processMouseDown(
        new PointerEvent('pointerdown', { ...pen, buttons: 1 }),
      )
      canvas.processMouseMove(
        new PointerEvent('pointermove', { ...pen, buttons: 1 }),
      )
      expect([...canvas.mouse]).toEqual([300, 300])
      const finish = {
        pointerup: () =>
          canvas.processMouseUp(new PointerEvent('pointerup', pen)),
        pointercancel: () =>
          canvas.processMouseCancel(new PointerEvent('pointercancel', pen)),
      }
      finish[end]()
      expect(canvas.linkConnector.isConnecting).toBe(true)
      window.dispatchEvent(new Event('blur'))
      expect(canvas.read_only).toBe(false)
      expect(canvas.dragging_canvas).toBe(false)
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

  it.for(['keyup', 'blur'] as const)(
    'keeps an explicit unlock after repeated Space keydown and %s',
    (end) => {
      dragLinkTo(300, 300)
      space('keydown')
      canvas.read_only = false
      space('keydown')

      const finish = {
        keyup: () => space('keyup'),
        blur: () => window.dispatchEvent(new Event('blur')),
      }
      finish[end]()
      expect(canvas.read_only).toBe(false)
    },
  )

  it.for(['Space', 'zoom'] as const)(
    'restores editing when %s ends first during a Space-panned link drag',
    (first) => {
      dragLinkTo(300, 300)
      space('keydown')
      startZoom()

      const endZoom = () =>
        canvas.processMouseMove(new PointerEvent('pointermove', { buttons: 0 }))
      const endSpace = () => space('keyup')
      const [endFirst, endLast] = {
        Space: [endSpace, endZoom],
        zoom: [endZoom, endSpace],
      }[first]
      endFirst()
      expect(canvas.read_only).toBe(true)
      endLast()
      expect(canvas.read_only).toBe(false)
    },
  )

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

  it('restores editing after a Space-panned link drag loses focus during zoom', () => {
    dragLinkTo(300, 300)
    space('keydown')
    startZoom()
    window.dispatchEvent(new Event('blur'))

    expect(canvas.read_only).toBe(false)
    expect(canvas.linkConnector.isConnecting).toBe(false)
  })

  it('keeps a lock toggled during a Space-panned link drag after blur', () => {
    dragLinkTo(300, 300)
    space('keydown')
    canvas.editing.toggle()
    window.dispatchEvent(new Event('blur'))
    expect(canvas.linkConnector.isConnecting).toBe(false)
    expect(canvas.read_only).toBe(true)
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
