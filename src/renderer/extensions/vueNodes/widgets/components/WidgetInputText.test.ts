import Input from '@comfyorg/design-system/input/Input'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IWidgetOptions } from '@comfyorg/graph-model/widgets'
import { fireEvent, render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { setWidgetValue } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { app } from '@/scripts/app'

import WidgetInputText from './WidgetInputText.vue'
import { registerTestWidget } from './widgetTestUtils'

vi.mock(import('@/scripts/app'))

describe('WidgetInputText Value Binding', () => {
  const createInputTextWidget = (
    value: string = 'default',
    options: IWidgetOptions = {},
  ) => registerTestWidget({ value, name: 'test_input', options })

  const renderComponent = (
    widgetId: WidgetId,
    modelValue: string,
    extraProps: Record<string, unknown> = {},
  ) => {
    return render(WidgetInputText, {
      global: {
        components: { Input, Textarea },
      },
      props: {
        widgetId,
        modelValue,
        ...extraProps,
      },
    })
  }

  const setInputValueAndTrigger = async (
    input: HTMLElement,
    value: string,
    trigger: 'blur' | 'enter' = 'blur',
  ) => {
    await fireEvent.update(input, value)
    if (trigger === 'blur') {
      await fireEvent.blur(input)
    } else {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    }
    return input
  }

  describe('Vue Event Emission', () => {
    it('emits Vue event when input value changes on blur', async () => {
      const widget = createInputTextWidget('hello')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'hello', {
        'onUpdate:modelValue': onUpdateModelValue,
      })

      const input = screen.getByRole('textbox')
      await setInputValueAndTrigger(input, 'world', 'blur')

      expect(onUpdateModelValue).toHaveBeenCalledWith('world')
    })

    it('emits Vue event when enter key is pressed', async () => {
      const widget = createInputTextWidget('initial')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'initial', {
        'onUpdate:modelValue': onUpdateModelValue,
      })

      const input = screen.getByRole('textbox')
      await setInputValueAndTrigger(input, 'new value', 'enter')

      expect(onUpdateModelValue).toHaveBeenCalledWith('new value')
    })

    it('handles empty string values', async () => {
      const widget = createInputTextWidget('something')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'something', {
        'onUpdate:modelValue': onUpdateModelValue,
      })

      const input = screen.getByRole('textbox')
      await setInputValueAndTrigger(input, '')

      expect(onUpdateModelValue).toHaveBeenCalledWith('')
    })

    it('handles special characters correctly', async () => {
      const widget = createInputTextWidget('normal')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'normal', {
        'onUpdate:modelValue': onUpdateModelValue,
      })

      const specialText = 'special @#$%^&*()[]{}|\\:";\'<>?,./'
      const input = screen.getByRole('textbox')
      await setInputValueAndTrigger(input, specialText)

      expect(onUpdateModelValue).toHaveBeenCalledWith(specialText)
    })
  })

  describe('User Interactions', () => {
    it('emits update:modelValue on blur', async () => {
      const widget = createInputTextWidget('original')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'original', {
        'onUpdate:modelValue': onUpdateModelValue,
      })

      const input = screen.getByRole('textbox')
      await setInputValueAndTrigger(input, 'updated')

      expect(onUpdateModelValue).toHaveBeenCalledWith('updated')
    })

    it('emits update:modelValue on enter key', async () => {
      const widget = createInputTextWidget('start')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'start', {
        'onUpdate:modelValue': onUpdateModelValue,
      })

      const input = screen.getByRole('textbox')
      await setInputValueAndTrigger(input, 'finish', 'enter')

      expect(onUpdateModelValue).toHaveBeenCalledWith('finish')
    })
  })

  it('reports typing to the node once, when the input loses focus', async () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const node = new LGraphNode('Prompt')
    node.addWidget('text', 'prompt', 'a', () => {})
    const onWidgetChanged = vi.fn()
    node.onWidgetChanged = onWidgetChanged
    graph.add(node)
    const id = widgetId(graph.id, node.id, 'prompt')
    renderComponent(id, 'a', {
      'onUpdate:modelValue': (value: string) => setWidgetValue(id, value),
    })

    const input = screen.getByRole('textbox')
    await fireEvent.focus(input)
    await fireEvent.update(input, 'ab')
    await fireEvent.update(input, 'abc')
    expect(onWidgetChanged).not.toHaveBeenCalled()
    await fireEvent.blur(input)

    expect(onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'prompt',
      'abc',
      'a',
      expect.anything(),
    )
  })

  it('reports an edit still in progress when the input is removed', async () => {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const node = new LGraphNode('Prompt')
    node.addWidget('text', 'prompt', 'a', () => {})
    const onWidgetChanged = vi.fn()
    node.onWidgetChanged = onWidgetChanged
    graph.add(node)
    const id = widgetId(graph.id, node.id, 'prompt')
    const { unmount } = renderComponent(id, 'a', {
      'onUpdate:modelValue': (value: string) => setWidgetValue(id, value),
    })

    const input = screen.getByRole('textbox')
    await fireEvent.focus(input)
    await fireEvent.update(input, 'ab')
    unmount()
    setWidgetValue(id, 'abc')

    expect(onWidgetChanged.mock.calls.map((call) => call.slice(0, 3))).toEqual([
      ['prompt', 'ab', 'a'],
      ['prompt', 'abc', 'ab'],
    ])
  })

  it.for([
    ['an IME composition', { isComposing: true }],
    ['a Safari IME conversion', { keyCode: 229 }],
  ] as const)(
    'does not commit on an Enter that confirms %s',
    async ([, imeEnter]) => {
      const graph = new LGraph()
      vi.mocked(app).rootGraph = graph
      const node = new LGraphNode('Prompt')
      node.addWidget('text', 'prompt', 'a', () => {})
      const onWidgetChanged = vi.fn()
      node.onWidgetChanged = onWidgetChanged
      graph.add(node)
      const id = widgetId(graph.id, node.id, 'prompt')
      renderComponent(id, 'a', {
        'onUpdate:modelValue': (value: string) => setWidgetValue(id, value),
      })

      const input = screen.getByRole('textbox')
      await fireEvent.focus(input)
      await fireEvent.update(input, 'ab')
      input.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', ...imeEnter }),
      )
      expect(onWidgetChanged).not.toHaveBeenCalled()
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))

      expect(onWidgetChanged).toHaveBeenCalledOnce()
    },
  )

  describe('Component Rendering', () => {
    it('renders a single-line text input', () => {
      const widget = createInputTextWidget('test value')
      renderComponent(widget, 'test value')

      const input = screen.getByRole('textbox')
      expect(input).toBeInTheDocument()
      expect(input.tagName).toBe('INPUT')
    })

    it('marks the text input as invalid', () => {
      const widget = createInputTextWidget('invalid value')
      renderComponent(widget, 'invalid value', { invalid: true })

      expect(screen.getByRole('textbox')).toHaveAttribute(
        'aria-invalid',
        'true',
      )
    })

    it('does not mark a valid text input as invalid', () => {
      const widget = createInputTextWidget('valid value')
      renderComponent(widget, 'valid value', { invalid: false })

      expect(screen.getByRole('textbox')).not.toHaveAttribute('aria-invalid')
    })
  })

  describe('Locked Field Hover Styling', () => {
    const HOVER_CLASS = 'hover:bg-muted'

    it('omits the generic hover background class when the field is locked (read-only)', () => {
      const widget = createInputTextWidget('locked value', {
        read_only: true,
      })
      renderComponent(widget, 'locked value')

      expect(screen.getByTestId('widget-text-row').className).not.toContain(
        HOVER_CLASS,
      )
    })

    it('omits the generic hover background class when the field is disabled by a link', () => {
      const widget = createInputTextWidget('linked value', {
        disabled: true,
      })
      renderComponent(widget, 'linked value')

      expect(screen.getByTestId('widget-text-row').className).not.toContain(
        HOVER_CLASS,
      )
    })

    it('applies the generic hover background class when the field is editable', () => {
      const widget = createInputTextWidget('editable value')
      renderComponent(widget, 'editable value')

      expect(screen.getByTestId('widget-text-row').className).toContain(
        HOVER_CLASS,
      )
    })
  })

  describe('Edge Cases', () => {
    it('handles very long strings', async () => {
      const widget = createInputTextWidget('short')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'short', {
        'onUpdate:modelValue': onUpdateModelValue,
      })

      const longString = 'a'.repeat(10000)
      const input = screen.getByRole('textbox')
      await setInputValueAndTrigger(input, longString)

      expect(onUpdateModelValue).toHaveBeenCalledWith(longString)
    })

    it('handles unicode characters', async () => {
      const widget = createInputTextWidget('ascii')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'ascii', {
        'onUpdate:modelValue': onUpdateModelValue,
      })

      const unicodeText = '🎨 Unicode: αβγ 中文 العربية 🚀'
      const input = screen.getByRole('textbox')
      await setInputValueAndTrigger(input, unicodeText)

      expect(onUpdateModelValue).toHaveBeenCalledWith(unicodeText)
    })
  })
})
