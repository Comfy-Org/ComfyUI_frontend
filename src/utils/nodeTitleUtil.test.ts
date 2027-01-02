import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { LGraphGroup, LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { renameGraphItem } from '@/utils/nodeTitleUtil'

describe('renameGraphItem', () => {
  const setDirty = vi.fn()

  beforeEach(() => {
    useCanvasStore().canvas = fromPartial<LGraphCanvas>({ setDirty })
  })

  it('applies the trimmed title to a node and redraws the canvas', () => {
    const node = new LGraphNode('Original')

    expect(renameGraphItem(node, '  Renamed  ')).toBe(true)
    expect(node.title).toBe('Renamed')
    expect(setDirty).toHaveBeenCalledWith(true, true)
  })

  it('renames a group', () => {
    const group = new LGraphGroup('Original')

    expect(renameGraphItem(group, 'Renamed')).toBe(true)
    expect(group.title).toBe('Renamed')
  })

  it('keeps the subgraph name in sync with a renamed subgraph node', () => {
    const host = createTestSubgraphNode(createTestSubgraph())

    renameGraphItem(host, 'Renamed subgraph')

    expect(host.title).toBe('Renamed subgraph')
    expect(host.subgraph.name).toBe('Renamed subgraph')
  })

  it.for(['', '   ', 'Original', ' Original '])(
    'leaves the title untouched for %j',
    (title) => {
      const node = new LGraphNode('Original')

      expect(renameGraphItem(node, title)).toBe(false)
      expect(node.title).toBe('Original')
      expect(setDirty).not.toHaveBeenCalled()
    },
  )
})
