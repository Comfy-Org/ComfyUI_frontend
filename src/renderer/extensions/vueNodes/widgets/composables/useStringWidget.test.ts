import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import { assert, describe, expect, it, onTestFinished, vi } from 'vitest'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useDOMWidgetTestNodes } from '@/renderer/extensions/vueNodes/widgets/composables/domWidgetTestUtils'
import { useStringWidget } from '@/renderer/extensions/vueNodes/widgets/composables/useStringWidget'
import { app } from '@/scripts/app'
import { isDOMWidget } from '@/scripts/domWidget'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

const createDOMWidgetNode = useDOMWidgetTestNodes()

vi.mock(import('@/scripts/app'))

function createStringWidget(node: LGraphNode) {
  const inputSpec: InputSpec = {
    type: 'STRING',
    name: 'prompt',
    default: '',
    multiline: true,
  }
  const widget = useStringWidget()(node, inputSpec)
  assert(isDOMWidget(widget))
  assert(widget.element instanceof HTMLTextAreaElement)
  return Object.assign(widget, { element: widget.element })
}

describe('useStringWidget (multiline)', () => {
  function setup() {
    vi.clearAllMocks()
    app.rootGraph.id = 'root'
    const node = createDOMWidgetNode()
    const widget = createStringWidget(node)
    const callback = vi.fn<NonNullable<typeof widget.callback>>()
    widget.callback = callback
    const inputEl = widget.element
    document.body.append(inputEl)
    onTestFinished(() => inputEl.remove())
    return { node, widget, inputEl, callback, canvasMock: app.canvas }
  }

  function setupInGraph() {
    const graph = new LGraph()
    const node = createDOMWidgetNode({ graph })
    return { graph, node }
  }

  it('writes the value into the store when no entry exists yet', () => {
    const { widget, callback } = setup()
    expect(useWidgetValueStore().getNodeWidgets('root', toNodeId(1))).toEqual(
      [],
    )
    widget.value = 'from-execution'

    expect(callback).toHaveBeenCalledExactlyOnceWith('from-execution')
    const entries = useWidgetValueStore().getNodeWidgets('root', toNodeId(1))
    expect(entries.some((s) => s.value === 'from-execution')).toBe(true)
    expect(entries.every((s) => s.type === 'customtext')).toBe(true)
  })

  it('accepts a value write while the widget is still being added (FRONT-5475)', () => {
    vi.clearAllMocks()
    app.rootGraph.id = 'root'
    const node = createDOMWidgetNode()
    const addDOMWidget = node.addDOMWidget.bind(node)
    // Extensions restoring a saved value write it before addDOMWidget returns,
    // i.e. before the constructor's `widget` binding is initialized.
    vi.spyOn(node, 'addDOMWidget').mockImplementation((...args) => {
      const options = args[3]
      expect(() => options?.setValue?.('restored')).not.toThrow()
      return addDOMWidget(...args)
    })

    const widget = createStringWidget(node)

    expect(widget.element.value).toBe('restored')
  })

  it('writes and reads under its new name after a rename', () => {
    const { graph, node } = setupInGraph()
    const widget = createStringWidget(node)
    widget.value = 'before'

    widget.name = 'loras.1.text'
    widget.value = 'edited'

    const store = useWidgetValueStore()
    expect(
      store.getWidget(widgetId(graph.id, node.id, 'loras.1.text'))?.value,
    ).toBe('edited')
    expect(store.getWidget(widgetId(graph.id, node.id, 'prompt'))).toBe(
      undefined,
    )
    widget.element.value = 'written to the element'
    expect(
      store.getWidget(widgetId(graph.id, node.id, 'loras.1.text'))?.value,
    ).toBe('written to the element')
    expect(store.getWidget(widgetId(graph.id, node.id, 'prompt'))).toBe(
      undefined,
    )
  })

  it('keeps a sibling widget value when its own name is made unique while it is added', () => {
    const { graph, node } = setupInGraph()
    node.addWidget('text', 'prompt', 'sibling', () => {})

    const widget = createStringWidget(node)

    expect(widget.name).toBe('prompt#1')
    widget.value = 'mine'
    expect(
      useWidgetValueStore().getWidget(widgetId(graph.id, node.id, 'prompt#1'))
        ?.value,
    ).toBe('mine')
    expect(
      useWidgetValueStore().getWidget(widgetId(graph.id, node.id, 'prompt'))
        ?.value,
    ).toBe('sibling')
  })

  it('keeps writing its own entry while an extension splices it out of the widget list', () => {
    const { graph, node } = setupInGraph()
    node.addWidget('text', 'prompt', 'sibling', () => {})
    const widget = createStringWidget(node)
    widget.value = 'mine'
    const store = useWidgetValueStore()

    node.widgets!.splice(node.widgets!.indexOf(widget), 1)
    widget.value = 'hidden edit'

    expect(
      store.getWidget(widgetId(graph.id, node.id, 'prompt#1'))?.value,
    ).toBe('hidden edit')
    expect(store.getWidget(widgetId(graph.id, node.id, 'prompt'))?.value).toBe(
      'sibling',
    )
    node.widgets!.push(widget)
    expect(widget.value).toBe('hidden edit')
  })

  it('follows a rename after its element is replaced', () => {
    const { graph, node } = setupInGraph()
    const widget = createStringWidget(node)
    widget.value = 'before'

    widget.element = document.createElement('textarea')
    widget.name = 'renamed'
    widget.value = 'after'

    const store = useWidgetValueStore()
    expect(store.getWidget(widgetId(graph.id, node.id, 'renamed'))?.value).toBe(
      'after',
    )
    expect(store.getWidget(widgetId(graph.id, node.id, 'prompt'))).toBe(
      undefined,
    )
  })

  it('leaves the store alone once it is removed and another widget takes its name', () => {
    const { graph, node } = setupInGraph()
    const widget = createStringWidget(node)
    widget.value = 'mine'

    node.removeWidget(widget)
    node.addWidget('text', 'prompt', 'other', () => {})

    expect(widget.value).toBe('mine')
    widget.value = 'late'
    expect(
      useWidgetValueStore().getWidget(widgetId(graph.id, node.id, 'prompt'))
        ?.value,
    ).toBe('other')
  })

  it('notifies once per textarea input, including repeated values', () => {
    const node = createDOMWidgetNode()
    const widget = createStringWidget(node)
    const inputEl = widget.element
    const callback = vi.fn()
    widget.callback = callback
    inputEl.value = 'hello'
    inputEl.dispatchEvent(new Event('input', { bubbles: true }))
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith('hello')
    expect(widget.value).toBe('hello')
    inputEl.dispatchEvent(new Event('input', { bubbles: true }))
    expect(callback).toHaveBeenCalledTimes(2)
  })

  it('takes an extension write to its element as the widget value without firing the callback', () => {
    const { widget, inputEl, callback } = setup()
    widget.value = 'typed'
    callback.mockClear()

    inputEl.value = 'typed <lora:B:1.0>'

    expect(widget.value).toBe('typed <lora:B:1.0>')
    expect(inputEl.value).toBe('typed <lora:B:1.0>')
    expect(callback).not.toHaveBeenCalled()
  })

  it('forwards middle-click pointer events and ctrl+wheel to the canvas while alive', () => {
    const { inputEl, canvasMock } = setup()
    inputEl.dispatchEvent(new PointerEvent('pointerdown', { button: 1 }))
    inputEl.dispatchEvent(new PointerEvent('pointermove', { buttons: 4 }))
    inputEl.dispatchEvent(new PointerEvent('pointerup', { button: 1 }))
    inputEl.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true }))

    expect(canvasMock.processMouseDown).toHaveBeenCalledTimes(1)
    expect(canvasMock.processMouseMove).toHaveBeenCalledTimes(1)
    expect(canvasMock.processMouseUp).toHaveBeenCalledTimes(1)
    expect(canvasMock.processMouseWheel).toHaveBeenCalledTimes(1)
  })

  it('detaches every listener when the widget is removed', () => {
    const { widget, inputEl, callback, canvasMock } = setup()
    widget.onRemove?.()

    inputEl.value = 'after'
    inputEl.dispatchEvent(new Event('input', { bubbles: true }))
    inputEl.dispatchEvent(new PointerEvent('pointerdown', { button: 1 }))
    inputEl.dispatchEvent(new PointerEvent('pointermove', { buttons: 4 }))
    inputEl.dispatchEvent(new PointerEvent('pointerup', { button: 1 }))
    inputEl.dispatchEvent(new WheelEvent('wheel', { ctrlKey: true }))

    expect(callback).not.toHaveBeenCalled()
    expect(canvasMock.processMouseDown).not.toHaveBeenCalled()
    expect(canvasMock.processMouseMove).not.toHaveBeenCalled()
    expect(canvasMock.processMouseUp).not.toHaveBeenCalled()
    expect(canvasMock.processMouseWheel).not.toHaveBeenCalled()
  })
})
