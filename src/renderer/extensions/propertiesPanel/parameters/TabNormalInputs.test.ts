import { toNodeId } from '@comfyorg/graph-model/nodeId'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import TabNormalInputs from './TabNormalInputs.vue'
import type { NodeWidgetsList } from './widgetSections'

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

const SectionWidgetsStub = {
  props: ['collapse', 'widgets'],
  emits: ['update:collapse'],
  setup(props: { widgets: NodeWidgetsList }) {
    return {
      names: () => props.widgets.map(({ widget }) => widget.name).join(','),
    }
  },
  template:
    '<button :aria-expanded="String(!collapse)" @click="$emit(\'update:collapse\', !collapse)">{{ names() }}</button>',
}

function createNodeWithAdvancedWidget(id: number, prefix: string) {
  const node = new LGraphNode(prefix)
  node.id = toNodeId(id)
  node.widgets = [
    { name: `${prefix}_shown`, type: 'number', options: {}, y: 0 },
    {
      name: `${prefix}_advanced`,
      type: 'number',
      options: { advanced: true },
      y: 0,
    },
  ]
  return node
}

function renderTab(
  nodes: LGraphNode[] = [],
  sectionStub: object | true = true,
) {
  return render(TabNormalInputs, {
    props: { nodes },
    global: {
      plugins: [i18n],
      stubs: {
        SectionWidgets: sectionStub,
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

  it('expands one node advanced section without expanding the others', async () => {
    const user = userEvent.setup()
    renderTab(
      [
        createNodeWithAdvancedWidget(1, 'a'),
        createNodeWithAdvancedWidget(2, 'b'),
      ],
      SectionWidgetsStub,
    )
    const advancedA = screen.getByRole('button', { name: 'a_advanced' })
    const advancedB = screen.getByRole('button', { name: 'b_advanced' })
    expect(advancedA).toHaveAttribute('aria-expanded', 'false')
    expect(advancedB).toHaveAttribute('aria-expanded', 'false')

    await user.click(advancedA)

    expect(advancedA).toHaveAttribute('aria-expanded', 'true')
    expect(advancedB).toHaveAttribute('aria-expanded', 'false')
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
