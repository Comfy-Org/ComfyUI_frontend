import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { assert, describe, expect, it, vi } from 'vitest'

import { adoptSavedFavoritedWidgets } from '@/core/graph/favoritedWidgets'
import { promotedInputWidgets } from '@/core/graph/subgraph/promotedInputWidget'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import { app } from '@/scripts/app'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

function addNode(id: number, title: string, widgetNames: string[]) {
  const node = new LGraphNode(title)
  node.id = toNodeId(id)
  for (const name of widgetNames) node.addWidget('number', name, 0, () => {})
  app.rootGraph.add(node)
  return node
}

function widgetOf(node: LGraphNode, name: string) {
  const widget = node.widgets?.find((w) => w.name === name)
  assert(widget, `missing widget ${name}`)
  return widget
}

function createPromotingSubgraph() {
  const subgraph = createTestSubgraph({
    rootGraph: app.rootGraph,
    inputs: [{ name: 'Prompt', type: 'STRING' }],
  })
  app.rootGraph.subgraphs.set(subgraph.id, subgraph)
  const interior = new LGraphNode('Interior')
  interior.id = toNodeId(40)
  const interiorInput = interior.addInput('Prompt', 'STRING')
  interior.addWidget('text', 'text', '', () => {})
  interior.addWidget('number', 'strength', 1, () => {})
  interiorInput.widget = { name: 'text' }
  subgraph.add(interior)
  subgraph.inputNode.slots[0].connect(interiorInput, interior)
  return { subgraph, interior }
}

function addHost(subgraph: Subgraph, id: number) {
  const host = createTestSubgraphNode(subgraph, { id })
  app.rootGraph.add(host)
  host._internalConfigureAfterSlots()
  return host
}

function loadWithSavedFavorites(favoritedWidgets: unknown) {
  const saved = app.rootGraph.serialize()
  app.rootGraph.configure({
    ...saved,
    extra: { ...saved.extra, favoritedWidgets },
  })
}

function adoptIntoLiveGraph(favoritedWidgets: unknown) {
  app.rootGraph.extra.favoritedWidgets = favoritedWidgets
  adoptSavedFavoritedWidgets(app.rootGraph)
}

function savedFavorites() {
  const saved = app.rootGraph.serialize()
  return {
    extra: saved.extra?.favoritedWidgets,
    nodes: Object.fromEntries(
      saved.nodes.flatMap((node) => {
        const favorites = node.properties?.favoritedWidgets
        return favorites === undefined ? [] : [[node.id, favorites]]
      }),
    ),
  }
}

function favoriteNames(store: ReturnType<typeof useFavoritedWidgetsStore>) {
  return store.validFavoritedWidgets.map(({ widget }) => widget.name)
}

describe('useFavoritedWidgetsStore', () => {
  it('saves ranked components on their nodes and the same order in the legacy extra list', () => {
    const sampler = addNode(3, 'KSampler', ['seed', 'steps'])
    const loader = addNode(2, 'Loader', ['ckpt_name'])
    const store = useFavoritedWidgetsStore()

    store.toggleFavorite(sampler, widgetOf(sampler, 'steps'))
    store.toggleFavorite(loader, widgetOf(loader, 'ckpt_name'))
    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))

    expect(favoriteNames(store)).toEqual(['steps', 'ckpt_name', 'seed'])
    expect(savedFavorites()).toEqual({
      extra: {
        favorites: [
          { nodeLocatorId: '3', widgetName: 'steps' },
          { nodeLocatorId: '2', widgetName: 'ckpt_name' },
          { nodeLocatorId: '3', widgetName: 'seed' },
        ],
      },
      nodes: { 2: { ckpt_name: 1 }, 3: { steps: 0, seed: 2 } },
    })
    expect(app.rootGraph.extra).not.toHaveProperty('favoritedWidgets')
  })

  it('saves a promoted favorite on its host and as the interior source in the legacy list', () => {
    const { subgraph } = createPromotingSubgraph()
    const host = addHost(subgraph, 5)
    const sampler = addNode(3, 'KSampler', ['seed'])
    const store = useFavoritedWidgetsStore()

    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))
    store.toggleFavorite(host, widgetOf(host, 'Prompt'))

    expect(savedFavorites()).toEqual({
      extra: {
        favorites: [
          { nodeLocatorId: '3', widgetName: 'seed' },
          { nodeLocatorId: `${subgraph.id}:40`, widgetName: 'text' },
        ],
      },
      nodes: { 3: { seed: 0 }, 5: { Prompt: 1 } },
    })
  })

  it('lists a promoted input favorited on two hosts once in the legacy list', () => {
    const { subgraph } = createPromotingSubgraph()
    const first = addHost(subgraph, 5)
    const second = addHost(subgraph, 6)
    const store = useFavoritedWidgetsStore()

    store.toggleFavorite(first, widgetOf(first, 'Prompt'))
    store.toggleFavorite(second, widgetOf(second, 'Prompt'))

    expect(savedFavorites()).toEqual({
      extra: {
        favorites: [{ nodeLocatorId: `${subgraph.id}:40`, widgetName: 'text' }],
      },
      nodes: { 5: { Prompt: 0 }, 6: { Prompt: 1 } },
    })
  })

  it('leaves a promoted favorite with several interior sources out of the legacy list', () => {
    const { subgraph } = createPromotingSubgraph()
    const second = new LGraphNode('Second interior')
    second.id = toNodeId(41)
    const secondInput = second.addInput('Prompt', 'STRING')
    second.addWidget('text', 'text', '', () => {})
    secondInput.widget = { name: 'text' }
    subgraph.add(second)
    subgraph.inputNode.slots[0].connect(secondInput, second)
    const host = addHost(subgraph, 5)
    const store = useFavoritedWidgetsStore()

    store.toggleFavorite(host, widgetOf(host, 'Prompt'))

    expect(savedFavorites()).toEqual({
      extra: undefined,
      nodes: { 5: { Prompt: 0 } },
    })
  })

  it('reloads a saved workflow to the same favorites serialization', () => {
    class ReloadedSampler extends LGraphNode {
      constructor(title: string) {
        super(title)
        this.addWidget('number', 'seed', 0, () => {})
        this.addWidget('number', 'steps', 0, () => {})
      }
    }
    LiteGraph.registerNodeType('test/favorites-sampler', ReloadedSampler)
    const sampler = new ReloadedSampler('KSampler')
    sampler.type = 'test/favorites-sampler'
    sampler.id = toNodeId(3)
    app.rootGraph.add(sampler)
    const store = useFavoritedWidgetsStore()
    store.toggleFavorite(sampler, widgetOf(sampler, 'steps'))
    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))
    const saved = savedFavorites()

    app.rootGraph.configure(app.rootGraph.serialize())

    expect(favoriteNames(store)).toEqual(['steps', 'seed'])
    expect(savedFavorites()).toEqual(saved)
    expect(app.rootGraph.extra).not.toHaveProperty('favoritedWidgets')
  })

  it('rewrites ranks when favorites are reordered', () => {
    const sampler = addNode(3, 'KSampler', ['seed', 'steps'])
    const loader = addNode(2, 'Loader', ['ckpt_name'])
    const store = useFavoritedWidgetsStore()
    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))
    store.toggleFavorite(loader, widgetOf(loader, 'ckpt_name'))
    store.toggleFavorite(sampler, widgetOf(sampler, 'steps'))

    store.reorderFavorites([...store.validFavoritedWidgets].reverse())

    expect(favoriteNames(store)).toEqual(['steps', 'ckpt_name', 'seed'])
    expect(savedFavorites().nodes).toEqual({
      2: { ckpt_name: 1 },
      3: { steps: 0, seed: 2 },
    })
  })

  it('removes a favorite when toggled twice', () => {
    const sampler = addNode(3, 'KSampler', ['seed'])
    const store = useFavoritedWidgetsStore()
    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))

    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))

    expect(store.isFavorited(sampler, widgetOf(sampler, 'seed'))).toBe(false)
    expect(savedFavorites().nodes).toEqual({})
  })

  it('lists a pasted copy as a second favorite, ordered deterministically on equal ranks', () => {
    const sampler = addNode(3, 'KSampler', ['seed'])
    const store = useFavoritedWidgetsStore()
    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))
    const copy = new LGraphNode('KSampler copy')
    copy.addWidget('number', 'seed', 0, () => {})
    copy.graph = app.rootGraph
    copy.configure({ ...sampler.serialize(), id: 12 })
    app.rootGraph.add(copy)

    expect(store.validFavoritedWidgets).toEqual([
      { node: copy, widget: widgetOf(copy, 'seed') },
      { node: sampler, widget: widgetOf(sampler, 'seed') },
    ])
  })

  it('favorites a promoted widget by its host identity on every surface', () => {
    const { subgraph, interior } = createPromotingSubgraph()
    const host = addHost(subgraph, 5)
    const store = useFavoritedWidgetsStore()

    store.toggleFavorite(host, widgetOf(host, 'Prompt'))

    expect(savedFavorites().nodes).toEqual({ 5: { Prompt: 0 } })
    expect(store.isFavorited(host, promotedInputWidgets(host)[0])).toBe(true)
    expect(store.isFavorited(interior, widgetOf(interior, 'text'))).toBe(false)
  })

  describe('loading favorites saved in graph.extra', () => {
    it.for([
      {
        format: 'unversioned nodeId',
        stored: { favorites: [{ nodeId: 7, widgetName: 'cfg' }] },
      },
      {
        format: 'unversioned nodeLocatorId',
        stored: { favorites: [{ nodeLocatorId: '7', widgetName: 'cfg' }] },
      },
      {
        format: 'version 2',
        stored: {
          version: 2,
          favorites: [{ nodeLocatorId: '7', widgetName: 'cfg' }],
        },
      },
    ])(
      'saves $format favorites as components on their nodes after loading',
      ({ stored }) => {
        addNode(7, 'KSampler', ['cfg', 'steps'])

        loadWithSavedFavorites(stored)

        expect(app.rootGraph.extra).not.toHaveProperty('favoritedWidgets')
        expect(savedFavorites()).toEqual({
          extra: { favorites: [{ nodeLocatorId: '7', widgetName: 'cfg' }] },
          nodes: { 7: { cfg: 0 } },
        })
      },
    )

    it('prefers node components over the extra list when a workflow has both', () => {
      const sampler = addNode(7, 'KSampler', ['cfg', 'steps'])
      useFavoritedWidgetsStore().toggleFavorite(
        sampler,
        widgetOf(sampler, 'steps'),
      )

      loadWithSavedFavorites({
        favorites: [{ nodeLocatorId: '7', widgetName: 'cfg' }],
      })

      expect(app.rootGraph.extra).not.toHaveProperty('favoritedWidgets')
      expect(savedFavorites()).toEqual({
        extra: { favorites: [{ nodeLocatorId: '7', widgetName: 'steps' }] },
        nodes: { 7: { steps: 0 } },
      })
    })

    it('keeps saved order as rank and skips malformed entries', () => {
      addNode(2, 'Loader', ['ckpt_name'])
      addNode(3, 'KSampler', ['seed', 'steps'])

      adoptIntoLiveGraph({
        version: 2,
        favorites: [
          { nodeLocatorId: 'not a locator', widgetName: 'seed' },
          { nodeLocatorId: '3', widgetName: 'steps' },
          { nodeLocatorId: '2', widgetName: '' },
          { nodeLocatorId: '3', widgetName: '\ud800' },
          'garbage',
          { nodeLocatorId: '9', widgetName: 'gone' },
          { nodeLocatorId: '2', widgetName: 'ckpt_name' },
          { nodeLocatorId: '3', widgetName: 'seed' },
        ],
      })

      expect(favoriteNames(useFavoritedWidgetsStore())).toEqual([
        'steps',
        'ckpt_name',
        'seed',
      ])
    })

    it('drops a subgraph-scoped favorite whose interior node is missing instead of matching a root node with the same id', () => {
      const { subgraph } = createPromotingSubgraph()
      const sampler = addNode(3, 'KSampler', ['seed'])

      adoptIntoLiveGraph({
        version: 2,
        favorites: [{ nodeLocatorId: `${subgraph.id}:3`, widgetName: 'seed' }],
      })

      expect(
        useFavoritedWidgetsStore().isFavorited(
          sampler,
          widgetOf(sampler, 'seed'),
        ),
      ).toBe(false)
    })

    it('skips an unversioned nodeId favorite whose widget name is unreadable', () => {
      addNode(3, 'KSampler', ['seed', 'steps'])

      adoptIntoLiveGraph({
        favorites: [
          { nodeId: 3, widgetName: '\ud800' },
          { nodeId: 3, widgetName: 'steps' },
        ],
      })

      expect(favoriteNames(useFavoritedWidgetsStore())).toEqual(['steps'])
    })

    it('moves an unversioned favorite on a promoted interior source to its host input', () => {
      const { subgraph, interior } = createPromotingSubgraph()
      const host = addHost(subgraph, 5)

      adoptIntoLiveGraph({
        favorites: [
          { nodeLocatorId: `${subgraph.id}:40`, widgetName: 'text' },
          { nodeLocatorId: `${subgraph.id}:40`, widgetName: 'strength' },
        ],
      })

      const store = useFavoritedWidgetsStore()
      expect(store.validFavoritedWidgets).toEqual([
        { node: host, widget: widgetOf(host, 'Prompt') },
        { node: interior, widget: widgetOf(interior, 'strength') },
      ])
      expect(store.isFavorited(interior, widgetOf(interior, 'text'))).toBe(
        false,
      )
    })

    it('moves an unversioned favorite to its host when that host sits in a definition shared by two outer hosts', () => {
      const { subgraph: inner } = createPromotingSubgraph()
      const outer = createTestSubgraph({ rootGraph: app.rootGraph })
      app.rootGraph.subgraphs.set(outer.id, outer)
      const innerHost = createTestSubgraphNode(inner, {
        id: 7,
        parentGraph: outer,
      })
      outer.add(innerHost)
      innerHost._internalConfigureAfterSlots()
      addHost(outer, 5)
      addHost(outer, 6)

      adoptIntoLiveGraph({
        favorites: [{ nodeLocatorId: `${inner.id}:40`, widgetName: 'text' }],
      })

      expect(
        useFavoritedWidgetsStore().isFavorited(
          innerHost,
          widgetOf(innerHost, 'Prompt'),
        ),
      ).toBe(true)
    })

    it('drops an unversioned favorite whose source is promoted on several hosts', () => {
      const { subgraph } = createPromotingSubgraph()
      addHost(subgraph, 5)
      addHost(subgraph, 6)

      adoptIntoLiveGraph({
        favorites: [{ nodeLocatorId: `${subgraph.id}:40`, widgetName: 'text' }],
      })

      expect(favoriteNames(useFavoritedWidgetsStore())).toEqual([])
      expect(console.warn).toHaveBeenCalledWith(
        expect.stringContaining('[favoritedWidgets]'),
        expect.anything(),
      )
    })

    it('keeps a version 2 favorite on an interior widget in place', () => {
      const { subgraph, interior } = createPromotingSubgraph()
      addHost(subgraph, 5)

      adoptIntoLiveGraph({
        version: 2,
        favorites: [{ nodeLocatorId: `${subgraph.id}:40`, widgetName: 'text' }],
      })

      expect(
        useFavoritedWidgetsStore().isFavorited(
          interior,
          widgetOf(interior, 'text'),
        ),
      ).toBe(true)
    })
  })
})
