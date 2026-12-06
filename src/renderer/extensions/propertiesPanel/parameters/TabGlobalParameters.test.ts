import userEvent from '@testing-library/user-event'
import { fireEvent, render, screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, useModel } from 'vue'
import type { PropType } from 'vue'
import { createI18n } from 'vue-i18n'

import type { useFocusNode as realUseFocusNode } from '@/composables/canvas/useFocusNode'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import { app } from '@/scripts/app'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import TabGlobalParameters from './TabGlobalParameters.vue'

type FocusNode = ReturnType<typeof realUseFocusNode>

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))
vi.mock(import('@/composables/canvas/useFocusNode'), () => ({
  useFocusNode: () => ({
    focusNode: vi.fn<FocusNode['focusNode']>(async () => {}),
    focusNodeInstance: vi.fn<FocusNode['focusNodeInstance']>(async () => {})
  })
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        searchPlaceholder: 'Search',
        search: 'Search',
        clear: 'Clear',
        singleSelectDropdown: 'Select',
        noResultsFound: 'No results'
      },
      rightSidePanel: {
        favorites: 'Favorites',
        favoritesNone: 'No favorites',
        favoritesNoneDesc: 'Inputs you favorite will show up here',
        favoritesNoneHint: 'Click {moreIcon} to add one',
        noneSearchDesc: 'No items match your search',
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

const SectionWidgetsStub = defineComponent({
  props: {
    label: { type: String, required: true },
    widgets: {
      type: Array as PropType<{ widget: IBaseWidget }[]>,
      required: true
    },
    collapse: Boolean
  },
  emits: ['update:collapse'],
  setup(props, { slots }) {
    const collapse = useModel(props, 'collapse')
    return () =>
      h('section', { 'aria-label': props.label }, [
        h(
          'button',
          {
            'aria-expanded': !collapse.value,
            onClick: () => {
              collapse.value = !collapse.value
            }
          },
          `Toggle ${props.label}`
        ),
        h(
          'ul',
          props.widgets.map(({ widget }) => h('li', widget.name))
        ),
        props.widgets.length === 0 ? slots.empty?.() : undefined
      ])
  }
})

function addNode(title: string) {
  const node = new LGraphNode(title)
  app.rootGraph.add(node)
  return node
}

function addControlledSeed(node: LGraphNode, name = 'seed') {
  const seed = node.addWidget('number', name, 0, () => {})
  seed.linkedWidgets = [addValueControlWidget(node, seed, 'randomize')]
}

function favorite(node: LGraphNode, name: string) {
  node.addWidget('number', name, 0, () => {})
  useFavoritedWidgetsStore().addFavorite(node, name)
}

async function renderTab(query = '') {
  useCanvasStore().currentGraph = app.rootGraph
  render(TabGlobalParameters, {
    global: {
      plugins: [i18n],
      stubs: { SectionWidgets: SectionWidgetsStub }
    }
  })
  await search(query)
}

async function search(query: string) {
  await fireEvent.update(screen.getByRole('textbox'), query)
  await vi.advanceTimersByTimeAsync(250)
}

function shownFavorites() {
  const section = screen.queryByRole('region', { name: 'Favorites' })
  return (
    section &&
    within(section)
      .queryAllByRole('listitem')
      .map((item) => item.textContent)
  )
}

function shownValueControls() {
  return screen
    .queryAllByRole('combobox')
    .map((select) => select.getAttribute('aria-label'))
}

function hasNoMatchMessage() {
  return screen.queryByText('No items match your search') !== null
}

describe('TabGlobalParameters', () => {
  it('renders the shared search header', async () => {
    await renderTab()

    expect(screen.getByRole('textbox')).toBeInTheDocument()
  })

  it.for([
    {
      query: '',
      favorites: ['steps'],
      valueControls: [
        'Control mode for seed (KSampler)',
        'Control mode for noise_seed (RandomNoise)'
      ],
      noMatchMessage: false
    },
    {
      query: 'steps',
      favorites: ['steps'],
      valueControls: [],
      noMatchMessage: false
    },
    {
      query: 'noise',
      favorites: null,
      valueControls: ['Control mode for noise_seed (RandomNoise)'],
      noMatchMessage: false
    },
    {
      query: 'noise_seed RandomNoise',
      favorites: null,
      valueControls: ['Control mode for noise_seed (RandomNoise)'],
      noMatchMessage: false
    },
    {
      query: 'vae',
      favorites: null,
      valueControls: [],
      noMatchMessage: true
    }
  ])(
    'searching "$query" shows the sections that match it',
    async ({ query, favorites, valueControls, noMatchMessage }) => {
      const sampler = addNode('KSampler')
      addControlledSeed(sampler)
      favorite(sampler, 'steps')
      addControlledSeed(addNode('RandomNoise'), 'noise_seed')

      await renderTab(query)

      expect({
        favorites: shownFavorites(),
        valueControls: shownValueControls(),
        noMatchMessage: hasNoMatchMessage()
      }).toEqual({ favorites, valueControls, noMatchMessage })
    }
  )

  it('shows how to add a favorite when none exist and no search is active', async () => {
    addControlledSeed(addNode('KSampler'))

    await renderTab()

    expect(
      within(screen.getByRole('region', { name: 'No favorites' })).getByText(
        'Inputs you favorite will show up here'
      )
    ).toBeVisible()
  })

  it('hides the empty favorites section while a search finds value controls', async () => {
    addControlledSeed(addNode('KSampler'))

    await renderTab('seed')

    expect({
      favorites: screen.queryByRole('region', { name: 'No favorites' }),
      valueControls: shownValueControls(),
      noMatchMessage: hasNoMatchMessage()
    }).toEqual({
      favorites: null,
      valueControls: ['Control mode for seed (KSampler)'],
      noMatchMessage: false
    })
  })

  it('keeps Favorites collapsed through a search that hides it', async () => {
    const sampler = addNode('KSampler')
    addControlledSeed(sampler)
    favorite(sampler, 'steps')
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    await renderTab()
    await user.click(screen.getByRole('button', { name: 'Toggle Favorites' }))

    await search('seed')
    expect(shownFavorites()).toBeNull()
    await search('')

    expect(
      screen.getByRole('button', { name: 'Toggle Favorites' })
    ).toHaveAttribute('aria-expanded', 'false')
  })

  it('finds favorites and value controls by a misspelled node title', async () => {
    const sampler = addNode('KSampler')
    addControlledSeed(sampler)
    favorite(sampler, 'steps')
    const noise = addNode('RandomNoise')
    addControlledSeed(noise, 'noise_seed')
    favorite(noise, 'strength')

    await renderTab('ksamplr')

    expect({
      favorites: shownFavorites(),
      valueControls: shownValueControls()
    }).toEqual({
      favorites: ['steps'],
      valueControls: ['Control mode for seed (KSampler)']
    })
  })
})
