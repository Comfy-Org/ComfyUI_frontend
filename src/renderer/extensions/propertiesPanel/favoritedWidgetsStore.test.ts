import { assert, describe, expect, it, vi } from 'vitest'

import { promotedInputWidgets } from '@/core/graph/subgraph/promotedInputWidget'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { Subgraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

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
    inputs: [{ name: 'Prompt', type: 'STRING' }]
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

function favoriteNames(store: ReturnType<typeof useFavoritedWidgetsStore>) {
  return store.validFavoritedWidgets.map(({ widget }) => widget.name)
}

describe('useFavoritedWidgetsStore', () => {
  it('persists favorites to workflow.extra in display order', () => {
    const sampler = addNode(3, 'KSampler', ['seed', 'steps'])
    const store = useFavoritedWidgetsStore()

    store.toggleFavorite(sampler, widgetOf(sampler, 'steps'))
    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))

    expect(app.rootGraph.extra.favoritedWidgets).toEqual({
      version: 2,
      favorites: [
        { nodeLocatorId: '3', widgetName: 'steps' },
        { nodeLocatorId: '3', widgetName: 'seed' }
      ]
    })
    expect(favoriteNames(store)).toEqual(['steps', 'seed'])
  })

  it('skips malformed stored entries and keeps the valid ones', () => {
    const loader = addNode(2, 'Loader', ['ckpt_name'])
    app.rootGraph.extra.favoritedWidgets = {
      version: 2,
      favorites: [
        { nodeLocatorId: 'not a locator', widgetName: 'seed' },
        { nodeLocatorId: '2', widgetName: '' },
        { nodeId: 2, widgetName: 'ckpt_name' },
        'garbage',
        { nodeLocatorId: '2', widgetName: 'ckpt_name' }
      ]
    }

    const store = useFavoritedWidgetsStore()

    expect(store.isFavorited(loader, widgetOf(loader, 'ckpt_name'))).toBe(true)
    expect(favoriteNames(store)).toEqual(['ckpt_name'])
  })

  it('leaves favorites of deleted nodes out of the valid list', () => {
    addNode(2, 'Loader', ['ckpt_name'])
    app.rootGraph.extra.favoritedWidgets = {
      version: 2,
      favorites: [
        { nodeLocatorId: '9', widgetName: 'seed' },
        { nodeLocatorId: '2', widgetName: 'ckpt_name' }
      ]
    }

    const store = useFavoritedWidgetsStore()

    expect(favoriteNames(store)).toEqual(['ckpt_name'])
  })

  it('persists a reordered list', () => {
    const sampler = addNode(3, 'KSampler', ['seed', 'steps'])
    const store = useFavoritedWidgetsStore()
    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))
    store.toggleFavorite(sampler, widgetOf(sampler, 'steps'))

    store.reorderFavorites([...store.validFavoritedWidgets].reverse())

    expect(favoriteNames(store)).toEqual(['steps', 'seed'])
    expect(app.rootGraph.extra.favoritedWidgets).toEqual({
      version: 2,
      favorites: [
        { nodeLocatorId: '3', widgetName: 'steps' },
        { nodeLocatorId: '3', widgetName: 'seed' }
      ]
    })
  })

  it('removes a favorite when toggled twice', () => {
    const sampler = addNode(3, 'KSampler', ['seed'])
    const store = useFavoritedWidgetsStore()
    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))

    store.toggleFavorite(sampler, widgetOf(sampler, 'seed'))

    expect(store.isFavorited(sampler, widgetOf(sampler, 'seed'))).toBe(false)
    expect(app.rootGraph.extra.favoritedWidgets).toEqual({
      version: 2,
      favorites: []
    })
  })

  it('favorites a promoted widget by its host identity on every surface', () => {
    const { subgraph, interior } = createPromotingSubgraph()
    const host = addHost(subgraph, 5)
    const store = useFavoritedWidgetsStore()

    store.toggleFavorite(host, widgetOf(host, 'Prompt'))

    expect(app.rootGraph.extra.favoritedWidgets).toEqual({
      version: 2,
      favorites: [{ nodeLocatorId: '5', widgetName: 'Prompt' }]
    })
    expect(store.isFavorited(host, promotedInputWidgets(host)[0])).toBe(true)
    expect(store.isFavorited(interior, widgetOf(interior, 'text'))).toBe(false)
  })

  describe('migrating favorites saved before version 2', () => {
    it('leaves a loaded legacy workflow unmodified and saves it as version 2', () => {
      const sampler = addNode(7, 'KSampler', ['cfg', 'steps'])
      const legacy = { favorites: [{ nodeId: 7, widgetName: 'cfg' }] }
      app.rootGraph.extra.favoritedWidgets = legacy

      const store = useFavoritedWidgetsStore()

      expect(store.isFavorited(sampler, widgetOf(sampler, 'cfg'))).toBe(true)
      expect(app.rootGraph.extra.favoritedWidgets).toBe(legacy)

      const saved = app.rootGraph.serialize()

      expect(saved.extra?.favoritedWidgets).toEqual({
        version: 2,
        favorites: [{ nodeLocatorId: '7', widgetName: 'cfg' }]
      })
      expect(app.rootGraph.extra.favoritedWidgets).toBe(legacy)
      expect(legacy).toEqual({ favorites: [{ nodeId: 7, widgetName: 'cfg' }] })
    })

    it('writes version 2 when a favorite changes on a legacy workflow', () => {
      const sampler = addNode(7, 'KSampler', ['cfg', 'steps'])
      app.rootGraph.extra.favoritedWidgets = {
        favorites: [{ nodeId: 7, widgetName: 'cfg' }]
      }
      const store = useFavoritedWidgetsStore()

      store.toggleFavorite(sampler, widgetOf(sampler, 'steps'))

      expect(app.rootGraph.extra.favoritedWidgets).toEqual({
        version: 2,
        favorites: [
          { nodeLocatorId: '7', widgetName: 'cfg' },
          { nodeLocatorId: '7', widgetName: 'steps' }
        ]
      })
    })

    it('moves a favorite on a promoted interior source to its host input', () => {
      const { subgraph, interior } = createPromotingSubgraph()
      const host = addHost(subgraph, 5)
      app.rootGraph.extra.favoritedWidgets = {
        favorites: [
          { nodeLocatorId: `${subgraph.id}:40`, widgetName: 'text' },
          { nodeLocatorId: `${subgraph.id}:40`, widgetName: 'strength' }
        ]
      }

      const store = useFavoritedWidgetsStore()

      expect(store.validFavoritedWidgets).toEqual([
        { node: host, widget: widgetOf(host, 'Prompt') },
        { node: interior, widget: widgetOf(interior, 'strength') }
      ])
      expect(store.isFavorited(interior, widgetOf(interior, 'text'))).toBe(
        false
      )
      expect(app.rootGraph.serialize().extra?.favoritedWidgets).toEqual({
        version: 2,
        favorites: [
          { nodeLocatorId: '5', widgetName: 'Prompt' },
          { nodeLocatorId: `${subgraph.id}:40`, widgetName: 'strength' }
        ]
      })
    })

    it('drops a favorite whose source is promoted on several hosts', () => {
      const { subgraph } = createPromotingSubgraph()
      addHost(subgraph, 5)
      addHost(subgraph, 6)
      app.rootGraph.extra.favoritedWidgets = {
        favorites: [{ nodeLocatorId: `${subgraph.id}:40`, widgetName: 'text' }]
      }

      const store = useFavoritedWidgetsStore()

      expect(favoriteNames(store)).toEqual([])
      expect(console.warn).toHaveBeenCalledOnce()
    })

    it('keeps a version 2 favorite on an interior widget in place', () => {
      const { subgraph, interior } = createPromotingSubgraph()
      addHost(subgraph, 5)
      app.rootGraph.extra.favoritedWidgets = {
        version: 2,
        favorites: [{ nodeLocatorId: `${subgraph.id}:40`, widgetName: 'text' }]
      }

      const store = useFavoritedWidgetsStore()

      expect(store.isFavorited(interior, widgetOf(interior, 'text'))).toBe(true)
    })
  })
})
