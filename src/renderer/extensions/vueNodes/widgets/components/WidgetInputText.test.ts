import Input from '@comfyorg/design-system/input/Input'
import Textarea from '@comfyorg/design-system/textarea/Textarea'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IWidgetOptions } from '@comfyorg/graph-model/widgets'
import { fireEvent, render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import { setWidgetValue } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { app } from '@/scripts/app'

import WidgetInputText from './WidgetInputText.vue'
import { registerLiveWidget, registerTestWidget } from './widgetTestUtils'

vi.mock(import('@/scripts/app'))

function pressEnter(input: HTMLElement, init: KeyboardEventInit = {}) {
  input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ...init }))
}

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

  async function typeIntoLiveInput() {
    const live = registerLiveWidget(app)
    const { unmount } = renderComponent(live.id, 'a', {
      'onUpdate:modelValue': (value: string) => setWidgetValue(live.id, value),
    })
    const input = screen.getByRole('textbox')
    await fireEvent.focus(input)
    await fireEvent.update(input, 'ab')
    await fireEvent.update(input, 'abc')
    return { ...live, input, unmount }
  }

  type TypedInput = Awaited<ReturnType<typeof typeIntoLiveInput>>

  it.for([
    {
      when: 'the input loses focus',
      commit: ({ input }: TypedInput) => fireEvent.blur(input),
      reports: 1,
    },
    {
      when: 'the input is removed',
      commit: ({ unmount }: TypedInput) => unmount(),
      reports: 1,
    },
    {
      when: 'Enter is pressed',
      commit: ({ input }: TypedInput) => pressEnter(input),
      reports: 1,
    },
    {
      when: 'Enter confirms an IME composition',
      commit: ({ input }: TypedInput) =>
        pressEnter(input, { isComposing: true }),
      reports: 0,
    },
    {
      when: 'Enter confirms a Safari IME conversion',
      commit: ({ input }: TypedInput) => pressEnter(input, { keyCode: 229 }),
      reports: 0,
    },
  ])(
    'reports typing to the node $reports time(s) when $when',
    async ({ commit, reports }) => {
      const typed = await typeIntoLiveInput()

      await commit(typed)

      expect(typed.reported()).toEqual(
        Array(reports).fill(['prompt', 'abc', 'a']),
      )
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
