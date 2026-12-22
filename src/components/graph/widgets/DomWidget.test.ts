import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick, reactive, ref } from 'vue'

import { i18n } from '@/i18n'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type { BaseDOMWidget } from '@/types/domWidget'
import type { DomWidgetState } from '@/stores/domWidgetStore'
import { useDomWidgetStore } from '@/stores/domWidgetStore'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { createMockLGraphNode } from '@/utils/__tests__/litegraphTestUtils'

import DomWidget from './DomWidget.vue'
import { reportDomWidgetMountFailure } from './domWidgetMountReporting'

vi.mock(import('./domWidgetMountReporting'), () => ({
  reportDomWidgetMountFailure: vi.fn(),
}))

beforeEach(() => {
  useCanvasStore().canvas = fromPartial({
    graph: { getNodeById: vi.fn(() => true) },
    ds: { offset: [0, 0], scale: 1 },
    canvas: mockCanvasElement,
    selected_nodes: {},
    selectNode: vi.fn(),
    bringToFront: vi.fn(),
    selectedItems: new Set(),
  })
  Object.assign(useCanvasStore(), { linearMode: false })
  useSettingStore().settingValues['Comfy.DOMClippingEnabled'] = false
})

const mockUpdateClipPath = vi.fn()
const mockClippingStyle = ref<Record<string, string>>({})

const mockCanvasElement = document.createElement('canvas')

vi.mock(import('@/composables/element/useDomClipping'), () => ({
  useDomClipping: () => ({
    style: mockClippingStyle,
    updateClipPath: mockUpdateClipPath,
  }),
}))

function createWidgetState(
  disabled: boolean,
  id = 'dom-widget-id',
): DomWidgetState {
  const domWidgetStore = useDomWidgetStore()
  const node = createMockLGraphNode({
    id: 1,
    constructor: {
      nodeData: {},
    },
  })

  const widget = fromPartial<BaseDOMWidget>({
    id,
    name: 'test_widget',
    type: 'custom',
    value: '',
    options: {},
    node,
    computedDisabled: disabled,
  })

  domWidgetStore.registerWidget(widget)

  const state = domWidgetStore.widgetStates.get(widget.id)
  if (!state) throw new Error('Expected registered DomWidgetState')

  state.zIndex = 2
  state.size = [100, 40]

  return reactive(state)
}

describe('DomWidget style', () => {
  afterEach(() => {
    useDomWidgetStore().clear()
    useSettingStore().settingValues['Comfy.DOMClippingEnabled'] = false
    mockClippingStyle.value = {}
    useCanvasStore().getCanvas().selected_nodes = {}
    useCanvasStore().getCanvas().selectedItems = new Set()
  })

  it('positions a newly mounted widget', () => {
    const widgetState = createWidgetState(false)
    const { container } = render(DomWidget, {
      props: {
        widgetState,
      },
    })

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const root = container.querySelector('.dom-widget') as HTMLElement
    expect(root.style.left).toBe('0px')
    expect(root.style.top).toBe('0px')
    expect(root.style.width).toBe('100px')
    expect(root.style.height).toBe('40px')
    expect(root.style.transform).toBe('scale(1)')
  })

  it('uses disabled style when widget is computedDisabled', async () => {
    const widgetState = createWidgetState(true)
    const { container } = render(DomWidget, {
      props: {
        widgetState,
      },
    })

    widgetState.zIndex = 3
    await nextTick()

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const root = container.querySelector('.dom-widget') as HTMLElement
    expect(root.style.pointerEvents).toBe('none')
    expect(root.style.opacity).toBe('0.5')
  })

  it('applies clipping style when DOM clipping is enabled', async () => {
    useSettingStore().settingValues['Comfy.DOMClippingEnabled'] = true
    const widgetState = createWidgetState(false)
    const { container } = render(DomWidget, {
      props: {
        widgetState,
      },
    })

    mockClippingStyle.value = { clipPath: 'inset(1px)' }
    await nextTick()

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const root = container.querySelector('.dom-widget') as HTMLElement
    expect(root.style.clipPath).toBe('inset(1px)')
  })

  it('updates clipping when DOM clipping is enabled', async () => {
    const widgetState = createWidgetState(false)
    render(DomWidget, {
      props: {
        widgetState,
      },
    })
    mockUpdateClipPath.mockClear()

    useSettingStore().settingValues['Comfy.DOMClippingEnabled'] = true
    await nextTick()

    expect(mockUpdateClipPath).toHaveBeenCalled()
  })

  it('clips against selectedItems order when legacy selection order differs', async () => {
    const widgetState = createWidgetState(false)
    const firstSelected = new LGraphNode('first selected')
    firstSelected.pos = [10, 20]
    firstSelected.size = [30, 40]
    firstSelected.updateArea()
    const legacyFirst = new LGraphNode('legacy first')
    legacyFirst.pos = [50, 60]
    legacyFirst.size = [70, 80]
    legacyFirst.updateArea()
    useCanvasStore().getCanvas().selectedItems = new Set([
      firstSelected,
      legacyFirst,
    ])
    useCanvasStore().getCanvas().selected_nodes = {
      1: legacyFirst,
      2: firstSelected,
    }

    render(DomWidget, {
      props: {
        widgetState,
      },
    })
    useSettingStore().settingValues['Comfy.DOMClippingEnabled'] = true
    await nextTick()

    expect(mockUpdateClipPath).toHaveBeenCalledWith(
      expect.any(HTMLElement),
      mockCanvasElement,
      false,
      {
        x: firstSelected.renderArea[0],
        y: firstSelected.renderArea[1],
        width: firstSelected.renderArea[2],
        height: firstSelected.renderArea[3],
        scale: 1,
        offset: [0, 0],
      },
    )
  })

  it('ignores clipping style when DOM clipping is disabled', async () => {
    const widgetState = createWidgetState(false)
    const { container } = render(DomWidget, {
      props: {
        widgetState,
      },
    })

    mockClippingStyle.value = { clipPath: 'inset(1px)' }
    await nextTick()

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const root = container.querySelector('.dom-widget') as HTMLElement
    expect(root.style.clipPath).toBe('')
  })

  it('disables pointer events when widget is not visible', async () => {
    const widgetState = createWidgetState(false)
    widgetState.visible = false
    const { container } = render(DomWidget, {
      props: {
        widgetState,
      },
    })

    widgetState.zIndex = 3
    await nextTick()

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const root = container.querySelector('.dom-widget') as HTMLElement
    expect(root.style.pointerEvents).toBe('none')
  })
})

describe('DomWidget component widgets', () => {
  afterEach(() => {
    useDomWidgetStore().clear()
  })

  it('passes the owning node id and the widget id to the component', () => {
    const widgetState = createWidgetState(false)
    Object.assign(widgetState.widget, {
      component: defineComponent({
        props: { nodeId: { type: [Number, String] }, widgetId: String },
        setup: (props) => () =>
          h('output', `node ${props.nodeId} widget ${props.widgetId}`),
      }),
      inputSpec: {},
      widgetId: 'graph:1:preview_text',
    })

    render(DomWidget, { props: { widgetState } })

    expect(screen.getByRole('status')).toHaveTextContent(
      'node 1 widget graph:1:preview_text',
    )
  })
})

describe('DomWidget position update matrix', () => {
  const widgetCounts = [0, 10, 100] as const

  afterEach(() => {
    useDomWidgetStore().clear()
  })

  it.for(widgetCounts)(
    'keeps stable styles and writes changed positions for %i widgets',
    async (count) => {
      const states = Array.from({ length: count }, (_, index) =>
        createWidgetState(false, `position-widget-${index}`),
      )
      const rendered = states.map((widgetState) =>
        render(DomWidget, { props: { widgetState } }),
      )
      const roots = rendered.map(({ container }) => {
        // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
        return container.querySelector('.dom-widget') as HTMLElement
      })
      const initialStyles = roots.map((root) => root.getAttribute('style'))

      await nextTick()
      expect(roots.map((root) => root.getAttribute('style'))).toEqual(
        initialStyles,
      )

      for (const state of states) {
        state.pos = [state.pos[0] + 1, state.pos[1]]
      }
      await nextTick()
      expect(roots.map((root) => root.style.left)).toEqual(
        Array.from({ length: count }, () => '1px'),
      )

      for (const result of rendered) result.unmount()
    },
  )
})

describe('native DOM widget interaction lifecycle', () => {
  afterEach(() => {
    useDomWidgetStore().clear()
  })

  it('offers targeted extension suggestions for a native multiline widget and restores its attributes on removal', async () => {
    const user = userEvent.setup()
    const widgetState = createWidgetState(false)
    widgetState.widget.node.type = 'TestNode'
    useExtensionStore().registerExtension({
      name: 'test.NativeWidgetCompletion',
      widgetAugmentations: [
        {
          id: 'tags',
          kind: 'text-completion',
          target: {
            nodeType: 'TestNode',
            widgetName: 'test_widget',
          },
          suggest: () => ['blue eyes'],
        },
      ],
    })
    const textarea = document.createElement('textarea')
    textarea.setAttribute('aria-label', 'Prompt')
    textarea.setAttribute('aria-autocomplete', 'none')
    Object.assign(widgetState.widget, { element: textarea, type: 'customtext' })
    const view = render(DomWidget, {
      props: { widgetState },
      global: { plugins: [i18n] },
    })
    await nextTick()
    const editor = await screen.findByRole('textbox', { name: 'Prompt' })

    await user.type(editor, 'blue')

    expect(
      await screen.findByRole('option', { name: 'blue eyes' }),
    ).toBeVisible()
    expect(editor).toHaveFocus()
    expect(editor).toHaveAttribute('aria-autocomplete', 'list')

    view.unmount()

    expect(screen.queryByRole('listbox')).toBeNull()
    expect(textarea).toHaveAttribute('aria-autocomplete', 'none')
  })

  it('tells a text action the locator of a node inside a subgraph', async () => {
    const user = userEvent.setup()
    const transform = vi.fn((value: string) => value)
    const subgraph = createTestSubgraph()
    const widgetState = createWidgetState(false)
    Object.assign(widgetState.widget.node, {
      type: 'TestNode',
      graph: subgraph,
    })
    useExtensionStore().registerExtension({
      name: 'test.NativeWidgetAction',
      widgetAugmentations: [
        {
          id: 'speak',
          kind: 'text-action',
          target: { nodeType: 'TestNode', widgetName: 'test_widget' },
          label: 'Speak text',
          transform,
        },
      ],
    })
    Object.assign(widgetState.widget, {
      element: document.createElement('textarea'),
      type: 'customtext',
      value: 'a fox',
    })
    render(DomWidget, { props: { widgetState }, global: { plugins: [i18n] } })

    await user.click(await screen.findByRole('button', { name: 'Speak text' }))

    expect(transform).toHaveBeenCalledExactlyOnceWith(expect.any(String), {
      widget: {
        nodeType: 'TestNode',
        widgetName: 'test_widget',
        nodeLocator: `${subgraph.id}:1`,
        rootGraphId: subgraph.rootGraph.id,
      },
    })
  })

  function renderWithUnmountableElement(widgetState: DomWidgetState) {
    const input = document.createElement('input')
    Object.assign(widgetState.widget, { element: input })
    vi.spyOn(HTMLElement.prototype, 'appendChild').mockImplementation(function (
      this: HTMLElement,
      child: Node,
    ) {
      if (child === input) throw new Error('mount failed')
      return Node.prototype.appendChild.call(this, child)
    })

    const escapedErrors: unknown[] = []
    const rendered = render(DomWidget, {
      props: { widgetState },
      global: {
        config: { errorHandler: (error) => escapedErrors.push(error) },
      },
    })

    return { rendered, escapedErrors }
  }

  it('reports a mount failure on the initial mount', async () => {
    const widgetState = createWidgetState(false)
    const { rendered, escapedErrors } =
      renderWithUnmountableElement(widgetState)
    await nextTick()
    await nextTick()

    expect(reportDomWidgetMountFailure).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ message: 'mount failed' }),
      {
        nodeId: widgetState.widget.node.id,
        nodeType: widgetState.widget.node.type,
        widgetName: 'test_widget',
      },
    )
    expect(escapedErrors).toEqual([])

    rendered.unmount()
  })

  it('reports a mount failure when the widget becomes visible', async () => {
    const widgetState = createWidgetState(false)
    widgetState.visible = false
    const { rendered, escapedErrors } =
      renderWithUnmountableElement(widgetState)
    await nextTick()
    await nextTick()
    vi.mocked(reportDomWidgetMountFailure).mockClear()

    widgetState.visible = true
    await nextTick()

    expect(reportDomWidgetMountFailure).toHaveBeenCalledOnce()
    expect(escapedErrors).toEqual([])

    rendered.unmount()
  })

  it('reports a mount failure when linear mode is left', async () => {
    Object.assign(useCanvasStore(), { linearMode: true })
    const widgetState = createWidgetState(false)
    const { rendered, escapedErrors } =
      renderWithUnmountableElement(widgetState)
    await nextTick()
    await nextTick()
    vi.mocked(reportDomWidgetMountFailure).mockClear()

    Object.assign(useCanvasStore(), { linearMode: false })
    await nextTick()

    expect(reportDomWidgetMountFailure).toHaveBeenCalledOnce()
    expect(escapedErrors).toEqual([])

    rendered.unmount()
  })

  it('preserves selection and outside-click focus behavior, then removes listeners', async () => {
    const widgetState = createWidgetState(false)
    const input = document.createElement('input')
    const blur = vi.spyOn(input, 'blur')
    Object.assign(widgetState.widget, { element: input })

    const rendered = render(DomWidget, {
      props: {
        widgetState,
      },
    })
    await nextTick()
    await nextTick()

    input.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(useCanvasStore().getCanvas().selectNode).toHaveBeenCalledWith(
      widgetState.widget.node,
    )
    expect(useCanvasStore().getCanvas().bringToFront).toHaveBeenCalledWith(
      widgetState.widget.node,
    )

    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(blur).toHaveBeenCalledOnce()

    rendered.unmount()
    vi.mocked(useCanvasStore().getCanvas().selectNode).mockClear()
    blur.mockClear()

    input.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(useCanvasStore().getCanvas().selectNode).not.toHaveBeenCalled()
    expect(blur).not.toHaveBeenCalled()
  })

  it('removes hit testing in read-only mode', async () => {
    const widgetState = createWidgetState(false)
    widgetState.readonly = true
    const { container } = render(DomWidget, {
      props: {
        widgetState,
      },
    })
    await nextTick()

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    const root = container.querySelector('.dom-widget') as HTMLElement
    expect(root.style.pointerEvents).toBe('none')
  })
})
