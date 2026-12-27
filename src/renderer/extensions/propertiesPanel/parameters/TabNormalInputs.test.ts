import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import TabNormalInputs from './TabNormalInputs.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { searchPlaceholder: 'Search', clear: 'Clear' },
      rightSidePanel: { advanced: 'Advanced', inputsNone: 'None' },
    },
  },
})

const CollapseToggleButtonStub = {
  props: ['modelValue', 'show'],
  template: '<button data-testid="collapse-toggle" />',
}

function renderTab() {
  return render(TabNormalInputs, {
    props: { nodes: [] },
    global: {
      plugins: [i18n],
      stubs: {
        SectionWidgets: true,
        CollapseToggleButton: CollapseToggleButtonStub,
      },
    },
  })
}

describe('TabNormalInputs', () => {
  it('composes the shared search header with the collapse toggle in its slot', () => {
    renderTab()

    expect(screen.getByRole('textbox')).toBeInTheDocument()
    expect(screen.getByTestId('collapse-toggle')).toBeInTheDocument()
  })

  it('keeps a user-hidden advanced input out of the multi-select advanced section', () => {
    const SectionWidgetsStub = {
      props: ['widgets'],
      template:
        '<ul><li v-for="{ widget } in widgets" :key="widget.name">{{ widget.name }}</li></ul>',
    }
    const nodes = ['First', 'Second'].map((title) => {
      const node = new LGraphNode(title)
      node.addWidget('number', `${title} seed`, 1, () => {}, {
        advanced: true,
      })
      return node
    })
    nodes[0].widgets![0].visibility!.suppression.byUser = true

    render(TabNormalInputs, {
      props: { nodes },
      global: {
        plugins: [i18n],
        stubs: {
          SectionWidgets: SectionWidgetsStub,
          CollapseToggleButton: CollapseToggleButtonStub,
        },
      },
    })

    expect(screen.getByText('Second seed')).toBeInTheDocument()
    expect(screen.queryByText('First seed')).not.toBeInTheDocument()
  })
})
