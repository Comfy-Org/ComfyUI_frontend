import { beforeEach, describe, expect, it, vi } from 'vitest'

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'

import { useWidgetPreviewStore } from './widgetPreviewStore'
import { useWidgetValueStore } from './widgetValueStore'

const graph = '4b2f1a9e-7c3d-4e5f-8a6b-1c2d3e4f5a6b'
const otherGraph = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a'

describe('widgetPreviewStore', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
  })

  function publishAll() {
    const store = useWidgetPreviewStore()
    const ids = {
      removed: widgetId(graph, toNodeId(1), 'mask'),
      sibling: widgetId(graph, toNodeId(2), 'mask'),
      sameIdElsewhere: widgetId(otherGraph, toNodeId(1), 'mask'),
    }
    for (const [name, id] of Object.entries(ids))
      store.setImageUrl(id, `blob:${name}`)
    return { store, ids }
  }

  it('releases only a removed node’s images when its widgets are cleared', () => {
    const { store, ids } = publishAll()

    useWidgetValueStore().clearNode(graph, toNodeId(1))

    expect(store.getImageUrl(ids.removed)).toBeUndefined()
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:removed')
    expect(store.getImageUrl(ids.sibling)).toBe('blob:sibling')
    expect(store.getImageUrl(ids.sameIdElsewhere)).toBe('blob:sameIdElsewhere')
  })

  it('releases every image of a cleared graph and keeps other graphs’', () => {
    const { store, ids } = publishAll()

    useWidgetValueStore().clearGraph(graph)

    expect(store.getImageUrl(ids.removed)).toBeUndefined()
    expect(store.getImageUrl(ids.sibling)).toBeUndefined()
    expect(store.getImageUrl(ids.sameIdElsewhere)).toBe('blob:sameIdElsewhere')
  })
})
