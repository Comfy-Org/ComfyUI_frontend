import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import { getExecutionIdByNode } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { assert, describe, expect, it, vi } from 'vitest'

import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import '@/scripts/changeTracker'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'

import { useErrorsTabIndicator } from './useErrorsTabIndicator'

vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

function rootId() {
  return toRootGraphId(app.rootGraph.id)
}

function addNode(id: number) {
  const node = new LGraphNode('CheckpointLoaderSimple')
  node.id = toNodeId(id)
  app.rootGraph.add(node)
  return node
}

function missingCheckpointOn(nodeId: string) {
  useMissingModelStore().setMissingModels(rootId(), [
    {
      nodeId,
      nodeType: 'CheckpointLoaderSimple',
      widgetName: 'ckpt_name',
      name: 'missing.safetensors',
      isMissing: true,
      isAssetSupported: false,
    },
  ])
}

function indicatorFor(
  selectedNodes: LGraphNode[],
  currentGraph: LGraph = app.rootGraph,
) {
  return useErrorsTabIndicator({
    hasSelection: selectedNodes.length > 0,
    selectedNodes,
    currentGraph: () => currentGraph,
  })
}

describe('useErrorsTabIndicator', () => {
  it('reports any workflow issue when nothing is selected', () => {
    addNode(1)
    const indicator = indicatorFor([])
    expect(indicator.hasRelevantErrors.value).toBe(false)

    missingCheckpointOn('1')

    expect(indicator.hasRelevantErrors.value).toBe(true)
    expect(indicator.hasBlockingError.value).toBe(false)
  })

  it('ignores issues on nodes outside the selection', () => {
    addNode(1)
    const selected = addNode(2)
    useExecutionErrorStore().recordNodeErrors(rootId(), {
      '1': nodeError(
        [validationError('value_not_in_list', 'ckpt_name')],
        'CheckpointLoaderSimple',
      ),
    })

    expect(indicatorFor([selected]).hasRelevantErrors.value).toBe(false)
  })

  it('reports a blocking validation error on a selected node', () => {
    const selected = addNode(1)
    useExecutionErrorStore().recordNodeErrors(rootId(), {
      '1': nodeError(
        [validationError('value_not_in_list', 'ckpt_name')],
        'CheckpointLoaderSimple',
      ),
    })

    const indicator = indicatorFor([selected])

    expect(indicator.hasRelevantErrors.value).toBe(true)
    expect(indicator.hasBlockingError.value).toBe(true)
  })

  it('takes blocking severity from the graph whose issues it reports', () => {
    addNode(1)
    showGraphOnCanvas(app.rootGraph)
    useExecutionErrorStore().recordNodeErrors(rootId(), {
      '1': nodeError(
        [validationError('value_not_in_list', 'ckpt_name')],
        'CheckpointLoaderSimple',
      ),
    })

    const indicator = indicatorFor([], new LGraph())

    expect({
      hasRelevantErrors: indicator.hasRelevantErrors.value,
      hasBlockingError: indicator.hasBlockingError.value,
    }).toEqual({ hasRelevantErrors: false, hasBlockingError: false })
  })

  it('reports a missing model on a selected node as setup, not blocking', () => {
    const selected = addNode(1)
    missingCheckpointOn('1')

    const indicator = indicatorFor([selected])

    expect(indicator.hasRelevantErrors.value).toBe(true)
    expect(indicator.hasBlockingError.value).toBe(false)
  })

  it.for([
    {
      issue: 'missing node type',
      surface: (nodeId: string) =>
        useMissingNodesErrorStore().setMissingNodeTypes(rootId(), [
          { type: 'UnknownPackNode', nodeId },
        ]),
    },
    {
      issue: 'missing media file',
      surface: (nodeId: string) =>
        useMissingMediaStore().setMissingMedia(rootId(), [
          {
            nodeId,
            nodeType: 'LoadImage',
            widgetName: 'image',
            mediaType: 'image',
            name: 'missing.png',
            isMissing: true,
          },
        ]),
    },
  ])('reports a $issue only when it is on a selected node', ({ surface }) => {
    const selected = addNode(1)
    const unselected = addNode(2)
    surface('1')

    expect(indicatorFor([selected]).hasRelevantErrors.value).toBe(true)
    expect(indicatorFor([unselected]).hasRelevantErrors.value).toBe(false)
  })

  it('reports an error inside a selected subgraph node', () => {
    const subgraph = createTestSubgraph({ rootGraph: app.rootGraph })
    const container = createTestSubgraphNode(subgraph, { id: 5 })
    app.rootGraph.add(container)
    const inner = new LGraphNode('KSampler')
    subgraph.add(inner)
    const sibling = addNode(9)
    useExecutionErrorStore().recordNodeErrors(rootId(), {
      [`5:${inner.id}`]: nodeError(
        [validationError('value_not_in_list', 'sampler_name')],
        'KSampler',
      ),
    })

    expect(indicatorFor([container]).hasRelevantErrors.value).toBe(true)
    expect(indicatorFor([sibling]).hasRelevantErrors.value).toBe(false)
  })

  it.for([
    {
      issue: 'validation error',
      surface: (executionId: string) =>
        useExecutionErrorStore().recordNodeErrors(rootId(), {
          [executionId]: nodeError(
            [validationError('value_not_in_list', 'ckpt_name')],
            'CheckpointLoaderSimple',
          ),
        }),
    },
    {
      issue: 'missing model',
      surface: missingCheckpointOn,
    },
  ])(
    'reports a $issue for a selection inside a subgraph only when it is on that subgraph’s node',
    ({ surface }) => {
      const [viewed, other] = [5, 7].map((containerId) => {
        const subgraph = createTestSubgraph({ rootGraph: app.rootGraph })
        app.rootGraph.add(createTestSubgraphNode(subgraph, { id: containerId }))
        const inner = new LGraphNode('CheckpointLoaderSimple')
        subgraph.add(inner)
        return { subgraph, inner, executionId: `${containerId}:${inner.id}` }
      })

      surface(other.executionId)
      expect(
        indicatorFor([viewed.inner], viewed.subgraph).hasRelevantErrors.value,
      ).toBe(false)

      surface(viewed.executionId)
      expect(
        indicatorFor([viewed.inner], viewed.subgraph).hasRelevantErrors.value,
      ).toBe(true)
    },
  )

  it('treats a node error absorbed by a missing model as setup', () => {
    const selected = addNode(1)
    missingCheckpointOn('1')
    useExecutionErrorStore().recordNodeErrors(rootId(), {
      '1': nodeError(
        [validationError('value_not_in_list', 'ckpt_name')],
        'CheckpointLoaderSimple',
      ),
    })

    expect(indicatorFor([selected]).hasBlockingError.value).toBe(false)
  })

  it('treats a runtime error with an unnormalisable node id as blocking', () => {
    useExecutionErrorStore().recordExecutionError(rootId(), {
      prompt_id: 'abc',
      node_id: 'not::a-node',
      node_type: 'KSampler',
      executed: [],
      exception_message: 'Execution failed',
      exception_type: 'RuntimeError',
      traceback: [],
      timestamp: 0,
    })

    const indicator = indicatorFor([])

    expect(indicator.hasRelevantErrors.value).toBe(true)
    expect(indicator.hasBlockingError.value).toBe(true)
  })

  it('reports a pending error scan on a selected node until it finishes', () => {
    const selected = addNode(1)
    const executionId = getExecutionIdByNode(app.rootGraph, selected)
    assert.exists(executionId, 'Expected an execution id')
    const finishScan = useExecutionErrorStore().beginAddedNodeErrorScan(
      app.rootGraph,
      executionId,
    )
    const indicator = indicatorFor([selected])

    expect(indicator.hasPendingErrorScanSelected.value).toBe(true)

    finishScan()

    expect(indicator.hasPendingErrorScanSelected.value).toBe(false)
  })
})
