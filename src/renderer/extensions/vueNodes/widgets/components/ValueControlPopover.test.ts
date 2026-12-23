import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { CONTROL_OPTIONS } from '@/core/graph/widgets/controlWidget'
import type { ControlOptions } from '@/core/graph/widgets/controlWidget'
import { useSettingStore } from '@/platform/settings/settingStore'

import ValueControlPopover from './ValueControlPopover.vue'

const CONTROL_LABELS = {
  fixed: 'Fixed Value',
  increment: 'Increment Value',
  decrement: 'Decrement Value',
  randomize: 'Randomize Value',
} as const satisfies Record<ControlOptions, string>

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      widgets: {
        valueControl: {
          header: {
            prefix: 'Automatically update the value',
            before: 'BEFORE',
            after: 'AFTER',
            postfix: 'running the workflow:',
          },
          fixed: CONTROL_LABELS.fixed,
          fixedDesc: 'Leaves value unchanged',
          increment: CONTROL_LABELS.increment,
          incrementDesc: 'Adds 1 to value',
          decrement: CONTROL_LABELS.decrement,
          decrementDesc: 'Subtracts 1 from value',
          randomize: CONTROL_LABELS.randomize,
          randomizeDesc: 'Shuffles the value',
        },
      },
    },
  },
})

function renderPopover(modelValue: ControlOptions = 'randomize') {
  const value = ref<ControlOptions | undefined>(modelValue)
  const Harness = defineComponent({
    components: { ValueControlPopover },
    setup: () => ({ value, modes: CONTROL_OPTIONS }),
    template: '<ValueControlPopover v-model="value" :modes />',
  })
  const utils = render(Harness, {
    global: {
      plugins: [i18n],
    },
  })
  return { ...utils, value }
}

describe('ValueControlPopover', () => {
  beforeEach(() => {
    useSettingStore().settingValues['Comfy.WidgetControlMode'] = 'after'
  })

  describe('Header text from setting store', () => {
    it('shows AFTER copy when Comfy.WidgetControlMode is "after"', () => {
      renderPopover()
      expect(useSettingStore().get).toHaveBeenCalledWith(
        'Comfy.WidgetControlMode',
      )
      expect(screen.getByText('AFTER')).toBeInTheDocument()
      expect(screen.queryByText('BEFORE')).not.toBeInTheDocument()
    })

    it('shows BEFORE copy when Comfy.WidgetControlMode is "before"', () => {
      useSettingStore().settingValues['Comfy.WidgetControlMode'] = 'before'
      renderPopover()
      expect(useSettingStore().get).toHaveBeenCalledWith(
        'Comfy.WidgetControlMode',
      )
      expect(screen.getByText('BEFORE')).toBeInTheDocument()
      expect(screen.queryByText('AFTER')).not.toBeInTheDocument()
    })
  })

  describe('Option rendering', () => {
    it('renders all four control options', () => {
      renderPopover()
      for (const label of Object.values(CONTROL_LABELS)) {
        expect(screen.getByText(label)).toBeInTheDocument()
      }
    })

    it('renders a radio input for each option', () => {
      renderPopover()
      expect(screen.getAllByRole('radio')).toHaveLength(
        Object.keys(CONTROL_LABELS).length,
      )
    })

    it('associates labels with radios within each instance', async () => {
      const user = userEvent.setup()
      const Harness = defineComponent({
        components: { ValueControlPopover },
        setup: () => ({ modes: CONTROL_OPTIONS }),
        template: `
          <ValueControlPopover :modes />
          <ValueControlPopover :modes />
        `,
      })
      render(Harness, { global: { plugins: [i18n] } })

      const fixedRadios = screen
        .getAllByRole('radio')
        .filter((radio) => radio.getAttribute('value') === 'fixed')
      const fixedLabels = screen.getAllByText(CONTROL_LABELS.fixed)

      expect(fixedRadios[0].id).not.toBe(fixedRadios[1].id)
      await user.click(fixedLabels[0])
      expect(fixedRadios[0]).toHaveAttribute('aria-checked', 'true')
      expect(fixedRadios[1]).toHaveAttribute('aria-checked', 'false')
      await user.click(fixedLabels[1])
      expect(fixedRadios[1]).toHaveAttribute('aria-checked', 'true')
    })
  })

  describe('Selection', () => {
    it('marks the current modelValue as checked', () => {
      renderPopover('increment')
      const checked = screen
        .getAllByRole('radio')
        .find((radio) => radio.getAttribute('aria-checked') === 'true')
      expect(checked).toBeDefined()
      expect(checked).toHaveAttribute('value', 'increment')
    })

    it('updates v-model when a different option is selected', async () => {
      const { value } = renderPopover('randomize')
      const user = userEvent.setup()

      const fixedRadio = screen
        .getAllByRole('radio')
        .find((radio) => radio.getAttribute('value') === 'fixed')
      expect(fixedRadio).toBeDefined()

      await user.click(fixedRadio!)
      expect(value.value).toBe('fixed')
    })
  })
})
