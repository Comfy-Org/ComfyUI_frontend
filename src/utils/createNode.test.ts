import {
  createMockLGraph,
  createMockLGraphNode,
} from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import type { LGraphCanvas, LGraphNode } from '@comfyorg/litegraph/litegraph'
import { LiteGraph } from '@comfyorg/litegraph/litegraph'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { getCurrentNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'

import { createNode } from './createNode'

vi.mock(
  import('@/renderer/extensions/vueNodes/composables/useNodeZIndex'),
  () => ({
    useNodeZIndex: () => ({ bringNodeToFront: vi.fn() }),
  }),
)

function canvasRecordingSource() {
  const seen: string[] = []
  const graph = createMockLGraph({
    add: vi.fn((node: LGraphNode) => {
      seen.push(getCurrentNodeAddSource())
      return node
    }),
    change: vi.fn(),
  })
  const canvas = fromPartial<LGraphCanvas>({
    graph,
    graph_mouse: [10, 20],
    selectOnly: false,
  })
  return { canvas, seen }
}

describe('createNode', () => {
  beforeEach(() => {
    vi.spyOn(LiteGraph, 'createNode').mockReturnValue(createMockLGraphNode())
  })

  it('reports the given node-add source while the node is added', async () => {
    const { canvas, seen } = canvasRecordingSource()

    await createNode(canvas, 'LoadImage', 'file_drop_alt')

    expect(seen).toEqual(['file_drop_alt'])
    expect(getCurrentNodeAddSource()).toBe('unknown')
  })

  it('leaves the current source alone when none is given', async () => {
    const { canvas, seen } = canvasRecordingSource()

    await createNode(canvas, 'LoadImage')

    expect(seen).toEqual(['unknown'])
  })
})
