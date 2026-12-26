import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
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

function favoriteNames(store: ReturnType<typeof useFavoritedWidgetsStore>) {
  return store.validFavoritedWidgets.map(({ widget }) => widget.name)
}

describe('useFavoritedWidgetsStore', () => {
  it('persists favorites to workflow.extra in display order', () => {
    const sampler = addNode(3, 'KSampler', ['seed', 'steps'])
    const store = useFavoritedWidgetsStore()

    store.toggleFavorite(sampler, 'steps')
    store.toggleFavorite(sampler, 'seed')

    expect(app.rootGraph.extra.favoritedWidgets).toEqual({
      favorites: [
        { nodeLocatorId: '3', widgetName: 'steps' },
        { nodeLocatorId: '3', widgetName: 'seed' },
      ],
    })
    expect(favoriteNames(store)).toEqual(['steps', 'seed'])
  })

  it('loads the legacy nodeId format from workflow.extra', () => {
    const sampler = addNode(7, 'KSampler', ['cfg'])
    app.rootGraph.extra.favoritedWidgets = {
      favorites: [{ nodeId: 7, widgetName: 'cfg' }],
    }

    const store = useFavoritedWidgetsStore()

    expect(store.isFavorited(sampler, 'cfg')).toBe(true)
  })

  it('skips malformed stored entries and keeps the valid ones', () => {
    const loader = addNode(2, 'Loader', ['ckpt_name'])
    app.rootGraph.extra.favoritedWidgets = {
      favorites: [
        { nodeLocatorId: 'not a locator', widgetName: 'seed' },
        { nodeLocatorId: '2', widgetName: '' },
        'garbage',
        { nodeLocatorId: '2', widgetName: 'ckpt_name' },
      ],
    }

    const store = useFavoritedWidgetsStore()

    expect(store.isFavorited(loader, 'ckpt_name')).toBe(true)
    expect(favoriteNames(store)).toEqual(['ckpt_name'])
  })

  it('leaves favorites of deleted nodes out of the valid list', () => {
    addNode(2, 'Loader', ['ckpt_name'])
    app.rootGraph.extra.favoritedWidgets = {
      favorites: [
        { nodeLocatorId: '9', widgetName: 'seed' },
        { nodeLocatorId: '2', widgetName: 'ckpt_name' },
      ],
    }

    const store = useFavoritedWidgetsStore()

    expect(favoriteNames(store)).toEqual(['ckpt_name'])
  })

  it('persists a reordered list', () => {
    const sampler = addNode(3, 'KSampler', ['seed', 'steps'])
    const store = useFavoritedWidgetsStore()
    store.toggleFavorite(sampler, 'seed')
    store.toggleFavorite(sampler, 'steps')

    store.reorderFavorites([...store.validFavoritedWidgets].reverse())

    expect(favoriteNames(store)).toEqual(['steps', 'seed'])
    expect(app.rootGraph.extra.favoritedWidgets).toEqual({
      favorites: [
        { nodeLocatorId: '3', widgetName: 'steps' },
        { nodeLocatorId: '3', widgetName: 'seed' },
      ],
    })
  })

  it('removes a favorite when toggled twice', () => {
    const sampler = addNode(3, 'KSampler', ['seed'])
    const store = useFavoritedWidgetsStore()
    store.toggleFavorite(sampler, 'seed')

    store.toggleFavorite(sampler, 'seed')

    expect(store.isFavorited(sampler, 'seed')).toBe(false)
    expect(app.rootGraph.extra.favoritedWidgets).toEqual({ favorites: [] })
  })
})
