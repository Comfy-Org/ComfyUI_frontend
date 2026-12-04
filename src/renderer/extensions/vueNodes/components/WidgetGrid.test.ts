import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  computed,
  defineAsyncComponent,
  defineComponent,
  h,
  markRaw,
  nextTick,
  ref,
  shallowRef,
  watchEffect
} from 'vue'
import type { Component } from 'vue'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { testI18n } from '@/utils/__tests__/testI18n'
import WidgetDynamicGroupRow from '@/renderer/extensions/vueNodes/widgets/components/WidgetDynamicGroupRow.vue'
import WidgetButton from '@/renderer/extensions/vueNodes/widgets/components/WidgetButton.vue'
import WidgetInputNumberInput from '@/renderer/extensions/vueNodes/widgets/components/WidgetInputNumberInput.vue'
import WidgetSelectDefault from '@/renderer/extensions/vueNodes/widgets/components/WidgetSelectDefault.vue'
import { registerTestWidget } from '@/renderer/extensions/vueNodes/widgets/components/widgetTestUtils'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import type { BodyItem } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayout'
import type { VueNodeBodyContext } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayoutRegistry'
import { vueNodeBodyKey } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayoutRegistry'
import SharedNodeTooltip from '@/renderer/extensions/vueNodes/components/SharedNodeTooltip.vue'
import WidgetGrid from '@/renderer/extensions/vueNodes/components/WidgetGrid.vue'
import { growableRegionsKey } from '@/renderer/extensions/vueNodes/layout/useGrowableRegions'
import type { WidgetGridItem } from '@/renderer/extensions/vueNodes/types/widgetGrid'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'

const observers: TestResizeObserver[] = []
class TestResizeObserver implements ResizeObserver {
  elements = new Set<Element>()
  constructor(readonly callback: ResizeObserverCallback) {
    observers.push(this)
  }
  observe(element: Element) {
    this.elements.add(element)
  }
  unobserve(element: Element) {
    this.elements.delete(element)
  }
  disconnect() {
    this.elements.clear()
  }
  resize(element: Element, blockSize = 0) {
    if (this.elements.has(element)) {
      this.callback(
        [
          fromPartial<ResizeObserverEntry>({
            target: element,
            borderBoxSize: [{ blockSize, inlineSize: 0 }]
          })
        ],
        this
      )
    }
  }
}

vi.mock(
  import('@/renderer/extensions/vueNodes/composables/useSlotLinkInteraction'),
  () => ({
    useSlotLinkInteraction: () => ({
      onClick: vi.fn(),
      onDoubleClick: vi.fn(),
      onPointerDown: vi.fn()
    })
  })
)

const WidgetStub = markRaw(
  defineComponent({
    props: { invalid: Boolean },
    template:
      '<div data-testid="widget-wrapper"><input data-testid="widget-control" :aria-invalid="invalid || undefined" /></div>'
  })
)

it.for([false, true])(
  'updates error accessibility from a lazy getter with grouped=%s',
  async (grouped) => {
    const missing = ref(false)
    const error = computed(() => missing.value)
    const name = grouped ? 'loras.0.model' : 'file'
    const row: WidgetGridItem = {
      ...widget(name, 'string', 0),
      value: '',
      label: grouped ? 'LoRA #1 model' : 'File',
      get hasError() {
        return error.value
      }
    }
    const header = registeredRow(
      {
        name: 'loras.0',
        type: 'dynamic_group_row',
        value: undefined,
        label: 'LoRA #1'
      },
      WidgetDynamicGroupRow
    )
    const { unmount } = renderGrid(grouped ? [header, row] : [row], false)
    expect(screen.getByTestId('widget-control')).not.toHaveAttribute(
      'aria-invalid'
    )

    missing.value = true
    await nextTick()
    expect(screen.getByTestId('widget-control')).toHaveAttribute(
      'aria-invalid',
      'true'
    )

    missing.value = false
    await nextTick()
    expect(screen.getByTestId('widget-control')).not.toHaveAttribute(
      'aria-invalid'
    )
    unmount()
  }
)

const AttrsDroppingWidgetStub = defineComponent({
  inheritAttrs: false,
  template: '<div><input data-testid="widget-control" /></div>'
})

const InputSlotStub = defineComponent({
  props: {
    index: { type: Number, required: true },
    slotData: { type: Object, required: true },
    standalone: { type: Boolean, default: false }
  },
  template:
    '<div data-testid="input-slot" :data-index="index" :data-name="slotData.name" :data-standalone="standalone" />'
})

const AppInputStub = defineComponent({
  props: {
    name: { type: String, required: true }
  },
  template: `
    <div data-testid="app-input" :data-widget-name="name"><slot /></div>
    <span data-testid="app-input-sibling" />
  `
})

function registeredRow(
  init: Parameters<typeof registerTestWidget>[0] & {
    name: string
    type: string
  },
  vueComponent: Component
): WidgetGridItem {
  return {
    renderKey: init.name,
    visible: true,
    widgetId: registerTestWidget(init),
    name: init.name,
    type: init.type,
    value: init.value,
    label: init.label,
    disabled: init.disabled,
    vueComponent: markRaw(vueComponent)
  }
}

function widget(name: string, type: string, index: number): WidgetGridItem {
  return {
    renderKey: name,
    name,
    type,
    value: 0,
    slotMetadata: {
      index,
      linked: false,
      promoted: false,
      type: 'FLOAT'
    },
    visible: true,
    vueComponent: WidgetStub
  }
}

function renderGrid(processedWidgets: WidgetGridItem[], syncLayout = true) {
  return render(WidgetGrid, {
    props: {
      nodeId: toNodeId(1),
      nodeType: 'TestNode',
      syncLayout,
      processedWidgets
    },
    global: {
      plugins: [
        createI18n({
          legacy: false,
          locale: 'en',
          messages: { en: { g: { inputTooltip: 'Input: {name}' } } }
        })
      ],
      stubs: { AppInput: AppInputStub }
    }
  })
}

function renderBodyGrid(processedWidgets: WidgetGridItem[], syncLayout = true) {
  const widgetItems = shallowRef<(() => BodyItem[]) | undefined>()
  const reportContentHeight = vi.fn()
  const body: VueNodeBodyContext = {
    slotItems: shallowRef(),
    widgetItems,
    rowOf: () => ({ y: 40, height: 57 }),
    reportContentHeight
  }
  const result = render(WidgetGrid, {
    props: {
      nodeId: toNodeId(1),
      nodeType: 'TestNode',
      syncLayout,
      processedWidgets
    },
    global: {
      plugins: [testI18n],
      provide: { [vueNodeBodyKey]: body },
      stubs: { AppInput: AppInputStub }
    }
  })
  return {
    ...result,
    bodyItems: () => widgetItems.value?.(),
    reportContentHeight
  }
}

describe('WidgetGrid', () => {
  beforeEach(() => {
    observers.length = 0
    vi.stubGlobal('ResizeObserver', TestResizeObserver)
    useCanvasStore().canvas = fromPartial({
      canvas: document.createElement('canvas'),
      graph: fromPartial({ rootGraph: { id: 'widget-grid-graph' } }),
      setDirty: vi.fn()
    })
    useCanvasStore().linearMode = false
    layoutStore.resetForTests()
  })

  it('names the resize handle of a growable row after its label without escaping it', () => {
    render(WidgetGrid, {
      props: {
        nodeId: toNodeId(1),
        nodeType: 'TestNode',
        syncLayout: false,
        processedWidgets: [
          {
            ...widget('size', 'unknown', 0),
            label: 'Width & "Height"',
            sizing: { kind: 'growable', minHeight: 60, minWidth: 0 }
          }
        ]
      },
      global: {
        plugins: [testI18n],
        provide: {
          [growableRegionsKey]: {
            heightOf: () => undefined,
            handle: computed(() => ({ start: vi.fn(), reset: vi.fn() }))
          }
        },
        stubs: { AppInput: AppInputStub }
      }
    })

    expect(
      screen.getByRole('separator', { name: 'Resize Width & "Height" height' })
    ).toBeInTheDocument()
  })

  it('derives row sizing from live requirements without rebuilding the widget list', async () => {
    const minHeight = ref(60)
    renderGrid([
      {
        ...widget('seed', 'textarea', 0),
        sizing: { kind: 'fixed', height: 23 }
      },
      {
        ...widget('text', 'unknown', 1),
        get sizing() {
          return {
            kind: 'growable' as const,
            minHeight: minHeight.value,
            minWidth: 0
          }
        }
      }
    ])

    const [fixedRow, declaredRow] = screen.getAllByTestId('node-widget')
    expect(fixedRow).toHaveAttribute('data-widget-type', 'textarea')
    expect(fixedRow.style.minHeight).toBe('23px')
    expect(declaredRow.style.minHeight).toBe('60px')

    minHeight.value = 87
    await nextTick()

    expect(declaredRow.style.minHeight).toBe('87px')
  })

  it('hands its rows to the node body, as a socket once a connection hides the control', async () => {
    const sizing = { kind: 'fixed' as const, height: 24 }
    const { bodyItems, rerender } = renderBodyGrid([
      { ...widget('width', 'number', 0), sizing }
    ])

    expect(bodyItems()).toEqual([
      {
        kind: 'control',
        key: 'width',
        input: 0,
        growable: false,
        sizing,
        userHeight: undefined
      }
    ])

    await rerender({
      processedWidgets: [
        {
          ...widget('width', 'number', 0),
          visible: false,
          suppressedByConnection: true
        }
      ]
    })

    expect(bodyItems()).toEqual([{ kind: 'socket', key: 'width', input: 0 }])
  })

  it('renders a declared row at the height the node body allocates', () => {
    renderBodyGrid([
      {
        ...widget('text', 'unknown', 0),
        sizing: { kind: 'growable', minHeight: 30, minWidth: 0 }
      }
    ])

    expect(screen.getByTestId('node-widget').style.height).toBe('57px')
  })

  it('reports the content height of a control that declares no sizing, until it detaches', async () => {
    const { reportContentHeight } = renderBodyGrid([
      widget('width', 'number', 0)
    ])
    await nextTick()
    const observer = observers.find(({ elements }) => elements.size > 0)
    assert.isDefined(observer)
    const [control] = observer.elements
    assert.instanceOf(control, HTMLElement)
    expect(control.dataset.contentKey).toBe('width')

    observer.resize(control, 31)
    expect(reportContentHeight).toHaveBeenCalledExactlyOnceWith('width', 31)

    control.remove()
    observer.resize(control, 12)
    expect(reportContentHeight).toHaveBeenCalledOnce()
  })

  it('hands no rows to the node body when syncLayout is disabled', () => {
    const { bodyItems } = renderBodyGrid([widget('width', 'number', 0)], false)
    expect(bodyItems()).toBeUndefined()
  })

  it('restores controls when disconnected', async () => {
    const item = widget('prompt', 'text', 0)
    const { rerender } = renderGrid([
      { ...item, visible: false, suppressedByConnection: true }
    ])
    expect(screen.queryByTestId('widget-control')).not.toBeInTheDocument()

    await rerender({ processedWidgets: [item] })

    expect(screen.getByTestId('widget-control')).toBeVisible()
    expect(screen.queryByText('prompt')).not.toBeInTheDocument()
  })

  it.for([
    { label: 'LoRA #1 model', displayed: 'model', first: 0 },
    { label: 'My model', displayed: 'My model', first: 0 },
    { label: 'LoRA #1 model', displayed: 'LoRA #1 model', first: 1 }
  ])(
    'displays $displayed while keeping the accessible name $label',
    ({ label, displayed, first }) => {
      const items: WidgetGridItem[] = [
        registeredRow(
          {
            name: 'loras.0',
            type: 'dynamic_group_row',
            value: undefined,
            label: 'LoRA #1'
          },
          WidgetDynamicGroupRow
        ),
        registeredRow(
          {
            name: 'loras.0.model',
            type: 'combo',
            value: 'A',
            label,
            options: { values: ['A', 'B'] }
          },
          WidgetSelectDefault
        )
      ]
      renderGrid(items.slice(first), false)

      expect(
        screen.getByTestId('widget-layout-field-label').textContent.trim()
      ).toBe(displayed)
      expect(screen.getByRole('combobox', { name: label })).toBeVisible()
    }
  )

  it.for([0, 1])(
    'identifies repeated fields and restores keyboard focus after deletion with min = %s',
    async (min) => {
      const user = userEvent.setup()
      const rows = ref(['A', 'B', 'C'])
      const items = shallowRef<WidgetGridItem[]>([])
      watchEffect(() => {
        items.value = [
          ...rows.value.flatMap((id, index) => [
            {
              ...registeredRow(
                {
                  name: `loras.${index}`,
                  type: 'dynamic_group_row',
                  value: undefined,
                  label: `LoRA #${index + 1}`,
                  disabled: rows.value.length <= min
                },
                WidgetDynamicGroupRow
              ),
              renderKey: `${id}-header`,
              updateHandler: () => {
                rows.value = rows.value.filter((row) => row !== id)
              }
            },
            {
              ...registeredRow(
                {
                  name: `loras.${index}.model`,
                  type: 'combo',
                  value: id,
                  label: 'Model',
                  options: { values: ['A', 'B', 'C'] }
                },
                WidgetSelectDefault
              ),
              renderKey: `${id}-model`
            }
          ]),
          registeredRow(
            {
              name: 'loras.$add',
              type: 'button',
              value: undefined,
              label: 'Add LoRA'
            },
            WidgetButton
          )
        ]
      })
      const Host = defineComponent({
        setup: () => () =>
          h(WidgetGrid, {
            processedWidgets: items.value,
            nodeType: 'TestNode',
            syncLayout: false
          })
      })
      render(Host, {
        global: {
          plugins: [testI18n],
          stubs: { AppInput: AppInputStub, InputSlot: InputSlotStub }
        }
      })

      for (const index of [1, 2, 3]) {
        const group = screen.getByRole('group', { name: `LoRA #${index}` })
        expect(
          within(group).getByRole('combobox', { name: 'Model' })
        ).toBeInTheDocument()
      }
      screen.getByRole('button', { name: 'Remove LoRA #2' }).focus()
      await user.keyboard('{Enter}')
      expect(
        screen.getByRole('button', { name: 'Remove LoRA #2' })
      ).toHaveFocus()
      expect(
        screen.queryByRole('group', { name: 'LoRA #3' })
      ).not.toBeInTheDocument()
      await user.keyboard('{Enter}')
      if (min === 0) {
        expect(
          screen.getByRole('button', { name: 'Remove LoRA #1' })
        ).toHaveFocus()
        await user.keyboard('{Enter}')
      }
      expect(screen.getByRole('button', { name: 'Add LoRA' })).toHaveFocus()
      expect(screen.queryAllByRole('group')).toHaveLength(min)
    }
  )

  it('rings advanced widgets on the node but not where the same widget renders alone', () => {
    const row = registeredRow(
      {
        name: 'cfg',
        type: 'number',
        value: 7,
        options: { advanced: true }
      },
      WidgetInputNumberInput
    )
    assert.exists(row.widgetId)
    const { unmount } = renderGrid([row], false)
    expect(screen.getByTestId('widget-number-row')).toHaveClass('ring-primary')
    unmount()

    render(WidgetInputNumberInput, {
      props: { widgetId: row.widgetId, modelValue: 7 },
      global: { plugins: [testI18n] }
    })

    expect(screen.getByTestId('widget-number-row')).not.toHaveClass(
      'ring-primary'
    )
  })

  it('renders hidden converted widgets as input sockets without controls', () => {
    render(WidgetGrid, {
      props: {
        nodeId: toNodeId(1),
        nodeType: 'TestNode',
        processedWidgets: [
          { ...widget('seed', 'converted-widget', 0), visible: false },
          {
            ...widget('control_after_generate', 'converted-widget:seed', 1),
            slotMetadata: undefined
          },
          widget('replacement', 'number', 2),
          widget('converted-widget-picker', 'converted-widget-picker', 3),
          { ...widget('hidden', 'number', 4), visible: false }
        ]
      },
      global: {
        stubs: {
          AppInput: AppInputStub,
          InputSlot: InputSlotStub
        }
      }
    })

    expect(
      screen.getAllByTestId('input-slot').map((element) => element.dataset.name)
    ).toEqual(['seed', 'replacement', 'converted-widget-picker'])
    expect(
      screen
        .getAllByTestId('input-slot')
        .map((element) => element.dataset.standalone)
    ).toEqual(['false', 'false', 'false'])
    expect(screen.getAllByTestId('node-widget')).toHaveLength(2)
    expect(
      screen
        .getAllByTestId('app-input')
        .map((element) => element.dataset.widgetName)
    ).toEqual(['replacement', 'converted-widget-picker'])
    expect(screen.getAllByTestId('widget-control')).toHaveLength(2)
  })

  it('anchors widget tooltips to async widgets that drop attrs inside fragment-root AppInputs', async () => {
    const user = userEvent.setup()
    const processedWidgets = [
      {
        ...widget('seed', 'number', 0),
        tooltipText: 'Widget value',
        vueComponent: markRaw(
          defineAsyncComponent(async () => AttrsDroppingWidgetStub)
        )
      }
    ]
    render(
      () =>
        h(TooltipProvider, { delayDuration: 0 }, () => [
          h(WidgetGrid, {
            nodeId: toNodeId(1),
            nodeType: 'TestNode',
            processedWidgets
          }),
          h(SharedNodeTooltip)
        ]),
      {
        global: {
          stubs: {
            AppInput: AppInputStub,
            InputSlot: InputSlotStub
          }
        }
      }
    )

    await user.hover(await screen.findByTestId('widget-control'))

    expect(await screen.findByRole('tooltip')).toHaveTextContent('Widget value')
    expect(screen.getByTestId('tooltip-content')).toHaveAttribute(
      'data-side',
      'top'
    )
    await waitFor(() =>
      expect(screen.getByTestId('tooltip-content').style.animation).toBe('')
    )
  })

  const widgetParts = {
    label: () => screen.getByText('Checkpoint'),
    value: () => screen.getByRole('combobox', { name: 'Checkpoint' }),
    previous: () => screen.getByRole('button', { name: /Previous/ }),
    number: () => screen.getByRole('spinbutton')
  }

  it.for<{
    part: keyof typeof widgetParts
    scrollWidth: number
    clientWidth: number
    topmost?: keyof typeof widgetParts
    expected: RegExp
  }>([
    {
      part: 'label',
      scrollWidth: 200,
      clientWidth: 100,
      expected: /^Checkpoint Row tip$/
    },
    {
      part: 'value',
      scrollWidth: 200,
      clientWidth: 100,
      expected: /^Checkpoint Row tip$/
    },
    {
      part: 'previous',
      scrollWidth: 200,
      clientWidth: 100,
      expected: /^Checkpoint Row tip$/
    },
    {
      part: 'number',
      scrollWidth: 200,
      clientWidth: 100,
      expected: /^Steps Row tip$/
    },
    {
      part: 'value',
      scrollWidth: 60,
      clientWidth: 0,
      expected: /^Checkpoint Row tip$/
    },
    {
      part: 'value',
      scrollWidth: 100,
      clientWidth: 100,
      expected: /^Row tip$/
    },
    {
      part: 'value',
      scrollWidth: 100,
      clientWidth: 100,
      topmost: 'label',
      expected: /^Row tip$/
    },
    {
      part: 'value',
      scrollWidth: 100,
      clientWidth: 100,
      topmost: 'previous',
      expected: /^Checkpoint Row tip$/
    }
  ])(
    'shows $expected over the $part when the label scrolls $scrollWidth in $clientWidth under the $topmost',
    async ({ part, scrollWidth, clientWidth, topmost, expected }) => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      vi.spyOn(Element.prototype, 'scrollWidth', 'get').mockReturnValue(
        scrollWidth
      )
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(
        clientWidth
      )
      vi.spyOn(document, 'elementFromPoint').mockImplementation(() =>
        topmost ? widgetParts[topmost]() : null
      )
      const processedWidgets = [
        {
          ...registeredRow(
            {
              name: 'ckpt_name',
              type: 'combo',
              value: 'B',
              label: 'Checkpoint',
              options: { values: ['A', 'B', 'C'] }
            },
            WidgetSelectDefault
          ),
          tooltipText: 'Row tip'
        },
        {
          ...registeredRow(
            { name: 'steps', type: 'number', value: 20, label: 'Steps' },
            WidgetInputNumberInput
          ),
          tooltipText: 'Row tip'
        }
      ]
      render(
        () =>
          h(TooltipProvider, { delayDuration: 100 }, () => [
            h(WidgetGrid, {
              nodeId: toNodeId(1),
              nodeType: 'TestNode',
              processedWidgets
            }),
            h(SharedNodeTooltip)
          ]),
        {
          global: {
            plugins: [testI18n],
            stubs: { AppInput: AppInputStub, InputSlot: InputSlotStub }
          }
        }
      )
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      await user.hover(widgetParts[part]())
      await vi.advanceTimersByTimeAsync(100)

      expect(screen.getByRole('tooltip')).toHaveTextContent(expected)
      expect(screen.queryByTitle('Checkpoint')).toBeNull()
    }
  )

  it('passes execution errors to the widget control API', () => {
    render(WidgetGrid, {
      props: {
        nodeId: toNodeId(1),
        nodeType: 'TestNode',
        processedWidgets: [{ ...widget('seed', 'string', 0), hasError: true }]
      },
      global: {
        stubs: { AppInput: AppInputStub, InputSlot: InputSlotStub }
      }
    })

    expect(screen.getByTestId('widget-control')).toHaveAttribute(
      'aria-invalid',
      'true'
    )
    expect(screen.getByTestId('widget-wrapper')).toHaveAttribute(
      'aria-invalid',
      'true'
    )
    expect(screen.getByTestId('app-input')).not.toHaveAttribute('aria-invalid')
  })

  it('renders connection-suppressed widgets as input sockets without controls', () => {
    renderGrid([
      {
        ...widget('value_1', 'text', 0),
        label: 'duration',
        visible: false,
        suppressedByConnection: true
      },
      {
        ...widget('hidden_no_slot', 'text', 1),
        visible: false,
        suppressedByConnection: true,
        slotMetadata: undefined
      },
      {
        ...widget('hidden_by_extension', 'text', 2),
        visible: false
      },
      widget('steps', 'number', 3)
    ])

    expect(screen.getByText('duration')).toBeVisible()
    expect(screen.getByLabelText('duration')).toBeVisible()
    expect(screen.queryByText('value_1')).not.toBeInTheDocument()
    expect(screen.queryByText('hidden_no_slot')).not.toBeInTheDocument()
    expect(screen.queryByText('hidden_by_extension')).not.toBeInTheDocument()
    expect(screen.getAllByTestId('slot-connection-dot')).toHaveLength(2)
    expect(screen.getAllByTestId('widget-control')).toHaveLength(1)
    expect(screen.getAllByTestId('node-widget')).toHaveLength(1)
    expect(
      screen
        .getAllByTestId('app-input')
        .map((element) => element.dataset.widgetName)
    ).toEqual(['steps'])
  })
})
