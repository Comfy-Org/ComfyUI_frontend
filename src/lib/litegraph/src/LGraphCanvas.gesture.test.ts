import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import type { PointerEventOptions } from '@/lib/litegraph/src/__fixtures__/canvasHarness'
import {
  addGroup,
  addNode,
  createCanvas,
  keyEvent,
  loseCapture,
  pointerEvent,
  selectedTitles
} from '@/lib/litegraph/src/__fixtures__/canvasHarness'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import type {
  LGraphCanvas,
  LGraphGroup,
  LGraphNode,
  LLink
} from '@/lib/litegraph/src/litegraph'
import {
  CanvasPointer,
  LGraph,
  LiteGraph,
  Reroute
} from '@/lib/litegraph/src/litegraph'
import {
  getSelectedLinkIds,
  getSelectedSocket
} from '@/lib/litegraph/src/canvas/linkSelection'
import { LinkRenderType } from '@comfyorg/graph-model/globalEnums'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'

vi.mock(import('@/renderer/core/layout/store/layoutStore'))

type Point = [number, number]

/** Node A body. */
const A_BODY: Point = [70, 70]
/** Node A title bar, right of the collapse box. */
const A_TITLE: Point = [90, 30]
/** Node B body. */
const B_BODY: Point = [340, 70]
/** Group title bar, between nodes A and B. */
const G_TITLE: Point = [220, 10]
/** Bottom-right resize handle of the 500x300 group. */
const G_RESIZE: Point = [497, 297]
/** Reroute on the A to B link, below both nodes. */
const REROUTE: Point = [200, 200]
/** Center marker of the A to B link, below both nodes. */
const LINK_CENTER: Point = [200, 250]
/** Empty canvas, outside every node and group. */
const EMPTY: Point = [600, 500]
/** Well past {@link CanvasPointer.maxClickDrift}. */
const FAR: Point = [20, 30]
/** Within {@link CanvasPointer.maxClickDrift}. */
const NEAR: Point = [1, 0]

function shifted([x, y]: Point, [dx, dy]: Point): Point {
  return [x + dx, y + dy]
}

function posOf(item: LGraphNode | LGraphGroup): Point {
  return [item.pos[0], item.pos[1]]
}

function connect(from: LGraphNode, to: LGraphNode) {
  from.addOutput('out', '*')
  to.addInput('in', '*')
  const link = from.connect(0, to, 0)
  assert(link)
  return link
}

class Gesture {
  clock = 0
  constructor(readonly canvas: LGraphCanvas) {}

  private stamp(advance: number) {
    this.clock += advance
    return this.clock
  }

  press([x, y]: Point, options: PointerEventOptions = {}, after = 1) {
    const { graph } = this.canvas
    assert(graph, 'canvas graph is required')
    this.canvas.visible_nodes = [...graph.nodes]
    this.canvas.processMouseDown(
      pointerEvent('pointerdown', x, y, {
        timeStamp: this.stamp(after),
        ...options
      })
    )
  }

  move([x, y]: Point, options: PointerEventOptions = {}, after = 1) {
    this.canvas.processMouseMove(
      pointerEvent('pointermove', x, y, {
        timeStamp: this.stamp(after),
        ...options
      })
    )
  }

  release([x, y]: Point, options: PointerEventOptions = {}, after = 1) {
    this.canvas.processMouseUp(
      pointerEvent('pointerup', x, y, {
        timeStamp: this.stamp(after),
        ...options
      })
    )
  }

  cancel() {
    this.canvas.processMouseCancel()
  }

  click(at: Point, options: PointerEventOptions = {}) {
    this.press(at, options)
    this.release(at, options)
  }

  drag(from: Point, by: Point, options: PointerEventOptions = {}) {
    const to = shifted(from, by)
    this.press(from, options)
    this.move(to, options)
    this.release(to, options)
  }
}

function recordCallbacks(canvas: LGraphCanvas, node: LGraphNode) {
  const log: string[] = []
  const callbackArgs = new Map<string, unknown[][]>()
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      log.push(name)
      const calls = callbackArgs.get(name) ?? []
      calls.push(args)
      callbackArgs.set(name, calls)
    }
  Object.assign(node, {
    onSelected: record('node.onSelected'),
    onDeselected: record('node.onDeselected'),
    onMouseDown: record('node.onMouseDown'),
    onMouseUp: record('node.onMouseUp'),
    onDblClick: record('node.onDblClick')
  })
  canvas.onNodeSelected = record('canvas.onNodeSelected')
  canvas.onNodeDeselected = record('canvas.onNodeDeselected')
  canvas.onNodeMoved = record('canvas.onNodeMoved')
  canvas.onSelectionChange = record('canvas.onSelectionChange')
  canvas.onShowNodePanel = record('canvas.onShowNodePanel')
  canvas.onNodeDblClicked = record('canvas.onNodeDblClicked')
  vi.spyOn(canvas, 'bringToFront').mockImplementation(record('bringToFront'))
  vi.spyOn(canvas, 'processContextMenu').mockImplementation(
    record('processContextMenu')
  )
  vi.spyOn(canvas, 'showLinkMenu').mockImplementation(() => {
    log.push('showLinkMenu')
    return true
  })
  vi.spyOn(canvas, 'showSearchBox').mockImplementation(() => {
    log.push('showSearchBox')
    return document.createElement('div')
  })
  vi.spyOn(canvas, 'emitEvent').mockImplementation(({ subType }) => {
    log.push(`emit.${subType}`)
  })
  return { args: callbackArgs, log }
}

function listenerKeys(spy: {
  mock: {
    calls: Parameters<EventTarget['removeEventListener']>[]
    contexts: unknown[]
  }
}) {
  return spy.mock.calls.map(([type, listener, options], i) => ({
    target: spy.mock.contexts[i],
    type,
    listener,
    capture: typeof options === 'boolean' ? options : Boolean(options?.capture)
  }))
}

describe('CanvasPointer lifecycle callbacks', () => {
  it('passes the release event to click and then runs final cleanup', () => {
    const pointer = new CanvasPointer(document.createElement('canvas'))
    const onClick = vi.fn()
    const finallyCallback = vi.fn()
    const down = pointerEvent('pointerdown', 10, 20)
    const up = pointerEvent('pointerup', 10, 20)

    pointer.down(down)
    pointer.onClick = onClick
    pointer.finally = finallyCallback
    pointer.up(up)

    expect(onClick).toHaveBeenCalledOnce()
    expect(onClick).toHaveBeenCalledWith(up)
    expect(finallyCallback).toHaveBeenCalledOnce()
  })

  it('passes pointer events through the complete drag lifecycle', () => {
    const pointer = new CanvasPointer(document.createElement('canvas'))
    const onDragStart = vi.fn()
    const onDrag = vi.fn()
    const onDragEnd = vi.fn()
    const finallyCallback = vi.fn()
    const down = pointerEvent('pointerdown', 10, 20)
    const move = pointerEvent('pointermove', 30, 40)
    const up = pointerEvent('pointerup', 30, 40)

    pointer.down(down)
    pointer.onDragStart = onDragStart
    pointer.onDrag = onDrag
    pointer.onDragEnd = onDragEnd
    pointer.finally = finallyCallback
    pointer.move(move)
    pointer.up(up)

    expect(onDragStart).toHaveBeenCalledOnce()
    expect(onDragStart).toHaveBeenCalledWith(pointer, move)
    expect(onDrag).toHaveBeenCalledOnce()
    expect(onDrag).toHaveBeenCalledWith(move)
    expect(onDragEnd).toHaveBeenCalledOnce()
    expect(onDragEnd).toHaveBeenCalledWith(up)
    expect(finallyCallback).toHaveBeenCalledOnce()
  })

  it('cancels an active drag when the element loses pointer capture', () => {
    const element = document.createElement('canvas')
    const pointer = new CanvasPointer(element)
    const onDragEnd = vi.fn()
    const finallyCallback = vi.fn()

    pointer.down(pointerEvent('pointerdown', 10, 20))
    pointer.onDragEnd = onDragEnd
    pointer.finally = finallyCallback
    pointer.move(pointerEvent('pointermove', 30, 40))
    loseCapture(element)

    expect(pointer.dragStarted).toBe(false)
    expect(pointer.eDown).toBeUndefined()
    expect(onDragEnd).not.toHaveBeenCalled()
    expect(finallyCallback).toHaveBeenCalledOnce()
  })

  it('ignores lost capture for a different pointer', () => {
    const element = document.createElement('canvas')
    const pointer = new CanvasPointer(element)
    const finallyCallback = vi.fn()

    pointer.down(pointerEvent('pointerdown', 10, 20))
    pointer.finally = finallyCallback
    loseCapture(element, 2)

    expect(finallyCallback).not.toHaveBeenCalled()
  })

  it('forwards movement within the drift threshold to onDrag', () => {
    const pointer = new CanvasPointer(document.createElement('canvas'))
    const onDrag = vi.fn()
    pointer.down(pointerEvent('pointerdown', 10, 20))
    pointer.onDrag = onDrag
    const nudge = pointerEvent('pointermove', 12, 20)

    pointer.move(nudge)

    expect(onDrag).toHaveBeenCalledWith(nudge)
    expect(pointer.dragStarted).toBe(false)
  })

  it('reports a stray pointerup after a completed click as a click', () => {
    const pointer = new CanvasPointer(document.createElement('canvas'))
    pointer.clearEventsOnReset = false
    pointer.down(pointerEvent('pointerdown', 10, 20, { timeStamp: 1 }))
    pointer.up(pointerEvent('pointerup', 10, 20, { timeStamp: 2 }))

    const isClick = pointer.up(
      pointerEvent('pointerup', 10, 20, { timeStamp: 3 })
    )

    expect(isClick).toBe(true)
  })

  it('a callback-less double click starts the next double click', () => {
    const pointer = new CanvasPointer(document.createElement('canvas'))
    const onClick = vi.fn()
    const onDoubleClick = vi.fn()
    const clickAt = (timeStamp: number) => {
      pointer.down(pointerEvent('pointerdown', 10, 20, { timeStamp }))
      pointer.onClick = onClick
      pointer.up(
        pointerEvent('pointerup', 10, 20, { timeStamp: timeStamp + 1 })
      )
    }
    clickAt(100)
    clickAt(300)

    pointer.down(pointerEvent('pointerdown', 10, 20, { timeStamp: 450 }))
    pointer.onClick = onClick
    pointer.onDoubleClick = onDoubleClick
    pointer.up(pointerEvent('pointerup', 10, 20, { timeStamp: 451 }))

    expect(onClick).toHaveBeenCalledTimes(2)
    expect(onDoubleClick).toHaveBeenCalledOnce()
  })

  it('treats callback-less double clicks as normal clicks', () => {
    const pointer = new CanvasPointer(document.createElement('canvas'))
    const onClick = vi.fn()
    const clickAt = (timeStamp: number) => {
      pointer.down(pointerEvent('pointerdown', 10, 20, { timeStamp }))
      pointer.onClick = onClick
      pointer.up(
        pointerEvent('pointerup', 10, 20, { timeStamp: timeStamp + 1 })
      )
    }

    clickAt(100)
    clickAt(200)
    clickAt(300)

    expect(onClick).toHaveBeenCalledTimes(3)
  })

  const releasedButtons = [
    { held: 'no buttons', buttons: 0 },
    { held: 'another button', buttons: 2 }
  ]

  it.for(releasedButtons)(
    'completes the click on a pointermove with $held held',
    ({ buttons }) => {
      const pointer = new CanvasPointer(document.createElement('canvas'))
      pointer.clearEventsOnReset = false
      const onClick = vi.fn()
      pointer.down(pointerEvent('pointerdown', 10, 20))
      pointer.onClick = onClick
      const releasedMove = pointerEvent('pointermove', 10, 20, { buttons })

      pointer.move(releasedMove)

      expect(onClick).toHaveBeenCalledWith(releasedMove)
      expect(pointer.eUp).toBe(releasedMove)
    }
  )

  it.for(releasedButtons)(
    'ends the drag, not cancels it, on a pointermove with $held held',
    ({ buttons }) => {
      const pointer = new CanvasPointer(document.createElement('canvas'))
      const onDragEnd = vi.fn()
      const onDragCancel = vi.fn()
      pointer.down(pointerEvent('pointerdown', 10, 20))
      pointer.onDragEnd = onDragEnd
      pointer.onDragCancel = onDragCancel
      pointer.move(pointerEvent('pointermove', 30, 40))
      const releasedMove = pointerEvent('pointermove', 30, 40, { buttons })

      pointer.move(releasedMove)

      expect(onDragEnd).toHaveBeenCalledWith(releasedMove)
      expect(onDragCancel).not.toHaveBeenCalled()
    }
  )

  it('keeps the recorded release when idle hover moves follow it', () => {
    const pointer = new CanvasPointer(document.createElement('canvas'))
    pointer.clearEventsOnReset = false
    pointer.down(pointerEvent('pointerdown', 10, 20))
    const release = pointerEvent('pointerup', 10, 20)
    pointer.up(release)

    pointer.move(pointerEvent('pointermove', 50, 60, { buttons: 0 }))

    expect(pointer.eUp).toBe(release)
  })
})

describe('LGraphCanvas pointer gestures', () => {
  let graph: LGraph
  let canvas: LGraphCanvas
  let a: LGraphNode
  let b: LGraphNode
  let gesture: Gesture
  let callbackArgs: Map<string, unknown[][]>
  let log: string[]

  beforeEach(() => {
    LiteGraph.vueNodesMode = false
    LiteGraph.leftMouseClickBehavior = 'panning'
    graph = new LGraph()
    canvas = createCanvas(graph)
    a = addNode(graph, 'A', 20, 40)
    b = addNode(graph, 'B', 300, 40)
    gesture = new Gesture(canvas)
    ;({ args: callbackArgs, log } = recordCallbacks(canvas, a))
  })

  describe('node', () => {
    it.for([
      {
        click: 'a plain click replacing the selection',
        modifiers: {},
        preselect: ['B'],
        emitted: [['A']]
      },
      {
        click: 'a shift click adding a node',
        modifiers: { shiftKey: true },
        preselect: ['B'],
        emitted: [['A', 'B']]
      },
      {
        click: 'a ctrl click removing a node',
        modifiers: { ctrlKey: true },
        preselect: ['A', 'B'],
        emitted: [['B']]
      }
    ])(
      '$click reports these onSelectionChange payloads',
      ({ modifiers, preselect, emitted }) => {
        const byTitle: Record<string, LGraphNode> = { A: a, B: b }
        canvas.selectItems(preselect.map((title) => byTitle[title]))
        const reported: Positionable[][] = []
        canvas.onSelectionChange = (selected) => {
          reported.push(Object.values(selected))
        }

        gesture.click(A_BODY, modifiers)

        expect(reported).toEqual(
          emitted.map((titles) => titles.map((title) => byTitle[title]))
        )
      }
    )

    it.for(['panning', 'select'] as const)(
      'click selects on release without moving in %s mode',
      (mode) => {
        LiteGraph.leftMouseClickBehavior = mode
        gesture.press(A_BODY)
        expect(selectedTitles(canvas)).toEqual([])

        gesture.release(A_BODY)

        expect(selectedTitles(canvas)).toEqual(['A'])
        expect(posOf(a)).toEqual([20, 40])
        expect(canvas.ds.offset).toEqual([0, 0])
        expect(canvas.dragging_rectangle).toBeNull()
        expect(log).toEqual([
          'bringToFront',
          'node.onMouseDown',
          'node.onSelected',
          'canvas.onNodeSelected',
          'canvas.onSelectionChange'
        ])
        expect(callbackArgs.get('node.onMouseDown')?.[0]?.[0]).toBeInstanceOf(
          PointerEvent
        )
        expect(callbackArgs.get('canvas.onNodeSelected')).toEqual([[a]])
      }
    )

    it('press brings an unpinned node to front before release', () => {
      gesture.press(A_BODY)

      expect(log).toEqual(['bringToFront', 'node.onMouseDown'])
    })

    it('press leaves a pinned node in place', () => {
      a.flags.pinned = true

      gesture.press(A_BODY)

      expect(log).toEqual(['node.onMouseDown'])
    })

    it('drag past the drift threshold selects and moves the node', () => {
      gesture.drag(A_BODY, FAR)

      expect(selectedTitles(canvas)).toEqual(['A'])
      expect(posOf(a)).toEqual([40, 70])
      expect(posOf(b)).toEqual([300, 40])
      expect(canvas.ds.offset).toEqual([0, 0])
      expect(canvas.isDragging).toBe(false)
      expect(log).toEqual([
        'bringToFront',
        'node.onMouseDown',
        'emit.before-change',
        'node.onSelected',
        'canvas.onNodeSelected',
        'canvas.onSelectionChange',
        'canvas.onNodeMoved',
        'emit.after-change'
      ])
      expect(callbackArgs.get('canvas.onNodeMoved')).toEqual([[a]])
    })

    it('shows the grabbing cursor only while dragging', () => {
      gesture.press(A_BODY)
      gesture.move(FAR)
      expect(canvas.canvas.style.cursor).toBe('grabbing')

      gesture.release(FAR)
      expect(canvas.canvas.style.cursor).not.toBe('grabbing')
    })

    it('drag moves every selected node', () => {
      gesture.click(B_BODY)
      gesture.click(A_BODY, { shiftKey: true })

      gesture.drag(A_BODY, FAR)

      expect(posOf(a)).toEqual([40, 70])
      expect(posOf(b)).toEqual([320, 70])
    })

    it.for([
      { speed: 'quick', hold: 10 },
      { speed: 'slow', hold: 500 }
    ])(
      '$speed movement within the drift threshold stays a click',
      ({ hold }) => {
        gesture.press(A_BODY)
        gesture.move(shifted(A_BODY, NEAR), {}, hold)
        gesture.release(shifted(A_BODY, NEAR))

        expect(selectedTitles(canvas)).toEqual(['A'])
        expect(posOf(a)).toEqual([20, 40])
        expect(log).not.toContain('canvas.onNodeMoved')
      }
    )

    it('currently emits onNodeMoved for a far release that did not move the node', () => {
      gesture.press(A_BODY)
      gesture.release(shifted(A_BODY, FAR))

      expect(selectedTitles(canvas)).toEqual(['A'])
      expect(posOf(a)).toEqual([20, 40])
      expect(log).toContain('canvas.onNodeMoved')
    })

    it('releases a hovered node with the pointerup event', () => {
      canvas.visible_nodes = [...graph.nodes]
      gesture.move(A_BODY)
      gesture.press(A_BODY)
      gesture.release(A_BODY)

      expect(callbackArgs.get('node.onMouseUp')).toEqual([
        [expect.any(PointerEvent), expect.any(Array), canvas]
      ])
      expect(callbackArgs.get('node.onMouseUp')?.[0]?.[0]).toMatchObject({
        type: 'pointerup'
      })
    })

    it('releases a hovered node that also captures input once', () => {
      canvas.visible_nodes = [...graph.nodes]
      canvas.node_capturing_input = a
      gesture.move(A_BODY)
      gesture.press(A_BODY)
      gesture.release(A_BODY)

      expect(callbackArgs.get('node.onMouseUp')).toHaveLength(1)
    })

    it('does not release a node when the pointerup ends a link gesture from its slot', () => {
      a.addOutput('value', 'number')
      a.updateArea()
      canvas.visible_nodes = [...graph.nodes]
      const outputPosition = a.getOutputPos(0)
      const slot: Point = [outputPosition[0], outputPosition[1]]
      gesture.move(slot)
      gesture.press(slot)
      gesture.release(slot)

      expect(callbackArgs.get('node.onMouseUp')).toBeUndefined()
    })

    it('starts a link drag from an output slot only once the pointer moves past the click drift', () => {
      const output = a.addOutput('value', 'number')
      a.updateArea()
      const dragNewFromOutput = vi
        .spyOn(canvas.linkConnector, 'dragNewFromOutput')
        .mockImplementation(() => {})
      const [x, y] = a.getOutputPos(0)

      gesture.press([x, y])
      const startedOnPress = dragNewFromOutput.mock.calls.length
      gesture.move([x + CanvasPointer.maxClickDrift + 1, y])

      expect(startedOnPress).toBe(0)
      expect(dragNewFromOutput).toHaveBeenCalledWith(graph, a, output)
    })

    it('two clicks inside the double-click window fire the double-click callbacks once', () => {
      gesture.click(A_TITLE)
      gesture.press(A_TITLE, {}, 50)
      gesture.release(A_TITLE)

      expect(selectedTitles(canvas)).toEqual(['A'])
      expect(log).toEqual([
        'bringToFront',
        'node.onMouseDown',
        'node.onSelected',
        'canvas.onNodeSelected',
        'canvas.onSelectionChange',
        'bringToFront',
        'node.onMouseDown',
        'node.onDblClick',
        'emit.node-double-click',
        'canvas.onShowNodePanel',
        'canvas.onNodeDblClicked'
      ])
    })

    it('two clicks outside the double-click window stay single clicks', () => {
      gesture.click(A_TITLE)
      gesture.press(A_TITLE, {}, CanvasPointer.doubleClickTime + 1)
      gesture.release(A_TITLE)

      expect(log).not.toContain('node.onDblClick')
    })

    it('right press replaces the selection before release, then opens the menu', () => {
      gesture.click(B_BODY)

      gesture.press(A_BODY, { button: 2 })
      expect(selectedTitles(canvas)).toEqual(['A'])
      expect(log).not.toContain('processContextMenu')

      gesture.release(A_BODY, { button: 2 })
      expect(log).toContain('processContextMenu')
    })

    it('right press on a selected node keeps the multi-selection', () => {
      gesture.click(B_BODY)
      gesture.click(A_BODY, { shiftKey: true })

      gesture.click(A_BODY, { button: 2 })

      expect(selectedTitles(canvas)).toEqual(['A', 'B'])
    })

    it('cancel while pressed drops the click', () => {
      gesture.press(A_BODY)
      gesture.cancel()

      expect(selectedTitles(canvas)).toEqual([])
      expect(canvas.pointer.eDown).toBeUndefined()
    })

    it('cancel while dragging keeps and finalizes the moved position', () => {
      gesture.press(A_BODY)
      gesture.move(shifted(A_BODY, FAR))
      gesture.cancel()

      expect(posOf(a)).toEqual([40, 70])
      expect(canvas.isDragging).toBe(false)
      expect(log).toContain('canvas.onNodeMoved')
    })

    it('read-only press on a node pans instead of selecting or moving', () => {
      canvas.read_only = true

      gesture.drag(A_BODY, FAR)

      expect(selectedTitles(canvas)).toEqual([])
      expect(posOf(a)).toEqual([20, 40])
      expect(canvas.ds.offset).toEqual(FAR)
      expect(canvas.dragging_canvas).toBe(false)
    })
  })

  describe('group', () => {
    let group: LGraphGroup

    beforeEach(() => {
      group = addGroup(graph, 'G', [0, 0, 500, 300])
    })

    it('title click selects the group only', () => {
      gesture.click(G_TITLE)

      expect(selectedTitles(canvas)).toEqual(['G'])
      expect(posOf(group)).toEqual([0, 0])
    })

    it('title drag moves the group with its children', () => {
      gesture.drag(G_TITLE, FAR)

      expect(selectedTitles(canvas)).toEqual(['G'])
      expect(posOf(group)).toEqual([20, 30])
      expect(posOf(a)).toEqual([40, 70])
      expect(posOf(b)).toEqual([320, 70])
    })

    it('title double click emits group-double-click', () => {
      gesture.click(G_TITLE)
      gesture.press(G_TITLE, {}, 50)
      gesture.release(G_TITLE)

      expect(log).toEqual([
        'canvas.onSelectionChange',
        'emit.group-double-click'
      ])
    })

    it('ctrl click latches an empty press when release crosses into a group at low zoom', () => {
      canvas.ds.scale = 0.1

      gesture.press([20, -0.1], { ctrlKey: true })
      gesture.release([20, 0.1], { ctrlKey: true })

      expect(selectedTitles(canvas)).toEqual([])
    })

    it('ctrl click latches a group press when release crosses outside at low zoom', () => {
      canvas.ds.scale = 0.1

      gesture.press([20, 0.1], { ctrlKey: true })
      gesture.release([20, -0.1], { ctrlKey: true })

      expect(selectedTitles(canvas)).toEqual(['G'])
    })

    it('press on a non-interactive node over the group title selects the group', () => {
      canvas.allow_interaction = false
      a.pos = [100, 2]
      a.updateArea()

      gesture.press([150, 20])
      expect(canvas.selected_group).toBe(group)

      gesture.release([150, 20])
      expect(selectedTitles(canvas)).toEqual(['G'])
    })

    it.for([
      { click: 'normally', modifiers: {} },
      { click: 'with ctrl', modifiers: { ctrlKey: true } }
    ])(
      'ignores stale reroute hits when links are hidden $click',
      ({ modifiers }) => {
        const link = connect(a, b)
        const reroute = graph.createReroute(G_TITLE, link)
        assert(reroute)
        canvas._visibleReroutes.add(reroute)
        canvas.links_render_mode = LinkRenderType.HIDDEN_LINK

        gesture.click(G_TITLE, modifiers)

        expect(selectedTitles(canvas)).toEqual(['G'])
      }
    )

    it.for([
      { target: 'the title', at: G_TITLE, selectsGroup: true },
      { target: 'the body', at: [220, 150], selectsGroup: true },
      { target: 'the resize handle', at: G_RESIZE, selectsGroup: true },
      { target: 'empty canvas', at: EMPTY, selectsGroup: false }
    ] satisfies { target: string; at: Point; selectsGroup: boolean }[])(
      'press on $target selects the group: $selectsGroup',
      ({ at, selectsGroup }) => {
        canvas.selected_group = addGroup(graph, 'Other', [1000, 1000, 50, 50])

        gesture.press(at)

        expect(canvas.selected_group).toBe(selectsGroup ? group : null)
      }
    )

    it('node click leaves selected_group untouched', () => {
      canvas.selected_group = group

      gesture.click(A_BODY)

      expect(canvas.selected_group).toBe(group)
    })

    it('title drag clears selected_group on release', () => {
      gesture.drag(G_TITLE, FAR)

      expect(canvas.selected_group).toBeNull()
    })
  })

  describe('group resize handle', () => {
    let group: LGraphGroup

    beforeEach(() => {
      group = addGroup(graph, 'G', [0, 0, 500, 300])
    })

    it('drag resizes the group without selecting or moving it', () => {
      gesture.drag(G_RESIZE, FAR)

      expect([...group.size]).toEqual([520, 330])
      expect(posOf(group)).toEqual([0, 0])
      expect(selectedTitles(canvas)).toEqual([])
      expect(canvas.resizingGroup).toBeNull()
    })

    it('movement within the drift threshold does not resize the group', () => {
      gesture.press(G_RESIZE)
      gesture.move(shifted(G_RESIZE, [4, 3]))
      expect([...group.size]).toEqual([500, 300])
      gesture.release(shifted(G_RESIZE, [4, 3]))

      expect([...group.size]).toEqual([500, 300])
    })
  })

  describe('slot click', () => {
    function connectTwoOutputLinks() {
      const c = addNode(graph, 'C', 300, 200)
      a.addOutput('out', '*')
      b.addInput('in', '*')
      c.addInput('in', '*')
      const links = [a.connect(0, b, 0), a.connect(0, c, 0)]
      for (const node of [a, b, c]) {
        node._setConcreteSlots()
        node.arrange()
        node.updateArea()
      }
      return links.map((link) => {
        assert(link)
        return link.id
      })
    }

    it.for([
      { slot: 'output', point: () => a.getOutputPos(0), expected: [0, 1] },
      { slot: 'input', point: () => b.getInputPos(0), expected: [0] }
    ])(
      'clicking an $slot selects its links and clears the canvas selection',
      ({ point, expected }) => {
        const linkIds = connectTwoOutputLinks()
        canvas.selectItems([b])

        gesture.click(point())

        expect(getSelectedLinkIds(graph)).toEqual(
          expected.map((index) => linkIds[index])
        )
        expect(selectedTitles(canvas)).toEqual([])
      }
    )

    it.for([
      {
        name: 'Shift-click on an input',
        point: () => b.getInputPos(0),
        modifiers: { shiftKey: true }
      },
      {
        name: 'Ctrl-click on an output',
        point: () => a.getOutputPos(0),
        modifiers: { ctrlKey: true }
      },
      {
        name: 'Meta-click on an output',
        point: () => a.getOutputPos(0),
        modifiers: { metaKey: true }
      }
    ])(
      'a $name keeps the canvas selection and selects no links',
      ({ point, modifiers }) => {
        LiteGraph.leftMouseClickBehavior = 'select'
        connectTwoOutputLinks()
        canvas.selectItems([b])

        gesture.click(point(), modifiers)

        expect(getSelectedLinkIds(graph)).toEqual([])
        expect(selectedTitles(canvas)).toEqual(['B'])
      }
    )

    it('dragging from an output selects no links', () => {
      connectTwoOutputLinks()

      gesture.drag(a.getOutputPos(0), FAR)

      expect(getSelectedLinkIds(graph)).toEqual([])
    })

    it('clicking a slot without links selects that slot in place of the canvas selection', () => {
      a.addOutput('out', '*')
      a.updateArea()
      canvas.selectItems([b])

      gesture.click(a.getOutputPos(0))

      expect(getSelectedSocket(graph)).toEqual({
        nodeId: a.id,
        node: a,
        slot: 0,
        direction: 'output'
      })
      expect(getSelectedLinkIds(graph)).toEqual([])
      expect(selectedTitles(canvas)).toEqual([])
    })
  })

  describe('reroute', () => {
    let reroute: Reroute

    beforeEach(() => {
      const link = connect(a, b)
      const created = graph.createReroute(REROUTE, link)
      assert(created)
      reroute = created
      canvas._visibleReroutes.add(reroute)
    })

    it('click selects the reroute', () => {
      gesture.click(REROUTE)

      expect([...canvas.selectedItems]).toEqual([reroute])
    })

    it('drag moves the reroute without a link drag', () => {
      gesture.drag(REROUTE, FAR)

      expect([...canvas.selectedItems]).toEqual([reroute])
      expect([...reroute.pos]).toEqual(shifted(REROUTE, FAR))
      expect(canvas.linkConnector.isConnecting).toBe(false)
    })

    it('shift drag starts a link drag from the reroute only once the pointer moves past the click drift', () => {
      gesture.press(REROUTE, { shiftKey: true })
      const connectingOnPress = canvas.linkConnector.isConnecting
      gesture.move([REROUTE[0] + CanvasPointer.maxClickDrift + 1, REROUTE[1]], {
        shiftKey: true
      })

      expect(connectingOnPress).toBe(false)
      expect(canvas.linkConnector.isConnecting).toBe(true)
      expect([...canvas.selectedItems]).toEqual([])
    })
  })

  describe('link centre marker', () => {
    let link: LLink

    beforeEach(() => {
      link = connect(a, b)
      link._pos = [...LINK_CENTER]
      canvas.renderedPaths.add(link)
    })

    it('click opens the link menu', () => {
      gesture.click(LINK_CENTER)

      expect(log).toEqual(['showLinkMenu'])
      expect(selectedTitles(canvas)).toEqual([])
    })

    it('drag pans the canvas instead of opening the menu', () => {
      gesture.drag(LINK_CENTER, FAR)

      expect(log).toEqual([])
      expect(canvas.ds.offset).toEqual(FAR)
      expect(canvas.dragging_canvas).toBe(false)
    })

    it('starts a modified link drag when links are hidden', () => {
      canvas.links_render_mode = LinkRenderType.HIDDEN_LINK
      vi.mocked(layoutStore.queryLinkSegmentAtPoint).mockReturnValue({
        linkId: link.id,
        rerouteId: null
      })

      gesture.press(LINK_CENTER, { shiftKey: true })

      expect(canvas.linkConnector.isConnecting).toBe(true)
    })
  })

  describe('empty canvas', () => {
    it('click clears the selection', () => {
      gesture.click(A_BODY)

      gesture.click(EMPTY)

      expect(selectedTitles(canvas)).toEqual([])
    })

    it('drag pans the canvas and keeps the selection', () => {
      gesture.click(A_BODY)

      gesture.drag(EMPTY, FAR)

      expect(canvas.ds.offset).toEqual(FAR)
      expect(selectedTitles(canvas)).toEqual(['A'])
      expect(canvas.dragging_canvas).toBe(false)
    })

    it('double click opens the search box', () => {
      gesture.click(EMPTY)
      gesture.press(EMPTY, {}, 50)
      gesture.release(EMPTY)

      expect(log).toContain('showSearchBox')
    })

    it('cancel while panning stops the pan', () => {
      gesture.press(EMPTY)
      gesture.move(shifted(EMPTY, FAR))
      gesture.cancel()

      expect(canvas.dragging_canvas).toBe(false)
      expect(canvas.ds.offset).toEqual(FAR)
    })

    describe('marquee', () => {
      beforeEach(() => {
        LiteGraph.leftMouseClickBehavior = 'select'
      })

      it('drag selects the enclosed nodes without panning', () => {
        gesture.press([5, 5])
        gesture.move([140, 110])
        expect(canvas.dragging_rectangle).not.toBeNull()

        gesture.release([140, 110])

        expect(selectedTitles(canvas)).toEqual(['A'])
        expect(canvas.dragging_rectangle).toBeNull()
        expect(canvas.ds.offset).toEqual([0, 0])
      })

      it('live selection ignores movement within the drift threshold', () => {
        canvas.liveSelection = true
        canvas.select(a)

        gesture.press([5, 5])
        gesture.move([9, 8])

        expect(selectedTitles(canvas)).toEqual(['A'])
      })

      it('cancel discards the rectangle and the selection change', () => {
        gesture.press([5, 5])
        gesture.move([140, 110])
        gesture.cancel()

        expect(canvas.dragging_rectangle).toBeNull()
        expect(selectedTitles(canvas)).toEqual([])
      })
    })
  })

  describe('ctrl selection in panning mode', () => {
    it('ctrl drag selects the enclosed nodes without panning', () => {
      gesture.drag([5, 5], [135, 105], { ctrlKey: true })

      expect(selectedTitles(canvas)).toEqual(['A'])
      expect(canvas.ds.offset).toEqual([0, 0])
    })

    it('ctrl click selects the group under the pointer', () => {
      addGroup(graph, 'G', [0, 0, 500, 300])

      gesture.click(G_TITLE, { ctrlKey: true })

      expect(selectedTitles(canvas)).toEqual(['G'])
    })

    it('ctrl click selects a group title beneath a link centre', () => {
      const group = addGroup(graph, 'G', [0, 240, 500, 300])
      const link = connect(a, b)
      link._pos = [...LINK_CENTER]
      canvas.renderedPaths.add(link)

      gesture.click(LINK_CENTER, { ctrlKey: true })

      expect([...canvas.selectedItems]).toEqual([group])
    })

    it('ctrl click selects a lower group title beneath a resize handle', () => {
      const lower = addGroup(graph, 'Lower', [450, 290, 100, 100])
      addGroup(graph, 'Upper', [0, 0, 500, 300])

      gesture.click(G_RESIZE, { ctrlKey: true })

      expect([...canvas.selectedItems]).toEqual([lower])
    })

    it('ctrl click selects a lower group title beneath an overlapping group', () => {
      const lower = addGroup(graph, 'Lower', [0, 0, 500, 300])
      addGroup(graph, 'Upper', [0, -50, 500, 100])

      gesture.click(G_TITLE, { ctrlKey: true })

      expect([...canvas.selectedItems]).toEqual([lower])
    })

    it('ctrl click selects a group title beneath a reroute slot', () => {
      const group = addGroup(graph, 'G', [0, 0, 500, 300])
      const link = connect(a, b)
      const reroute = graph.createReroute(
        [G_TITLE[0] - Reroute.slotOffset, G_TITLE[1]],
        link
      )
      assert(reroute)
      reroute.updateVisibility(G_TITLE)
      canvas._visibleReroutes.add(reroute)

      gesture.click(G_TITLE, { ctrlKey: true })

      expect([...canvas.selectedItems]).toEqual([group])
    })
  })

  describe('interrupted gestures', () => {
    it('lost pointer capture while dragging ends the drag where it was', () => {
      gesture.press(A_BODY)
      gesture.move(shifted(A_BODY, FAR))
      expect(canvas.isDragging).toBe(true)

      loseCapture(canvas.canvas)

      expect(canvas.isDragging).toBe(false)
      expect(canvas.pointer.isDown).toBe(false)
      expect(posOf(a)).toEqual([40, 70])
      expect(callbackArgs.get('canvas.onNodeMoved')).toEqual([[a]])
      gesture.move(shifted(A_BODY, [40, 60]))
      expect(posOf(a)).toEqual([40, 70])
    })

    it('lost pointer capture does not snap the interrupted drag', () => {
      LiteGraph.alwaysSnapToGrid = true
      onTestFinished(() => {
        LiteGraph.alwaysSnapToGrid = undefined
      })
      gesture.press(A_BODY)
      gesture.move(shifted(A_BODY, [23, 31]))

      loseCapture(canvas.canvas)

      expect(posOf(a)).toEqual([43, 71])
      expect(log).toContain('canvas.onNodeMoved')
    })

    it('movement within the drift threshold does not resize the node or open an undo transaction', () => {
      const beforeChange = vi.spyOn(graph, 'beforeChange')
      const size = [...a.size]
      const resizeHandle: Point = [119, 99]
      gesture.press(resizeHandle)
      gesture.move(shifted(resizeHandle, [4, 3]))
      expect([...a.size]).toEqual(size)
      gesture.release(shifted(resizeHandle, [4, 3]))

      expect([...a.size]).toEqual(size)
      expect(beforeChange).not.toHaveBeenCalled()
    })

    it('lost pointer capture finalizes an interrupted resize transaction', () => {
      const beforeChange = vi.spyOn(graph, 'beforeChange')
      const afterChange = vi.spyOn(graph, 'afterChange')
      const resizeHandle: Point = [119, 99]
      gesture.press(resizeHandle)
      gesture.move(shifted(resizeHandle, FAR))

      loseCapture(canvas.canvas)

      expect(beforeChange).toHaveBeenCalledOnce()
      expect(afterChange).toHaveBeenCalledOnce()
      expect(afterChange).toHaveBeenCalledWith(a)
      expect(canvas.resizing_node).toBeNull()
    })

    it('lost pointer capture while pressed discards the click', () => {
      gesture.press(A_BODY)
      loseCapture(canvas.canvas)
      gesture.release(A_BODY)

      expect(selectedTitles(canvas)).toEqual([])
    })

    it('finishes cleanup when interrupted drag finalization throws', () => {
      const afterChange = vi.spyOn(graph, 'afterChange')
      canvas.onNodeMoved = () => {
        throw new Error('finalization failed')
      }
      gesture.press(A_BODY)
      gesture.move(shifted(A_BODY, FAR))
      expect(canvas.canvas.hasPointerCapture(1)).toBe(true)

      expect(() => canvas.pointer.reset()).toThrow('finalization failed')

      expect(canvas.isDragging).toBe(false)
      expect(canvas.pointer.isDown).toBe(false)
      expect(afterChange).toHaveBeenCalledOnce()
      expect(canvas.canvas.hasPointerCapture(1)).toBe(false)
    })

    it('unbinding events while dragging ends the drag', () => {
      gesture.press(A_BODY)
      gesture.move(shifted(A_BODY, FAR))

      canvas.unbindEvents()

      expect(canvas.isDragging).toBe(false)
      expect(canvas.pointer.isDown).toBe(false)
    })

    it('unbinding still unbinds when drag finalization throws', () => {
      canvas.onNodeMoved = () => {
        throw new Error('finalization failed')
      }
      gesture.press(A_BODY)
      gesture.move(shifted(A_BODY, FAR))

      expect(() => canvas.unbindEvents()).toThrow('finalization failed')

      canvas.bindEvents()
      expect(console.warn).not.toHaveBeenCalled()
    })
  })

  it('unbinding removes each listener with the capture flag it was bound with', () => {
    canvas.unbindEvents()
    const targets: EventTarget[] = [canvas.canvas, document]
    const added = targets.map((target) => vi.spyOn(target, 'addEventListener'))
    const removed = targets.map((target) =>
      vi.spyOn(target, 'removeEventListener')
    )
    canvas.bindEvents()

    canvas.unbindEvents()

    expect(added.flatMap(listenerKeys)).toEqual(
      expect.arrayContaining(removed.flatMap(listenerKeys))
    )
  })

  describe('drag zoom', () => {
    beforeEach(() => {
      canvas.dragZoomEnabled = true
      gesture.press(EMPTY, { ctrlKey: true, shiftKey: true })
    })

    it('a drag-zoom press makes the canvas read-only', () => {
      expect(canvas.read_only).toBe(true)
    })

    it('unbinding events finishes an active drag zoom', () => {
      canvas.unbindEvents()

      expect(canvas.read_only).toBe(false)
    })

    it('a second drag-zoom press restores the original read-only state', () => {
      gesture.press(EMPTY, { ctrlKey: true, shiftKey: true })

      gesture.release(EMPTY)

      expect(canvas.read_only).toBe(false)
    })

    it('a plain press after an unreleased drag zoom interacts normally', () => {
      gesture.press(A_BODY)
      expect(canvas.read_only).toBe(false)

      gesture.release(A_BODY)
      expect(selectedTitles(canvas)).toEqual(['A'])
    })

    it.for([
      {
        when: 'with ctrl and shift held',
        modifiers: { ctrlKey: true, shiftKey: true }
      },
      { when: 'after releasing ctrl', modifiers: { shiftKey: true } }
    ])('a buttonless move $when ends drag zoom', ({ modifiers }) => {
      gesture.move(EMPTY, { ...modifiers, buttons: 0 })

      expect(canvas.read_only).toBe(false)
    })
  })

  describe('navigation outcomes', () => {
    beforeEach(() => {
      const previous = {
        mouseWheelScroll: LiteGraph.mouseWheelScroll,
        canvasNavigationMode: LiteGraph.canvasNavigationMode,
        leftMouseClickBehavior: LiteGraph.leftMouseClickBehavior
      }
      onTestFinished(() => {
        Object.assign(LiteGraph, previous)
      })
    })

    it.for([
      {
        route: 'middle button',
        options: { button: 1 },
        key: 'Unbound',
        left: 'select'
      },
      {
        route: 'Alt+Shift in legacy mode',
        options: { altKey: true, shiftKey: true },
        key: 'Unbound',
        left: 'panning'
      },
      {
        route: 'Space overrides selection',
        options: {},
        key: ' ',
        left: 'select'
      }
    ] as const)(
      'pans at non-unit scale using $route',
      ({ options, key, left }) => {
        LiteGraph.canvasNavigationMode = 'legacy'
        LiteGraph.leftMouseClickBehavior = left
        canvas.ds.scale = 2
        canvas.select(a)
        canvas.processKey(keyEvent('keydown', key))

        gesture.drag(EMPTY, [138, -82], options)
        canvas.processKey(keyEvent('keyup', key))

        expect(canvas.ds.offset).toEqual([69, -41])
        expect(canvas.ds.scale).toBe(2)
        expect(selectedTitles(canvas)).toEqual(['A'])
        expect(posOf(a)).toEqual([20, 40])
        expect(canvas.read_only).toBe(false)
      }
    )

    it.for([
      {
        route: 'legacy wheel in',
        wheel: 'zoom',
        event: { deltaY: -120 },
        scale: 2.5,
        offset: [-15, -27]
      },
      {
        route: 'legacy wheel out',
        wheel: 'zoom',
        event: { deltaY: 120 },
        scale: 1.6,
        offset: [57, 13.5]
      },
      {
        route: 'Ctrl overrides panning',
        wheel: 'panning',
        event: { deltaY: -120, ctrlKey: true },
        scale: 2.5,
        offset: [-15, -27]
      },
      {
        route: 'Shift maps vertical wheel to horizontal pan',
        wheel: 'panning',
        event: { deltaY: 120, shiftKey: true },
        scale: 2,
        offset: [-43.49998, -9]
      },
      {
        route: 'two-axis trackpad pan',
        wheel: 'panning',
        event: { deltaX: 40, deltaY: -80 },
        scale: 2,
        offset: [-6.6, 38.2]
      }
    ] as const)(
      'routes $route without moving graph content',
      ({ wheel, event, scale, offset }) => {
        LiteGraph.mouseWheelScroll = wheel
        canvas.ds.scale = 2
        canvas.ds.offset = [17, -9]
        canvas.zoom_speed = 1.25
        canvas.select(a)

        canvas.processMouseWheel(
          Object.assign(new WheelEvent('wheel', event), {
            clientX: 320,
            clientY: 180,
            ctrlKey: false,
            altKey: false,
            shiftKey: false,
            metaKey: false,
            ...event
          })
        )

        expect(canvas.ds.scale).toBeCloseTo(scale, 5)
        expect(canvas.ds.offset[0]).toBeCloseTo(offset[0], 5)
        expect(canvas.ds.offset[1]).toBeCloseTo(offset[1], 5)
        expect(selectedTitles(canvas)).toEqual(['A'])
        expect(posOf(a)).toEqual([20, 40])
      }
    )

    it.for([
      { deltaY: -60, scale: 2.6 },
      { deltaY: 120, scale: 0.8 }
    ])('drag zoom uses signed displacement $deltaY', ({ deltaY, scale }) => {
      canvas.ds.scale = 2
      canvas.dragZoomEnabled = true
      const modifiers = { ctrlKey: true, shiftKey: true }

      gesture.drag(EMPTY, [0, deltaY], modifiers)

      expect(canvas.ds.scale).toBeCloseTo(scale, 5)
      expect(canvas.read_only).toBe(false)
      expect(posOf(a)).toEqual([20, 40])
    })
  })

  describe('events an extension forwards from DOM', () => {
    /** Right of node A, outside its bounds. */
    const PAST_A: Point = [125, 70]

    function forwardingNodeElement() {
      const nodeElement = document.createElement('div')
      const widgetElement = document.createElement('div')
      nodeElement.append(widgetElement)
      document.body.append(nodeElement)
      onTestFinished(() => nodeElement.remove())

      const reachedNode: string[] = []
      for (const type of ['pointerdown', 'pointerup', 'contextmenu'])
        nodeElement.addEventListener(type, () => reachedNode.push(type))
      widgetElement.addEventListener('pointerdown', (e) =>
        canvas.processMouseDown(e)
      )
      widgetElement.addEventListener('contextmenu', (e) =>
        canvas.processMouseDown(e)
      )
      widgetElement.addEventListener('pointerup', (e) =>
        canvas.processMouseUp(e)
      )
      canvas.visible_nodes = [...graph.nodes]
      return { widgetElement, reachedNode }
    }

    it.for([
      {
        press: 'Vue nodes primary',
        vueNodesMode: true,
        button: 0,
        buttons: 1,
        canvasHoldsPress: false,
        reachedNode: ['pointerdown', 'pointerup'],
        selected: []
      },
      {
        press: 'Vue nodes middle',
        vueNodesMode: true,
        button: 1,
        buttons: 4,
        canvasHoldsPress: true,
        reachedNode: [],
        selected: []
      },
      {
        press: 'classic primary',
        vueNodesMode: false,
        button: 0,
        buttons: 1,
        canvasHoldsPress: true,
        reachedNode: [],
        selected: ['A']
      }
    ])(
      '$press: the canvas holds the press: $canvasHoldsPress',
      ({
        vueNodesMode,
        button,
        buttons,
        canvasHoldsPress,
        reachedNode,
        selected
      }) => {
        LiteGraph.vueNodesMode = vueNodesMode
        const onMouseDown = vi.fn()
        canvas.onMouseDown = onMouseDown
        const forwarding = forwardingNodeElement()
        const options = { bubbles: true, cancelable: true, button }
        const press = pointerEvent('pointerdown', ...A_BODY, {
          ...options,
          buttons
        })

        forwarding.widgetElement.dispatchEvent(press)
        expect(canvas.pointer.isDown).toBe(canvasHoldsPress)
        expect(canvas.canvas.hasPointerCapture(1)).toBe(canvasHoldsPress)
        expect(press.defaultPrevented).toBe(true)
        expect(onMouseDown).toHaveBeenCalledOnce()
        forwarding.widgetElement.dispatchEvent(
          pointerEvent('pointerup', ...A_BODY, options)
        )

        expect(forwarding.reachedNode).toEqual(reachedNode)
        expect(selectedTitles(canvas)).toEqual(selected)
      }
    )

    it.for([
      {
        press: 'on a read-only canvas',
        readOnly: true,
        interaction: true,
        modifiers: {}
      },
      {
        press: 'with node interaction off',
        readOnly: false,
        interaction: false,
        modifiers: {}
      },
      {
        press: 'with Ctrl held',
        readOnly: false,
        interaction: true,
        modifiers: { ctrlKey: true }
      },
      {
        press: 'with Meta held',
        readOnly: false,
        interaction: true,
        modifiers: { metaKey: true }
      }
    ])(
      'Vue nodes: the canvas still takes and stops a primary press over a node $press',
      ({ readOnly, interaction, modifiers }) => {
        LiteGraph.vueNodesMode = true
        canvas.read_only = readOnly
        canvas.allow_interaction = interaction
        const forwarding = forwardingNodeElement()

        forwarding.widgetElement.dispatchEvent(
          pointerEvent('pointerdown', ...A_BODY, {
            bubbles: true,
            buttons: 1,
            ...modifiers
          })
        )

        expect(canvas.pointer.isDown).toBe(true)
        expect(forwarding.reachedNode).toEqual([])
      }
    )

    it('Vue nodes: the release of a declined press reaches the node off its bounds', () => {
      LiteGraph.vueNodesMode = true
      const forwarding = forwardingNodeElement()

      forwarding.widgetElement.dispatchEvent(
        pointerEvent('pointerdown', ...A_BODY, { bubbles: true, buttons: 1 })
      )
      forwarding.widgetElement.dispatchEvent(
        pointerEvent('pointerup', ...PAST_A, { bubbles: true })
      )

      expect(forwarding.reachedNode).toEqual(['pointerdown', 'pointerup'])
    })

    it('Vue nodes: a declined press from a second pointer still lets the first release reach the node', () => {
      LiteGraph.vueNodesMode = true
      const forwarding = forwardingNodeElement()

      forwarding.widgetElement.dispatchEvent(
        pointerEvent('pointerdown', ...A_BODY, { bubbles: true, buttons: 1 })
      )
      forwarding.widgetElement.dispatchEvent(
        pointerEvent('pointerdown', ...A_BODY, {
          bubbles: true,
          isPrimary: false,
          pointerId: 2
        })
      )
      forwarding.widgetElement.dispatchEvent(
        pointerEvent('pointerup', ...A_BODY, { bubbles: true })
      )

      expect(forwarding.reachedNode).toEqual([
        'pointerdown',
        'pointerdown',
        'pointerup'
      ])
    })

    it.for([0, 1])(
      'Vue nodes: a stray button %i release over empty canvas is not stopped',
      (button) => {
        LiteGraph.vueNodesMode = true
        const forwarding = forwardingNodeElement()

        forwarding.widgetElement.dispatchEvent(
          pointerEvent('pointerup', ...EMPTY, { bubbles: true, button })
        )

        expect(forwarding.reachedNode).toEqual(['pointerup'])
      }
    )

    it('classic: a release the canvas holds no press for is still stopped', () => {
      const forwarding = forwardingNodeElement()

      forwarding.widgetElement.dispatchEvent(
        pointerEvent('pointerup', ...PAST_A, { bubbles: true })
      )

      expect(forwarding.reachedNode).toEqual([])
    })

    it('Vue nodes: a press the canvas takes keeps its release over a node', () => {
      LiteGraph.vueNodesMode = true
      const forwarding = forwardingNodeElement()

      forwarding.widgetElement.dispatchEvent(
        pointerEvent('pointerdown', ...EMPTY, { bubbles: true, buttons: 1 })
      )
      forwarding.widgetElement.dispatchEvent(
        pointerEvent('pointerup', ...A_BODY, { bubbles: true })
      )

      expect(forwarding.reachedNode).toEqual([])
      expect(canvas.pointer.isDown).toBe(false)
    })

    it('Vue nodes contextmenu forward still selects the node and stops there', () => {
      LiteGraph.vueNodesMode = true
      const forwarding = forwardingNodeElement()

      forwarding.widgetElement.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          button: 2,
          clientX: A_BODY[0],
          clientY: A_BODY[1]
        })
      )

      expect(forwarding.reachedNode).toEqual([])
      expect(selectedTitles(canvas)).toEqual(['A'])
    })
  })

  describe('Vue mode, driven on the canvas directly', () => {
    it('Vue nodes: a declined press from a second pointer keeps the held press', () => {
      LiteGraph.vueNodesMode = true
      gesture.press(EMPTY, { button: 1, buttons: 4 })

      canvas.processMouseDown(
        pointerEvent('pointerdown', ...A_BODY, {
          isPrimary: false,
          pointerId: 2
        })
      )

      expect(canvas.pointer.isDown).toBe(true)
      expect(canvas.canvas.hasPointerCapture(1)).toBe(true)
    })

    it.for(['panning', 'select'] as const)(
      'Vue nodes: a %s-mode drag that starts on a node leaves the view and the selection alone',
      (mode) => {
        LiteGraph.vueNodesMode = true
        LiteGraph.leftMouseClickBehavior = mode
        canvas.select(b)
        const offset = [...canvas.ds.offset]

        gesture.drag(A_BODY, FAR)

        expect([...canvas.ds.offset]).toEqual(offset)
        expect(selectedTitles(canvas)).toEqual(['B'])
      }
    )

    it('Vue nodes: a click on a node leaves the selection alone', () => {
      LiteGraph.vueNodesMode = true
      canvas.select(b)

      gesture.click(A_BODY)

      expect(selectedTitles(canvas)).toEqual(['B'])
    })

    it('Vue nodes: a hover after a declined drag is not reported as dragging', () => {
      LiteGraph.vueNodesMode = true
      gesture.drag(A_BODY, FAR)
      const hover = pointerEvent('pointermove', ...EMPTY, { buttons: 0 })

      canvas.processMouseMove(hover)

      expect(hover.dragging).toBe(false)
    })

    it('Vue nodes: a release the canvas holds no press for still reaches the node capturing input', () => {
      LiteGraph.vueNodesMode = true
      canvas.node_capturing_input = a

      gesture.release(EMPTY)

      expect(callbackArgs.get('node.onMouseUp')).toHaveLength(1)
    })

    it.for([
      { press: 'Ctrl', mode: 'select', modifiers: { ctrlKey: true } },
      { press: 'Meta', mode: 'select', modifiers: { metaKey: true } },
      {
        press: 'Ctrl+Alt',
        mode: 'panning',
        modifiers: { ctrlKey: true, altKey: true }
      },
      {
        press: 'Meta+Alt',
        mode: 'panning',
        modifiers: { metaKey: true, altKey: true }
      }
    ] as const)(
      'Vue nodes: in $mode mode the canvas declines a $press press on a node',
      ({ mode, modifiers }) => {
        LiteGraph.vueNodesMode = true
        LiteGraph.leftMouseClickBehavior = mode

        gesture.press(A_BODY, { buttons: 1, ...modifiers })

        expect(canvas.pointer.isDown).toBe(false)
      }
    )
  })
})
