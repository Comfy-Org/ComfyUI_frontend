import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import type { LGraph, LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import {
  LGraphNode,
  LiteGraph,
  SubgraphNode,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { bindMountedNodeSize } from '@/renderer/core/layout/store/mountedNodeSizes'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { useSubgraphStore } from '@/stores/subgraphStore'
import { setCanvasSelection } from '@/utils/__tests__/canvasSelectionTestUtils'

import { useSubgraphOperations } from './useSubgraphOperations'

const captureCanvasState = vi.fn()

vi.mock<unknown>(
  import('@/composables/canvas/useSelectedLiteGraphItems'),
  () => ({
    useSelectedLiteGraphItems: () => ({
      getSelectedNodes: vi.fn(() => []),
    }),
  }),
)

function createSubgraphNode(): SubgraphNode {
  const node = Object.create(SubgraphNode.prototype)
  return node
}

function createRegularNode(): LGraphNode {
  return new LGraphNode('testnode')
}

describe('useSubgraphOperations', () => {
  beforeEach(() => {
    setCanvasSelection([])
    useWorkflowStore().activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: { captureCanvasState },
    })
    vi.mocked(useSubgraphStore().publishSubgraph).mockResolvedValue(undefined)
  })

  it('preserves previews and history when every unpack is refused', () => {
    const firstSubgraphNode = createSubgraphNode()
    const secondSubgraphNode = createSubgraphNode()
    const unpackSubgraph = vi.fn(() => false)
    const revokeSubgraphPreviews = vi
      .spyOn(useNodeOutputStore(), 'revokeSubgraphPreviews')
      .mockImplementation(() => {})
    vi.mocked(useCanvasStore().getCanvas).mockReturnValue(
      fromPartial<LGraphCanvas>({
        graph: fromPartial<LGraph>({ unpackSubgraph }),
        selectedItems: new Set([firstSubgraphNode, secondSubgraphNode]),
      }),
    )

    useSubgraphOperations().unpackSubgraph()

    expect(unpackSubgraph).toHaveBeenCalledWith(firstSubgraphNode, {
      skipMissingNodes: true,
      onceMounted: expect.any(Function),
    })
    expect(unpackSubgraph).toHaveBeenCalledWith(secondSubgraphNode, {
      skipMissingNodes: true,
      onceMounted: expect.any(Function),
    })
    expect(revokeSubgraphPreviews).not.toHaveBeenCalled()
    expect(captureCanvasState).not.toHaveBeenCalled()
    expect(useToast().error).toHaveBeenCalledWith('Error', {
      description: 'Unable to unpack the selected subgraph.',
    })
  })

  it('updates previews and history only for successful unpacks', () => {
    const refusedNode = createSubgraphNode()
    const unpackedNode = createSubgraphNode()
    const unpackSubgraph = vi
      .fn<() => boolean>()
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true)
    const graph = fromPartial<LGraph>({ unpackSubgraph })
    const revokeSubgraphPreviews = vi
      .spyOn(useNodeOutputStore(), 'revokeSubgraphPreviews')
      .mockImplementation(() => {})
    vi.mocked(useCanvasStore().getCanvas).mockReturnValue(
      fromPartial<LGraphCanvas>({
        graph,
        selectedItems: new Set([refusedNode, unpackedNode]),
      }),
    )

    useSubgraphOperations().unpackSubgraph()

    expect(revokeSubgraphPreviews).toHaveBeenCalledOnce()
    expect(revokeSubgraphPreviews).toHaveBeenCalledWith(unpackedNode, graph)
    expect(captureCanvasState).toHaveBeenCalledOnce()
  })

  it.for<{
    name: string
    beforeMount: (right: LGraphNode) => void
    expected: number[][][]
  }>([
    {
      name: 'records the placement corrected after mount in the unpack history entry',
      beforeMount: () => {},
      expected: [
        [
          [0, -45],
          [210, -45],
        ],
      ],
    },
    {
      name: 'keeps a move made before mount out of the unpack history entry',
      beforeMount: (right) => {
        right.pos = [600, 50]
      },
      expected: [
        [
          [0, 50],
          [210, 50],
        ],
      ],
    },
  ])('$name', ({ beforeMount, expected }) => {
    const vueNodesMode = LiteGraph.vueNodesMode
    LiteGraph.vueNodesMode = true
    onTestFinished(() => {
      LiteGraph.vueNodesMode = vueNodesMode
    })
    const subgraph = createTestSubgraph()
    const left = createTestNode(subgraph, [], [], 'left')
    left.pos = [0, 0]
    left.size = [190, 200]
    const right = createTestNode(subgraph, [], [], 'right')
    right.pos = [210, 0]
    right.size = [190, 200]
    const subgraphNode = createTestSubgraphNode(subgraph)
    const graph = subgraph.rootGraph
    graph.add(subgraphNode)
    subgraphNode.pos = [100, 100]
    subgraphNode.size = [200, 100]
    const below = createTestNode(graph)
    below.pos = [210, 285]
    below.size = [190, 100]
    const unpackedNodes = () =>
      graph.nodes.filter(({ title }) => title === 'left' || title === 'right')
    const placement = () => unpackedNodes().map((node) => [...node.pos])
    const history: number[][][] = []
    useWorkflowStore().activeWorkflow = fromPartial<LoadedComfyWorkflow>({
      changeTracker: {
        captureCanvasState: () => {
          history.push(placement())
        },
        squashState: async () => {
          history.splice(-1, 1, placement())
        },
      },
    })
    vi.spyOn(useNodeOutputStore(), 'revokeSubgraphPreviews').mockImplementation(
      () => {},
    )
    vi.mocked(useCanvasStore().getCanvas).mockReturnValue(
      fromPartial<LGraphCanvas>({
        graph,
        selectedItems: new Set([subgraphNode]),
      }),
    )

    useSubgraphOperations().unpackSubgraph()
    const [unpackedLeft, unpackedRight] = unpackedNodes()
    beforeMount(unpackedRight)
    bindMountedNodeSize(graph, unpackedLeft.id, () => {}).report(
      { width: 190, height: 200 },
      false,
    )
    bindMountedNodeSize(graph, unpackedRight.id, () => {}).report(
      { width: 190, height: 260 },
      false,
    )

    expect(history).toEqual(expected)
  })

  it('addSubgraphToLibrary calls publishSubgraph when single SubgraphNode selected', async () => {
    setCanvasSelection([createSubgraphNode()])
    const { addSubgraphToLibrary } = useSubgraphOperations()

    await addSubgraphToLibrary()

    expect(useSubgraphStore().publishSubgraph).toHaveBeenCalledOnce()
  })

  it('addSubgraphToLibrary does not call publishSubgraph when no items selected', async () => {
    setCanvasSelection([])
    const { addSubgraphToLibrary } = useSubgraphOperations()

    await addSubgraphToLibrary()

    expect(useSubgraphStore().publishSubgraph).not.toHaveBeenCalled()
  })

  it('addSubgraphToLibrary does not call publishSubgraph when multiple items selected', async () => {
    setCanvasSelection([createSubgraphNode(), createSubgraphNode()])
    const { addSubgraphToLibrary } = useSubgraphOperations()

    await addSubgraphToLibrary()

    expect(useSubgraphStore().publishSubgraph).not.toHaveBeenCalled()
  })

  it('addSubgraphToLibrary does not call publishSubgraph when selected item is not a SubgraphNode', async () => {
    setCanvasSelection([createRegularNode()])
    const { addSubgraphToLibrary } = useSubgraphOperations()

    await addSubgraphToLibrary()

    expect(useSubgraphStore().publishSubgraph).not.toHaveBeenCalled()
  })
})
