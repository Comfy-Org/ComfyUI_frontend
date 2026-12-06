import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

import type { useFocusNode as realUseFocusNode } from '@/composables/canvas/useFocusNode'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { app } from '@/scripts/app'

import SectionValueControls from './SectionValueControls.vue'
import { useValueControlRows } from './useValueControlRows'

type FocusNode = ReturnType<typeof realUseFocusNode>

const focusNodeInstance = vi.hoisted(() =>
  vi.fn<FocusNode['focusNodeInstance']>(async () => {})
)

vi.mock(import('@/scripts/app'))
vi.mock(import('@/composables/canvas/useFocusNode'), () => ({
  useFocusNode: () => ({
    focusNode: vi.fn<FocusNode['focusNode']>(async () => {}),
    focusNodeInstance
  })
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: {
    en: {
      g: {
        singleSelectDropdown: 'Select',
        search: 'Search',
        noResultsFound: 'No results'
      },
      rightSidePanel: {
        fallbackNodeTitle: 'Node',
        locateNode: 'Locate node',
        locateNodeFor: 'Locate {item}',
        valueControls: {
          title: 'Value controls',
          setAllFixed: 'Set all to fixed',
          setTargetedFixed: 'Set targeted to fixed',
          nodeWithId: '{title} #{id}',
          modeFor: 'Control mode for {item}'
        }
      },
      widgets: {
        valueControl: {
          fixed: 'Fixed',
          increment: 'Increment',
          decrement: 'Decrement',
          randomize: 'Randomize'
        }
      }
    }
  }
})

function addSeedNode(graph: LGraph, title: string, mode: string) {
  const node = new LGraphNode(title)
  graph.add(node)
  const seed = node.addWidget('number', 'seed', 0, () => {})
  const control = addValueControlWidget(node, seed, mode)
  seed.linkedWidgets = [control]
  return { node, control }
}

const SearchedSection = defineComponent({
  props: {
    graphId: { type: String, required: true },
    query: { type: String, required: true }
  },
  setup(props) {
    const { rows, isFiltered } = useValueControlRows(
      () => props.graphId,
      () => props.query
    )
    return () =>
      h(SectionValueControls, {
        rows: rows.value,
        isFiltered: isFiltered.value
      })
  }
})

function renderSection(graph: LGraph, query = '') {
  vi.mocked(app).rootGraph = graph
  return render(SearchedSection, {
    props: { graphId: graph.id, query },
    global: { plugins: [i18n] }
  })
}

describe('SectionValueControls', () => {
  it('lists every control in the graph by widget and node', () => {
    const graph = new LGraph()
    addSeedNode(graph, 'KSampler', 'randomize')
    addSeedNode(graph, 'RandomNoise', 'fixed')

    renderSection(graph)

    expect(
      screen
        .getAllByRole('combobox')
        .map((select) => select.getAttribute('aria-label'))
    ).toEqual([
      'Control mode for seed (KSampler)',
      'Control mode for seed (RandomNoise)'
    ])
  })

  it('names a row by its node title as written', () => {
    const graph = new LGraph()
    addSeedNode(graph, 'Up & down', 'randomize')

    renderSection(graph)

    expect(screen.getByTitle('Up & down')).toHaveTextContent('Up & down')
    expect(
      screen.getByRole('combobox', {
        name: 'Control mode for seed (Up & down)'
      })
    ).toBeVisible()
    expect(
      screen.getByRole('button', { name: 'Locate seed (Up & down)' })
    ).toBeVisible()
  })

  it('adds the node id to the rows of nodes that share a title', () => {
    const graph = new LGraph()
    const first = addSeedNode(graph, 'KSampler', 'randomize')
    const second = addSeedNode(graph, 'KSampler', 'randomize')
    addSeedNode(graph, 'RandomNoise', 'randomize')

    renderSection(graph)

    expect(
      screen
        .getAllByRole('button', { name: /^Locate / })
        .map((button) => button.getAttribute('aria-label'))
    ).toEqual([
      `Locate seed (KSampler #${first.node.id})`,
      `Locate seed (KSampler #${second.node.id})`,
      'Locate seed (RandomNoise)'
    ])
  })

  it.for(['KSampler', 'Advanced Sampler With A Very Long Shared Title'])(
    'finds a row that shares the title "%s" by its node id',
    (title) => {
      const graph = new LGraph()
      addSeedNode(graph, title, 'randomize')
      const second = addSeedNode(graph, title, 'randomize')

      renderSection(graph, `#${second.node.id}`)

      expect(
        screen
          .queryAllByRole('combobox')
          .map((select) => select.getAttribute('aria-label'))
      ).toEqual([`Control mode for seed (${title} #${second.node.id})`])
    }
  )

  it('renders nothing when the graph has no controls', () => {
    renderSection(new LGraph())

    expect(screen.queryByTestId('section-value-controls')).toBeNull()
  })

  it('lists only the controls that match the search query', () => {
    const graph = new LGraph()
    addSeedNode(graph, 'KSampler', 'randomize')
    addSeedNode(graph, 'RandomNoise', 'randomize')

    renderSection(graph, 'noise')

    expect(
      screen
        .getAllByRole('combobox')
        .map((select) => select.getAttribute('aria-label'))
    ).toEqual(['Control mode for seed (RandomNoise)'])
  })

  it('sets the chosen mode on one control', async () => {
    const graph = new LGraph()
    const sampler = addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'randomize')
    const user = userEvent.setup()
    renderSection(graph)

    await user.click(
      screen.getByRole('combobox', { name: 'Control mode for seed (KSampler)' })
    )
    await user.click(screen.getByRole('option', { name: 'Increment' }))

    expect([sampler.control.value, noise.control.value]).toEqual([
      'increment',
      'randomize'
    ])
  })

  it('sets every control to fixed', async () => {
    const graph = new LGraph()
    const sampler = addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'increment')
    const user = userEvent.setup()
    renderSection(graph)

    await user.click(screen.getByRole('button', { name: 'Set all to fixed' }))

    expect([sampler.control.value, noise.control.value]).toEqual([
      'fixed',
      'fixed'
    ])
    expect(
      screen.getByRole('button', { name: 'Set all to fixed' })
    ).toBeDisabled()
  })

  it('sets only the controls the search targets to fixed', async () => {
    const graph = new LGraph()
    const sampler = addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'increment')
    const user = userEvent.setup()
    renderSection(graph, 'noise')

    expect(
      screen.queryByRole('button', { name: 'Set all to fixed' })
    ).toBeNull()
    await user.click(
      screen.getByRole('button', { name: 'Set targeted to fixed' })
    )

    expect([sampler.control.value, noise.control.value]).toEqual([
      'randomize',
      'fixed'
    ])
  })

  it('offers to set all when the search hides no control', () => {
    const graph = new LGraph()
    addSeedNode(graph, 'KSampler', 'randomize')
    addSeedNode(graph, 'RandomNoise', 'increment')

    renderSection(graph, 'seed')

    expect(
      screen.getByRole('button', { name: 'Set all to fixed' })
    ).toBeEnabled()
  })

  it('records the fixed modes for undo after setting every control', async () => {
    const graph = new LGraph()
    const sampler = addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'increment')
    const recordedModes: unknown[][] = []
    useWorkflowStore().activeWorkflow = fromPartial({
      changeTracker: {
        captureCanvasState: () =>
          recordedModes.push([sampler.control.value, noise.control.value])
      }
    })
    const user = userEvent.setup()
    renderSection(graph)

    await user.click(screen.getByRole('button', { name: 'Set all to fixed' }))

    expect(recordedModes).toEqual([['fixed', 'fixed']])
  })

  it('locates the node that owns a control', async () => {
    const graph = new LGraph()
    addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'randomize')
    const user = userEvent.setup()
    renderSection(graph)

    await user.click(
      screen.getByRole('button', { name: 'Locate seed (RandomNoise)' })
    )

    expect(focusNodeInstance).toHaveBeenCalledExactlyOnceWith(noise.node)
  })
})
