import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { createI18n } from 'vue-i18n'

import type { useFocusNode as realUseFocusNode } from '@/composables/canvas/useFocusNode'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import en from '@/locales/en/main.json'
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

await Promise.all([
  import('@/renderer/extensions/vueNodes/widgets/components/WidgetInputNumber.vue'),
  import('@/renderer/extensions/vueNodes/widgets/components/WidgetSelect.vue')
])

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  escapeParameter: true,
  messages: { en }
})

function addSeedNode(graph: LGraph, title: string, mode: string) {
  const node = new LGraphNode(title)
  graph.add(node)
  const seed = node.addWidget('number', 'seed', 0, () => {})
  const control = addValueControlWidget(node, seed, mode)
  seed.linkedWidgets = [control]
  return { node, seed, control }
}

function addSamplerNameNode(graph: LGraph, title: string, mode: string) {
  const node = new LGraphNode(title)
  graph.add(node)
  const sampler = node.addWidget('combo', 'sampler_name', 'euler', () => {}, {
    values: ['euler', 'dpm']
  })
  const control = addValueControlWidget(node, sampler, mode)
  sampler.linkedWidgets = [control]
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

async function renderSectionWithChips(graph: LGraph, query = '') {
  renderSection(graph, query)
  await screen.findAllByTestId('value-control')
}

function rowNames() {
  return screen
    .queryAllByRole('listitem')
    .map((row) => row.getAttribute('aria-label'))
}

function row(name: string) {
  return within(screen.getByRole('listitem', { name }))
}

async function pickMode(
  user: ReturnType<typeof userEvent.setup>,
  mode: RegExp
) {
  await user.click(await screen.findByRole('radio', { name: mode }))
}

describe('SectionValueControls', () => {
  it('sets sequential values within each widget’s limits without changing modes', async () => {
    const graph = new LGraph()
    const first = addSeedNode(graph, 'First', 'randomize')
    const second = addSeedNode(graph, 'Second', 'increment')
    second.seed.options = { min: 0, max: 8, step2: 2 }
    const combo = addSamplerNameNode(graph, 'Sampler', 'fixed')
    const user = userEvent.setup()
    renderSection(graph)

    await user.click(screen.getByRole('button', { name: 'Set all values…' }))
    await user.clear(screen.getByRole('spinbutton', { name: 'Starting value' }))
    expect(
      screen.getByRole('button', { name: 'Sequential values' })
    ).toBeDisabled()
    await user.type(
      screen.getByRole('spinbutton', { name: 'Starting value' }),
      '7'
    )
    await user.click(screen.getByRole('button', { name: 'Sequential values' }))

    expect([first.seed.value, second.seed.value]).toEqual([7, 8])
    expect([
      first.control.value,
      second.control.value,
      combo.control.value
    ]).toEqual(['randomize', 'increment', 'fixed'])
  })

  it('randomizes only targeted editable numbers using each widget’s range', async () => {
    const graph = new LGraph()
    const hidden = addSeedNode(graph, 'Hidden', 'increment')
    const first = addSeedNode(graph, 'Target one', 'randomize')
    const second = addSeedNode(graph, 'Target two', 'fixed')
    const locked = addSeedNode(graph, 'Target locked', 'fixed')
    first.seed.options = { min: 10, max: 30, step2: 2 }
    second.seed.options = { min: 100, max: 200, step2: 1 }
    locked.seed.options.read_only = true
    const user = userEvent.setup()
    renderSection(graph, 'Target')
    vi.spyOn(Math, 'random').mockReturnValue(0.25)

    await user.click(
      screen.getByRole('button', { name: 'Set targeted values…' })
    )
    await user.click(screen.getByRole('button', { name: 'Random values' }))

    expect([
      hidden.seed.value,
      first.seed.value,
      second.seed.value,
      locked.seed.value
    ]).toEqual([0, 14, 125, 0])
    expect([first.control.value, second.control.value]).toEqual([
      'randomize',
      'fixed'
    ])
  })

  it('lists every controlled widget in the graph by widget and node', async () => {
    const graph = new LGraph()
    addSeedNode(graph, 'KSampler', 'randomize')
    addSeedNode(graph, 'RandomNoise', 'fixed')

    await renderSectionWithChips(graph)

    expect(rowNames()).toEqual(['seed (KSampler)', 'seed (RandomNoise)'])
    expect(
      screen
        .getAllByTestId('value-control')
        .map((chip) => chip.getAttribute('aria-label'))
    ).toEqual(['Randomize Value', 'Fixed Value'])
  })

  it('names a row by its node title as written', () => {
    const graph = new LGraph()
    addSeedNode(graph, 'Up & down', 'randomize')

    renderSection(graph)

    expect(screen.getByTitle('Up & down')).toHaveTextContent('Up & down')
    expect(rowNames()).toEqual(['seed (Up & down)'])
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
    expect(screen.getByTitle(`KSampler #${second.node.id}`)).toHaveTextContent(
      `KSampler #${second.node.id}`
    )
  })

  it.for(['KSampler', 'Advanced Sampler With A Very Long Shared Title'])(
    'finds a row that shares the title "%s" by its node id',
    (title) => {
      const graph = new LGraph()
      addSeedNode(graph, title, 'randomize')
      const second = addSeedNode(graph, title, 'randomize')

      renderSection(graph, `#${second.node.id}`)

      expect(rowNames()).toEqual([`seed (${title} #${second.node.id})`])
    }
  )

  it('renders nothing when the graph has no controls', () => {
    renderSection(new LGraph())

    expect(screen.queryByTestId('section-value-controls')).toBeNull()
  })

  it('lists only the rows that match the search query', () => {
    const graph = new LGraph()
    addSeedNode(graph, 'KSampler', 'randomize')
    addSeedNode(graph, 'RandomNoise', 'randomize')

    renderSection(graph, 'noise')

    expect(rowNames()).toEqual(['seed (RandomNoise)'])
  })

  it('edits the value of a controlled widget', async () => {
    const graph = new LGraph()
    const sampler = addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'randomize')
    const user = userEvent.setup()
    await renderSectionWithChips(graph)

    const seedInput = row('seed (KSampler)').getByRole('spinbutton')
    await user.clear(seedInput)
    await user.type(seedInput, '42{Enter}')

    expect([sampler.seed.value, noise.seed.value]).toEqual([42, 0])
  })

  it('sets the chosen mode on one control', async () => {
    const graph = new LGraph()
    const sampler = addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'randomize')
    const user = userEvent.setup()
    await renderSectionWithChips(graph)

    await user.click(row('seed (KSampler)').getByTestId('value-control'))
    await pickMode(user, /Increment Value/)

    expect([sampler.control.value, noise.control.value]).toEqual([
      'increment',
      'randomize'
    ])
  })

  it.for([
    { name: /Fixed Value/, mode: 'fixed' },
    { name: /Decrement Value/, mode: 'decrement' }
  ])('sets every control to $mode', async ({ name, mode }) => {
    const graph = new LGraph()
    const sampler = addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'increment')
    const user = userEvent.setup()
    await renderSectionWithChips(graph)

    await user.click(screen.getByRole('button', { name: 'Set all to…' }))
    await pickMode(user, name)

    expect([sampler.control.value, noise.control.value]).toEqual([mode, mode])
    expect(screen.getByRole('radio', { checked: true })).toHaveAttribute(
      'value',
      mode
    )
  })

  it('selects no mode while the controls differ', async () => {
    const graph = new LGraph()
    addSeedNode(graph, 'KSampler', 'randomize')
    addSeedNode(graph, 'RandomNoise', 'increment')
    const user = userEvent.setup()
    await renderSectionWithChips(graph)

    await user.click(screen.getByRole('button', { name: 'Set all to…' }))
    await screen.findByRole('radio', { name: /Fixed Value/ })

    expect(screen.queryByRole('radio', { checked: true })).toBeNull()
  })

  it('offers only the modes every listed control has', async () => {
    const graph = new LGraph()
    addSamplerNameNode(graph, 'KSampler', 'increment-wrap')
    addSeedNode(graph, 'RandomNoise', 'increment')
    const user = userEvent.setup()
    await renderSectionWithChips(graph)

    await user.click(screen.getByRole('button', { name: 'Set all to…' }))
    await screen.findByRole('radio', { name: /Fixed Value/ })

    expect(
      screen.getAllByRole('radio').map((radio) => radio.getAttribute('value'))
    ).toEqual(['fixed', 'increment', 'decrement', 'randomize'])
  })

  it('sets only the controls the search targets', async () => {
    const graph = new LGraph()
    const sampler = addSeedNode(graph, 'KSampler', 'randomize')
    const noise = addSeedNode(graph, 'RandomNoise', 'increment')
    const user = userEvent.setup()
    await renderSectionWithChips(graph, 'noise')

    expect(screen.queryByRole('button', { name: 'Set all to…' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Set targeted to…' }))
    await pickMode(user, /Fixed Value/)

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

    expect(screen.getByRole('button', { name: 'Set all to…' })).toBeVisible()
  })

  it('records the chosen modes for undo after setting every control', async () => {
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
    await renderSectionWithChips(graph)

    await user.click(screen.getByRole('button', { name: 'Set all to…' }))
    await pickMode(user, /Fixed Value/)

    expect(recordedModes).toEqual([['fixed', 'fixed']])
  })

  it('locates the node that owns a controlled widget', async () => {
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
