import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'
import { createI18n } from 'vue-i18n'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import TabNormalInputs from './TabNormalInputs.vue'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { searchPlaceholder: 'Search', clear: 'Clear' },
      rightSidePanel: {
        advanced: 'Advanced',
        inputsNone: 'None',
        hiddenOnThisNode: 'Hidden on this node'
      }
    }
  }
})

const CollapseToggleButtonStub = {
  props: ['modelValue', 'show'],
  template: '<button data-testid="collapse-toggle" />'
}

function renderTab() {
  return render(TabNormalInputs, {
    props: { nodes: [] },
    global: {
      plugins: [i18n],
      stubs: {
        SectionWidgets: true,
        CollapseToggleButton: CollapseToggleButtonStub
      }
    }
  })
}

describe('TabNormalInputs', () => {
  it('composes the shared search header with the collapse toggle in its slot', () => {
    renderTab()

    expect(screen.getByRole('textbox')).toBeInTheDocument()
    expect(screen.getByTestId('collapse-toggle')).toBeInTheDocument()
  })

  it('lists a hidden subgraph input under Hidden on this node with Show, not under Advanced', () => {
    const subgraph = createTestSubgraph()
    const host: SubgraphNode = createTestSubgraphNode(subgraph)
    subgraph.rootGraph.add(host)
    const source = new LGraphNode('Source')
    subgraph.add(source)
    for (const name of ['seed', 'steps']) {
      const input = source.addInput(name, 'INT')
      const widget = source.addWidget('number', name, 1, () => {})
      widget.options.advanced = true
      input.widget = { name: widget.name }
      promoteValueWidgetViaSubgraphInput(host, source, widget)
    }
    host.hideInput('seed')
    const other = new LGraphNode('Other')

    render(TabNormalInputs, {
      props: { nodes: [host, other] },
      global: {
        plugins: [i18n],
        stubs: {
          CollapseToggleButton: CollapseToggleButtonStub,
          SectionWidgets: {
            inheritAttrs: false,
            props: ['label', 'widgets', 'host'],
            template:
              '<section data-testid="section-stub" :data-label="label" :data-host="!!host">{{ widgets.map((row) => row.widget.name).join(",") }}</section>'
          }
        }
      }
    })

    const sections = screen.getAllByTestId('section-stub').map((section) => ({
      label: section.dataset.label,
      host: section.dataset.host,
      names: section.textContent
    }))
    expect(sections).toContainEqual({
      label: 'Hidden on this node',
      host: 'true',
      names: 'seed'
    })
    expect(
      sections.filter(
        ({ label, names }) =>
          label !== 'Hidden on this node' && names.includes('seed')
      )
    ).toEqual([])
  })

  it('collapses Hidden on this node with Collapse all', async () => {
    const subgraph = createTestSubgraph()
    const host: SubgraphNode = createTestSubgraphNode(subgraph)
    subgraph.rootGraph.add(host)
    const source = new LGraphNode('Source')
    subgraph.add(source)
    const input = source.addInput('seed', 'INT')
    const widget = source.addWidget('number', 'seed', 1, () => {})
    input.widget = { name: widget.name }
    promoteValueWidgetViaSubgraphInput(host, source, widget)
    host.hideInput('seed')

    render(TabNormalInputs, {
      props: { nodes: [host] },
      global: {
        plugins: [i18n],
        stubs: {
          CollapseToggleButton: {
            props: ['modelValue', 'show'],
            emits: ['update:modelValue'],
            template:
              '<button v-if="show" data-testid="collapse-toggle" @click="$emit(\'update:modelValue\', !modelValue)" />'
          },
          SectionWidgets: {
            inheritAttrs: false,
            props: ['label', 'collapse'],
            template:
              '<section data-testid="section-stub" :data-label="label" :data-collapsed="String(!!collapse)" />'
          }
        }
      }
    })

    const hiddenSection = () =>
      screen
        .getAllByTestId('section-stub')
        .find((section) => section.dataset.label === 'Hidden on this node')
    expect(hiddenSection()?.dataset.collapsed).toBe('false')

    await userEvent.click(screen.getByTestId('collapse-toggle'))

    expect(hiddenSection()?.dataset.collapsed).toBe('true')
  })

  it.for([
    { reason: 'extension-suppressed', listed: false },
    { reason: 'hideInPanel', listed: false },
    { reason: 'plain', listed: true }
  ])(
    'lists a $reason hidden input under Hidden on this node: $listed',
    ({ reason, listed }) => {
      const subgraph = createTestSubgraph()
      const host: SubgraphNode = createTestSubgraphNode(subgraph)
      subgraph.rootGraph.add(host)
      const source = new LGraphNode('Source')
      subgraph.add(source)
      const input = source.addInput('seed', 'INT')
      const widget = source.addWidget('number', 'seed', 1, () => {})
      input.widget = { name: widget.name }
      promoteValueWidgetViaSubgraphInput(host, source, widget)
      host.hideInput('seed')
      const id = host.inputs[0].widgetId
      if (!id) throw new Error('Expected a promoted host input')
      const store = useWidgetValueStore()
      if (reason === 'extension-suppressed') {
        const visibility = store.getWidgetVisibility(id)
        if (!visibility) throw new Error('Expected host widget visibility')
        visibility.suppression.byExtension = true
      }
      if (reason === 'hideInPanel')
        store.updateOptions(id, { hideInPanel: true })

      render(TabNormalInputs, {
        props: { nodes: [host] },
        global: {
          plugins: [i18n],
          stubs: {
            CollapseToggleButton: CollapseToggleButtonStub,
            SectionWidgets: {
              inheritAttrs: false,
              props: ['label', 'widgets'],
              template:
                '<section data-testid="section-stub" :data-label="label">{{ widgets.map((row) => row.widget.name).join(",") }}</section>'
            }
          }
        }
      })

      const hiddenSections = screen
        .queryAllByTestId('section-stub')
        .filter((section) => section.dataset.label === 'Hidden on this node')
      expect(hiddenSections.map((section) => section.textContent)).toEqual(
        listed ? ['seed'] : []
      )
    }
  )
})
