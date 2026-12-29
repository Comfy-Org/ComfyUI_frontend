import type { NodeProgressState } from '@comfyorg/api-client/executionTypes'
import {
  createNodeExecutionId,
  createNodeLocatorId,
} from '@comfyorg/graph-model/nodeIdentification'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import { useSettingStore } from '@/platform/settings/settingStore'
import type {
  ComfyWorkflow,
  LoadedComfyWorkflow,
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import '@/scripts/changeTracker'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'
import { defaultGraph } from '@/scripts/defaultGraph'
import { useDialogStore } from '@/stores/dialogStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { MAX_PROGRESS_JOBS, useExecutionStore } from '@/stores/executionStore'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'
import { executionIdToNodeLocatorId } from '@/utils/graphTraversalUtil'

const apiEvents: EventTarget = api

const defaultWorkflowExecutionIntent = {
  trigger_source: 'unknown',
} as const

vi.mock(import('@/composables/useAppMode'))

import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import { createMockLGraphNode } from '@/utils/__tests__/litegraphTestUtils'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
}))

vi.mock(import('@comfyorg/telemetry'))

// Remove any previous global types
declare global {
  interface Window {}
}

vi.mock(import('@/scripts/api'))

beforeEach(() => {
  api.clientId = 'test-client'
})

// Mock the app import with proper implementation
vi.mock<unknown>(import('@/scripts/app'), () => {
  const rootGraph = {
    getNodeById: vi.fn(),
    nodes: [], // Add nodes array for workflowStore iteration
  }
  return {
    app: {
      rootGraph,
      rootGraphOrUndefined: rootGraph,
      revokePreviews: vi.fn(),
      nodePreviewImages: {},
    },
  }
})

beforeEach(() => {
  useWorkflowStore().activeWorkflow = null
  Object.assign(useWorkflowStore(), { openWorkflows: [] })
  vi.mocked(useWorkflowStore().isOpen).mockImplementation((workflow) =>
    useWorkflowStore().openWorkflows.some(
      (open) => open.path === workflow.path,
    ),
  )
  vi.mocked(useWorkflowStore().getWorkflowByPath).mockImplementation(
    (path) =>
      useWorkflowStore().openWorkflows.find((open) => open.path === path) ??
      null,
  )
})

function createQueuedWorkflow(path: string = 'workflows/test.json') {
  return fromPartial<LoadedComfyWorkflow>({
    activeState: { id: 'workflow-id' },
    initialState: { id: 'workflow-id' },
    path,
  })
}

function createPromptNode(title: string, classType: string) {
  return {
    inputs: {},
    class_type: classType,
    _meta: {
      title,
    },
  }
}

const TEST_SUBGRAPH_UUID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890'

function createTestSubgraph(...nodeIds: number[]) {
  const nodes = nodeIds.map((id) => createMockLGraphNode({ id: toNodeId(id) }))
  return {
    id: TEST_SUBGRAPH_UUID,
    nodes,
    getNodeById: (id: string) => nodes.find((node) => node.id === id) ?? null,
  }
}

describe('useExecutionStore - NodeLocatorId conversions', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    // Reset mock implementations

    store = useExecutionStore()
  })

  describe('executionIdToNodeLocatorId', () => {
    it('should convert execution ID to NodeLocatorId', () => {
      // Mock subgraph structure
      const mockSubgraph = createTestSubgraph(456)

      const mockNode = createMockLGraphNode({
        id: 123,
        isSubgraphNode: () => true,
        subgraph: mockSubgraph,
      })
      // Mock app.rootGraph.getNodeById to return the mock node
      vi.mocked(app.rootGraph.getNodeById).mockReturnValue(mockNode)

      const result = executionIdToNodeLocatorId(app.rootGraph, '123:456')

      expect(result).toBe('a1b2c3d4-e5f6-7890-abcd-ef1234567890:456')
    })

    it('should convert simple node ID to NodeLocatorId', () => {
      const result = executionIdToNodeLocatorId(app.rootGraph, '123')

      // For simple node IDs, it should return the ID as-is
      expect(result).toBe('123')
    })

    it('should handle numeric node IDs', () => {
      const result = executionIdToNodeLocatorId(app.rootGraph, 123)

      // For numeric IDs, it should convert to string and return as-is
      expect(result).toBe('123')
    })

    it('should handle IDs before the root graph is initialized', () => {
      expect(executionIdToNodeLocatorId(undefined, '123')).toBe('123')
      expect(executionIdToNodeLocatorId(undefined, '123:456')).toBeUndefined()
    })

    it('should return undefined when conversion fails', () => {
      // Mock app.rootGraph.getNodeById to return null (node not found)
      vi.mocked(app.rootGraph.getNodeById).mockReturnValue(null)

      expect(executionIdToNodeLocatorId(app.rootGraph, '999:456')).toBe(
        undefined,
      )
    })
  })

  describe('nodeLocatorIdToExecutionId', () => {
    it('should convert NodeLocatorId to execution ID', () => {
      const locatorId = createNodeLocatorId(
        'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        toNodeId(456),
      )
      const mockExecutionId = createNodeExecutionId([
        toNodeId(123),
        toNodeId(456),
      ])
      vi.mocked(
        useWorkflowStore().nodeLocatorIdToNodeExecutionId,
      ).mockReturnValue(mockExecutionId)

      const result = store.nodeLocatorIdToExecutionId(locatorId)

      expect(
        useWorkflowStore().nodeLocatorIdToNodeExecutionId,
      ).toHaveBeenCalledWith(locatorId)
      expect(result).toBe(mockExecutionId)
    })

    it('should return null when conversion fails', () => {
      const locatorId = createNodeLocatorId(
        'unknown-subgraph-id',
        toNodeId(456),
      )
      vi.mocked(
        useWorkflowStore().nodeLocatorIdToNodeExecutionId,
      ).mockReturnValue(null)

      const result = store.nodeLocatorIdToExecutionId(locatorId)

      expect(result).toBeNull()
    })
  })
})

describe('useExecutionStore - nodeLocationProgressStates caching', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    store = useExecutionStore()
  })

  it('should resolve execution IDs to locator IDs for subgraph nodes', () => {
    const mockSubgraph = createTestSubgraph(456)
    const mockNode = createMockLGraphNode({
      id: 123,
      isSubgraphNode: () => true,
      subgraph: mockSubgraph,
    })
    vi.mocked(app.rootGraph.getNodeById).mockReturnValue(mockNode)

    store.nodeProgressStates = {
      node1: {
        display_node_id: '123:456',
        state: 'running',
        value: 50,
        max: 100,
        prompt_id: 'test',
        node_id: 'node1',
      },
    }

    const result = store.nodeLocationProgressStates

    expect(result[createNodeLocatorId(null, toNodeId(123))]).toBeDefined()
    expect(
      result[
        createNodeLocatorId(
          'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
          toNodeId(456),
        )
      ],
    ).toBeDefined()
  })

  it('should not re-traverse graph for same execution IDs across progress updates', () => {
    const mockSubgraph = createTestSubgraph(456)
    const mockNode = createMockLGraphNode({
      id: 123,
      isSubgraphNode: () => true,
      subgraph: mockSubgraph,
    })
    vi.mocked(app.rootGraph.getNodeById).mockReturnValue(mockNode)

    store.nodeProgressStates = {
      node1: {
        display_node_id: '123:456',
        state: 'running',
        value: 50,
        max: 100,
        prompt_id: 'test',
        node_id: 'node1',
      },
    }

    // First evaluation triggers graph traversal
    expect(
      store.nodeLocationProgressStates[
        createNodeLocatorId(null, toNodeId(123))
      ],
    ).toBeDefined()
    const callCountAfterFirst = vi.mocked(app.rootGraph.getNodeById).mock.calls
      .length

    // Second update with same execution IDs but different progress
    store.nodeProgressStates = {
      node1: {
        display_node_id: '123:456',
        state: 'running',
        value: 75,
        max: 100,
        prompt_id: 'test',
        node_id: 'node1',
      },
    }

    expect(
      store.nodeLocationProgressStates[
        createNodeLocatorId(null, toNodeId(123))
      ],
    ).toBeDefined()

    // getNodeById should NOT be called again for the same execution ID
    expect(vi.mocked(app.rootGraph.getNodeById).mock.calls.length).toBe(
      callCountAfterFirst,
    )
  })

  it('should correctly resolve multiple sibling nodes in the same subgraph', () => {
    const mockSubgraph = createTestSubgraph(456, 789)
    const mockNode = createMockLGraphNode({
      id: 123,
      isSubgraphNode: () => true,
      subgraph: mockSubgraph,
    })
    vi.mocked(app.rootGraph.getNodeById).mockReturnValue(mockNode)

    // Two sibling nodes in the same subgraph
    store.nodeProgressStates = {
      node1: {
        display_node_id: '123:456',
        state: 'running',
        value: 50,
        max: 100,
        prompt_id: 'test',
        node_id: 'node1',
      },
      node2: {
        display_node_id: '123:789',
        state: 'running',
        value: 30,
        max: 100,
        prompt_id: 'test',
        node_id: 'node2',
      },
    }

    const result = store.nodeLocationProgressStates

    // Both sibling nodes should be resolved with the correct subgraph UUID
    expect(
      result[
        createNodeLocatorId(
          'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
          toNodeId(456),
        )
      ],
    ).toBeDefined()
    expect(
      result[
        createNodeLocatorId(
          'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
          toNodeId(789),
        )
      ],
    ).toBeDefined()

    // The shared parent "123" should also have a merged state
    expect(result[createNodeLocatorId(null, toNodeId(123))]).toBeDefined()
    expect(result[createNodeLocatorId(null, toNodeId(123))].state).toBe(
      'running',
    )
  })
})

describe('useExecutionStore - nodeProgressStatesByJob eviction', () => {
  let store: ReturnType<typeof useExecutionStore>

  function makeProgressNodes(
    nodeId: string,
    jobId: string,
  ): Record<string, NodeProgressState> {
    return {
      [nodeId]: {
        value: 5,
        max: 10,
        state: 'running',
        node_id: nodeId,
        prompt_id: jobId,
        display_node_id: nodeId,
      },
    }
  }

  function fireProgressState(
    jobId: string,
    nodes: Record<string, NodeProgressState>,
  ) {
    api.dispatchCustomEvent('progress_state', { nodes, prompt_id: jobId })
    vi.advanceTimersToNextFrame()
  }

  beforeEach(() => {
    store = useExecutionStore()
    store.bindExecutionEvents()
  })

  it('should retain entries below the limit', () => {
    for (let i = 0; i < 5; i++) {
      fireProgressState(`job-${i}`, makeProgressNodes(`${i}`, `job-${i}`))
    }

    expect(Object.keys(store.nodeProgressStatesByJob)).toHaveLength(5)
  })

  it('should evict oldest entries when exceeding MAX_PROGRESS_JOBS', () => {
    for (let i = 0; i < MAX_PROGRESS_JOBS + 10; i++) {
      fireProgressState(`job-${i}`, makeProgressNodes(`${i}`, `job-${i}`))
    }

    const keys = Object.keys(store.nodeProgressStatesByJob)
    expect(keys).toHaveLength(MAX_PROGRESS_JOBS)
    // Oldest jobs (0-9) should be evicted; newest should remain
    expect(keys).not.toContain('job-0')
    expect(keys).not.toContain('job-9')
    expect(keys).toContain(`job-${MAX_PROGRESS_JOBS + 9}`)
    expect(keys).toContain(`job-${MAX_PROGRESS_JOBS}`)
  })

  it('should keep the most recently added job after eviction', () => {
    for (let i = 0; i < MAX_PROGRESS_JOBS + 1; i++) {
      fireProgressState(`job-${i}`, makeProgressNodes(`${i}`, `job-${i}`))
    }

    const lastJobId = `job-${MAX_PROGRESS_JOBS}`
    expect(store.nodeProgressStatesByJob).toHaveProperty(lastJobId)
  })

  it('should not evict when updating an existing job', () => {
    for (let i = 0; i < MAX_PROGRESS_JOBS; i++) {
      fireProgressState(`job-${i}`, makeProgressNodes(`${i}`, `job-${i}`))
    }
    expect(Object.keys(store.nodeProgressStatesByJob)).toHaveLength(
      MAX_PROGRESS_JOBS,
    )

    // Update an existing job — should not trigger eviction
    fireProgressState('job-0', makeProgressNodes('0', 'job-0'))
    expect(Object.keys(store.nodeProgressStatesByJob)).toHaveLength(
      MAX_PROGRESS_JOBS,
    )
    expect(store.nodeProgressStatesByJob).toHaveProperty('job-0')
  })
})

describe('useExecutionStore - reconcileInitializingJobs', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    store = useExecutionStore()
  })

  it('should remove job IDs not present in pending jobs', () => {
    store.initializingJobIds = new Set(['job-1', 'job-2', 'job-3'])

    store.reconcileInitializingJobs(new Set(['job-1']))

    expect(store.initializingJobIds).toEqual(new Set(['job-1']))
  })

  it('should be a no-op when all initializing IDs are pending', () => {
    store.initializingJobIds = new Set(['job-1', 'job-2'])

    store.reconcileInitializingJobs(new Set(['job-1', 'job-2', 'job-3']))

    expect(store.initializingJobIds).toEqual(new Set(['job-1', 'job-2']))
  })

  it('should be a no-op when there are no initializing jobs', () => {
    store.initializingJobIds = new Set()

    store.reconcileInitializingJobs(new Set(['job-1']))

    expect(store.initializingJobIds).toEqual(new Set())
  })

  it('marks a pending job as initializing when it is waiting for a machine', async () => {
    vi.mocked(api.getJobDetail).mockResolvedValue({
      id: 'job-9',
      status: 'pending',
      create_time: 0,
      queue_reason: 'capacity',
    })

    store.reconcileInitializingJobs(new Set(['job-9']))

    await vi.waitFor(() =>
      expect(store.initializingJobIds.has('job-9')).toBe(true),
    )
  })

  it('should clear all initializing IDs when no pending jobs exist', () => {
    store.initializingJobIds = new Set(['job-1', 'job-2'])

    store.reconcileInitializingJobs(new Set())

    expect(store.initializingJobIds).toEqual(new Set())
  })
})

describe('useExecutionStore - workflowStatus', () => {
  const graphAId = '11111111-1111-4111-8111-111111111111'
  const graphBId = '22222222-2222-4222-8222-222222222222'

  let store: ReturnType<typeof useExecutionStore>
  type Workflow = Parameters<typeof store.storeJob>[0]['workflow']
  const makeWorkflow = (path: string, graphId: string): Workflow =>
    ({
      path,
      filename: path.split('/').pop(),
      activeState: { id: graphId },
      initialState: { id: graphId },
    }) as Workflow
  const workflowA = makeWorkflow('/workflows/a.json', graphAId)
  const workflowB = makeWorkflow('/workflows/b.json', graphBId)

  function fireExecutionStart(jobId: string) {
    apiEvents.dispatchEvent(
      new CustomEvent('execution_start', { detail: { prompt_id: jobId } }),
    )
  }

  function fireExecutionSuccess(jobId: string) {
    apiEvents.dispatchEvent(
      new CustomEvent('execution_success', { detail: { prompt_id: jobId } }),
    )
  }

  function fireExecutionError(jobId: string) {
    apiEvents.dispatchEvent(
      new CustomEvent('execution_error', {
        detail: {
          prompt_id: jobId,
          node_id: '1',
          node_type: 'TestNode',
          exception_message: 'fail',
          exception_type: 'Error',
          traceback: [],
        },
      }),
    )
  }

  function fireExecutionInterrupted(jobId: string) {
    apiEvents.dispatchEvent(
      new CustomEvent('execution_interrupted', {
        detail: { prompt_id: jobId },
      }),
    )
  }

  function callStoreJob(jobId: string, workflow: Workflow) {
    const graphId = workflow.activeState?.id ?? workflow.initialState?.id
    if (!graphId) throw new Error('workflow graph ID missing')
    store.registerJobWorkflowIdMapping(jobId, graphId)
    store.storeJob({
      nodes: ['1'],
      id: jobId,
      promptOutput: { '1': createPromptNode('Node', 'TestNode') },
      startTime: 42,
      submissionAcceptedAt: 62,
      workflow,
      mode: 'graph',
    })
  }

  beforeEach(() => {
    Object.assign(useWorkflowStore(), { openWorkflows: [workflowA, workflowB] })
    store = useExecutionStore()
    store.bindExecutionEvents()
  })

  it('tracks execution_error with the resolved catalog id', () => {
    callStoreJob('job-1', workflowA)
    apiEvents.dispatchEvent(
      new CustomEvent('execution_error', {
        detail: {
          prompt_id: 'job-1',
          node_id: '3',
          node_type: 'KSampler',
          exception_message: 'CUDA out of memory. Tried to allocate 2.00 GiB',
          exception_type: 'torch.OutOfMemoryError',
          traceback: [],
        },
      }),
    )

    expect(useTelemetry()?.trackExecutionError).toHaveBeenCalledWith({
      jobId: 'job-1',
      nodeId: '3',
      nodeType: 'KSampler',
      error: 'CUDA out of memory. Tried to allocate 2.00 GiB',
      exceptionType: 'torch.OutOfMemoryError',
      catalogId: 'out_of_memory',
      is_template: false,
      is_app: false,
      is_app_mode: false,
    })
  })

  it('tracks unmatched execution_error as execution_failed', () => {
    callStoreJob('job-1', workflowA)
    fireExecutionError('job-1')

    expect(useTelemetry()?.trackExecutionError).toHaveBeenCalledWith(
      expect.objectContaining({
        exceptionType: 'Error',
        catalogId: 'execution_failed',
      }),
    )
  })

  it('sets running on execution_start when storeJob already ran', () => {
    callStoreJob('job-1', workflowA)
    fireExecutionStart('job-1')

    expect(useTelemetry()?.trackExecutionOutcome).not.toHaveBeenCalled()
    expect(store.getWorkflowStatus(workflowA)).toBe('running')
  })

  it('flushes running status when storeJob arrives after WS', () => {
    fireExecutionStart('job-1')
    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()

    callStoreJob('job-1', workflowA)
    expect(store.getWorkflowStatus(workflowA)).toBe('running')
  })

  it('flushes terminal completed when WS finishes before storeJob', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(92)

    try {
      fireExecutionStart('job-1')
      now.mockReturnValue(142)
      fireExecutionSuccess('job-1')

      callStoreJob('job-1', workflowA)
      expect(
        useTelemetry()?.trackExecutionOutcome,
      ).toHaveBeenCalledExactlyOnceWith({
        startTime: 42,
        ...defaultWorkflowExecutionIntent,
        submissionAcceptedAt: 62,
        executionStartedAt: 92,
        endTime: 142,
        success: true,
        failureReason: '',
      })
      expect(store.getWorkflowStatus(workflowA)).toBe('completed')
      expect(store.queuedJobs['job-1']).toBeUndefined()
    } finally {
      now.mockRestore()
    }
  })

  it('flushes terminal failed when WS errors before storeJob', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(82)

    try {
      fireExecutionError('job-1')

      callStoreJob('job-1', workflowA)
      expect(
        useTelemetry()?.trackExecutionOutcome,
      ).toHaveBeenCalledExactlyOnceWith({
        startTime: 42,
        ...defaultWorkflowExecutionIntent,
        submissionAcceptedAt: 62,
        endTime: 82,
        success: false,
        failureReason: 'execution_failed',
      })
      expect(store.getWorkflowStatus(workflowA)).toBe('failed')
    } finally {
      now.mockRestore()
    }
  })

  it('drops pending status on interrupt before storeJob', () => {
    fireExecutionStart('job-1')
    fireExecutionInterrupted('job-1')

    callStoreJob('job-1', workflowA)
    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()
  })

  it('tracks every stage when execution succeeds', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(92)

    try {
      callStoreJob('job-1', workflowA)
      fireExecutionStart('job-1')
      now.mockReturnValue(142)
      fireExecutionSuccess('job-1')

      expect(
        useTelemetry()?.trackExecutionOutcome,
      ).toHaveBeenCalledExactlyOnceWith({
        startTime: 42,
        ...defaultWorkflowExecutionIntent,
        submissionAcceptedAt: 62,
        executionStartedAt: 92,
        endTime: 142,
        success: true,
        failureReason: '',
      })
      expect(store.getWorkflowStatus(workflowA)).toBe('completed')
    } finally {
      now.mockRestore()
    }
  })

  it('tracks a workflow outcome only once for duplicate terminal events', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(92)

    try {
      callStoreJob('job-1', workflowA)
      fireExecutionStart('job-1')
      now.mockReturnValue(142)
      fireExecutionSuccess('job-1')
      fireExecutionSuccess('job-1')

      expect(useTelemetry()?.trackExecutionOutcome).toHaveBeenCalledOnce()
    } finally {
      now.mockRestore()
    }
  })

  it('keeps timing metadata until success after executing clears', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(92)

    try {
      callStoreJob('job-1', workflowA)
      fireExecutionStart('job-1')
      api.dispatchCustomEvent('executing', null)
      now.mockReturnValue(142)
      fireExecutionSuccess('job-1')

      expect(
        useTelemetry()?.trackExecutionOutcome,
      ).toHaveBeenCalledExactlyOnceWith({
        startTime: 42,
        ...defaultWorkflowExecutionIntent,
        submissionAcceptedAt: 62,
        executionStartedAt: 92,
        endTime: 142,
        success: true,
        failureReason: '',
      })
    } finally {
      now.mockRestore()
    }
  })

  it('tracks completion with the workflow context captured for the job', () => {
    const workflowContext = {
      workflow_type: 'custom',
      view_mode: 'graph',
      execution_scope: 'partial',
      total_node_count: 42,
      executable_node_count: 12,
      custom_node_count: 3,
      api_node_count: 1,
      subgraph_count: 2,
    } as const

    store.storeJob({
      nodes: ['1'],
      id: 'job-1',
      promptOutput: { '1': createPromptNode('Node', 'TestNode') },
      startTime: 42,
      workflow: workflowA,
      mode: 'graph',
      workflowContext,
      workflowExecutionIntent: {
        trigger_source: 'button',
      },
    })
    fireExecutionSuccess('job-1')

    expect(useTelemetry()?.trackExecutionOutcome).toHaveBeenCalledWith(
      expect.objectContaining({
        startTime: 42,
        success: true,
        failureReason: '',
        trigger_source: 'button',
        workflowContext,
      }),
    )
  })

  it('tracks the execution stage when execution fails', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(92)

    try {
      callStoreJob('job-1', workflowA)
      fireExecutionStart('job-1')
      now.mockReturnValue(142)
      fireExecutionError('job-1')

      expect(
        useTelemetry()?.trackExecutionOutcome,
      ).toHaveBeenCalledExactlyOnceWith({
        startTime: 42,
        ...defaultWorkflowExecutionIntent,
        submissionAcceptedAt: 62,
        executionStartedAt: 92,
        endTime: 142,
        success: false,
        failureReason: 'execution_failed',
      })
      expect(store.getWorkflowStatus(workflowA)).toBe('failed')
    } finally {
      now.mockRestore()
    }
  })

  it('tracks an interrupted execution without showing a failed badge', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(92)

    try {
      callStoreJob('job-1', workflowA)
      fireExecutionStart('job-1')
      now.mockReturnValue(142)
      fireExecutionInterrupted('job-1')

      expect(
        useTelemetry()?.trackExecutionOutcome,
      ).toHaveBeenCalledExactlyOnceWith({
        startTime: 42,
        ...defaultWorkflowExecutionIntent,
        submissionAcceptedAt: 62,
        executionStartedAt: 92,
        endTime: 142,
        success: false,
        failureReason: 'execution_interrupted',
      })
      expect(store.getWorkflowStatus(workflowA)).toBeUndefined()
    } finally {
      now.mockRestore()
    }
  })

  it('evicts the oldest pending status once the buffer cap is exceeded', () => {
    // Each start with no matching storeJob buffers a 'running' status. One
    // past the cap evicts the oldest so the buffer can't grow unbounded.
    for (let i = 0; i <= MAX_PROGRESS_JOBS; i++) fireExecutionStart(`job-${i}`)

    callStoreJob('job-0', workflowA)
    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()

    callStoreJob(`job-${MAX_PROGRESS_JOBS}`, workflowB)
    expect(store.getWorkflowStatus(workflowB)).toBe('running')
  })

  it('overwrites stale terminal with running on re-queue', () => {
    callStoreJob('job-1', workflowA)
    fireExecutionStart('job-1')
    fireExecutionSuccess('job-1')
    expect(store.getWorkflowStatus(workflowA)).toBe('completed')

    // Re-queue the same workflow under a fresh jobId.
    callStoreJob('job-2', workflowA)
    fireExecutionStart('job-2')
    expect(store.getWorkflowStatus(workflowA)).toBe('running')
  })

  it('ignores status events for unknown prompt ids', () => {
    fireExecutionSuccess('unknown-job')
    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()
    expect(store.getWorkflowStatus(workflowB)).toBeUndefined()
  })

  it('prunes only closed workflows, leaving open ones intact', async () => {
    callStoreJob('job-a', workflowA)
    callStoreJob('job-b', workflowB)
    fireExecutionSuccess('job-a')
    fireExecutionSuccess('job-b')

    Object.assign(useWorkflowStore(), { openWorkflows: [workflowB] })
    await nextTick()

    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()
    expect(store.getWorkflowStatus(workflowB)).toBe('completed')
  })

  it('ignores terminal events for a workflow closed mid-run', async () => {
    callStoreJob('job-a', workflowA)
    fireExecutionStart('job-a')
    expect(store.getWorkflowStatus(workflowA)).toBe('running')

    // Close the tab while the job is still running.
    Object.assign(useWorkflowStore(), { openWorkflows: [workflowB] })
    await nextTick()
    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()

    // A late success must not resurrect an entry for the closed workflow.
    fireExecutionSuccess('job-a')
    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()
  })

  it('tracks service-level failures without writing failed', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(92)

    try {
      callStoreJob('job-1', workflowA)
      fireExecutionStart('job-1')
      expect(store.getWorkflowStatus(workflowA)).toBe('running')

      now.mockReturnValue(142)
      apiEvents.dispatchEvent(
        new CustomEvent('execution_error', {
          detail: {
            prompt_id: 'job-1',
            node_id: '',
            node_type: '',
            exception_message: 'Job has stagnated',
            exception_type: 'StagnationError',
            traceback: [],
          },
        }),
      )

      expect(
        useTelemetry()?.trackExecutionOutcome,
      ).toHaveBeenCalledExactlyOnceWith({
        startTime: 42,
        ...defaultWorkflowExecutionIntent,
        submissionAcceptedAt: 62,
        executionStartedAt: 92,
        endTime: 142,
        success: false,
        failureReason: 'execution_failed',
      })
      expect(store.getWorkflowStatus(workflowA)).toBe('running')
    } finally {
      now.mockRestore()
    }
  })

  it('clears running when an account precondition error ends the run', () => {
    callStoreJob('job-1', workflowA)
    fireExecutionStart('job-1')
    expect(store.getWorkflowStatus(workflowA)).toBe('running')

    apiEvents.dispatchEvent(
      new CustomEvent('execution_error', {
        detail: {
          prompt_id: 'job-1',
          node_id: '1',
          node_type: 'TestNode',
          exception_message:
            'Payment Required: Please add credits to your account to use this node.',
          exception_type: 'InsufficientFundsError',
          traceback: [],
        },
      }),
    )

    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()
  })

  it('drops pending failed when service-level error fires before storeJob', () => {
    apiEvents.dispatchEvent(
      new CustomEvent('execution_error', {
        detail: {
          prompt_id: 'job-1',
          node_id: '',
          node_type: '',
          exception_message: 'Job has stagnated',
          exception_type: 'StagnationError',
          traceback: [],
        },
      }),
    )

    callStoreJob('job-1', workflowA)
    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()
  })

  it('clears workflowStatus on unbindExecutionEvents', () => {
    callStoreJob('job-1', workflowA)
    fireExecutionStart('job-1')
    fireExecutionSuccess('job-1')
    expect(store.getWorkflowStatus(workflowA)).toBe('completed')

    store.unbindExecutionEvents()
    expect(store.getWorkflowStatus(workflowA)).toBeUndefined()
  })
})

describe('useExecutionStore - background workflow error routing', () => {
  const graphAId = '11111111-1111-4111-8111-111111111111'
  const graphBId = '22222222-2222-4222-8222-222222222222'
  const graphCId = '33333333-3333-4333-8333-333333333333'
  const graphDId = '44444444-4444-4444-8444-444444444444'
  const graphEId = '55555555-5555-4555-8555-555555555555'
  const graphFId = '66666666-6666-4666-8666-666666666666'

  let store: ReturnType<typeof useExecutionStore>
  let errorStore: ReturnType<typeof useExecutionErrorStore>

  type Workflow = Parameters<typeof store.storeJob>[0]['workflow']
  const makeWorkflow = (
    path: string,
    activeId?: string,
    initialId = activeId,
    graph?: LGraph,
  ): Workflow =>
    ({
      path,
      filename: path.split('/').pop(),
      graph: graph ?? null,
      ...(activeId && { activeState: { id: activeId } }),
      ...(initialId && { initialState: { id: initialId } }),
    }) as Workflow

  function liveGraph(id: string): LGraph {
    const graph = new LGraph()
    graph.id = id
    return graph
  }

  const executionErrorOf = (graphId: string) =>
    errorStore.executionErrorFor(toRootGraphId(graphId))
  const promptErrorOf = (graphId: string) =>
    errorStore.promptErrorFor(toRootGraphId(graphId))
  const nodeErrorIdsOf = (graphId: string) =>
    Object.keys(errorStore.nodeErrorsFor(toRootGraphId(graphId)) ?? {})

  const workflowA = makeWorkflow('/workflows/a.json', graphAId)
  const workflowB = makeWorkflow('/workflows/b.json', graphBId)

  function callStoreJob(jobId: string, workflow: Workflow) {
    store.storeJob({
      nodes: ['1'],
      id: jobId,
      promptOutput: { '1': createPromptNode('Node', 'TestNode') },
      startTime: 42,
      submissionAcceptedAt: 62,
      workflow,
      mode: 'graph',
    })
  }

  function fireExecutionError(
    jobId: string,
    detail: Record<string, unknown> = {},
  ) {
    apiEvents.dispatchEvent(
      new CustomEvent('execution_error', {
        detail: {
          prompt_id: jobId,
          node_id: '1',
          node_type: 'TestNode',
          exception_message: 'boom',
          exception_type: 'RuntimeError',
          traceback: [],
          ...detail,
        },
      }),
    )
  }

  function fireExecutionStart(jobId: string) {
    apiEvents.dispatchEvent(
      new CustomEvent('execution_start', { detail: { prompt_id: jobId } }),
    )
  }

  function fireOutputsSkipped(jobId: string, nodeId: string) {
    apiEvents.dispatchEvent(
      new CustomEvent('prompt_outputs_skipped', {
        detail: {
          prompt_id: jobId,
          node_errors: {
            [nodeId]: nodeError(
              [validationError('required_input_missing', 'images')],
              'SaveImage',
            ),
          },
        },
      }),
    )
  }

  const cloudValidationMessage = JSON.stringify({
    error: { type: 'prompt_outputs_failed_validation', message: 'invalid' },
    node_errors: {
      '1': {
        errors: [
          {
            type: 'value_bigger_than_max',
            message: 'Value 200 bigger than max of 100',
            details: 'steps',
            extra_info: { input_name: 'steps' },
          },
        ],
        dependent_outputs: [],
        class_type: 'KSampler',
      },
    },
  })

  let visibleGraph: LGraph

  beforeEach(() => {
    visibleGraph = liveGraph(graphAId)
    Object.assign(workflowA, { graph: visibleGraph })
    const rootGraphBefore = app.rootGraphOrUndefined
    Reflect.set(app, 'rootGraphOrUndefined', visibleGraph)
    useCanvasStore().currentGraph = visibleGraph
    Object.assign(useWorkflowStore(), { openWorkflows: [workflowA, workflowB] })
    store = useExecutionStore()
    errorStore = useExecutionErrorStore()
    store.bindExecutionEvents()
    return () => {
      Object.assign(workflowA, { graph: null })
      Reflect.set(app, 'rootGraphOrUndefined', rootGraphBefore)
    }
  })

  it('files a background run failure under its own root graph, not the visible one', () => {
    callStoreJob('job-b', workflowB)
    fireExecutionError('job-b')

    expect(executionErrorOf(graphAId)).toBeNull()
    expect(executionErrorOf(graphBId)?.prompt_id).toBe('job-b')
  })

  it("files a loaded workflow's failure under its live graph id", () => {
    const loadedWorkflow = makeWorkflow(
      '/workflows/c.json',
      graphDId,
      graphDId,
      liveGraph(graphCId),
    )
    Object.assign(useWorkflowStore(), {
      openWorkflows: [workflowA, loadedWorkflow],
    })
    callStoreJob('job-c', loadedWorkflow)

    fireExecutionError('job-c')

    expect(executionErrorOf(graphDId)).toBeNull()
    expect(executionErrorOf(graphCId)?.prompt_id).toBe('job-c')
  })

  it('records nothing for an unloaded workflow whose serialized id another live graph holds', () => {
    const loadedA = makeWorkflow(
      '/workflows/a.json',
      graphAId,
      graphAId,
      liveGraph(graphAId),
    )
    const importedCopy = makeWorkflow('/workflows/a-copy.json', graphAId)
    Object.assign(useWorkflowStore(), {
      openWorkflows: [loadedA, importedCopy],
    })
    callStoreJob('job-copy', importedCopy)

    fireExecutionError('job-copy')

    expect(executionErrorOf(graphAId)).toBeNull()
  })

  it('records nothing for an unloaded workflow whose serialized id another open copy carries', () => {
    const unloadedOwner = makeWorkflow('/workflows/e.json', graphEId)
    const unloadedCopy = makeWorkflow('/workflows/e-copy.json', graphEId)
    Object.assign(useWorkflowStore(), {
      openWorkflows: [workflowA, unloadedOwner, unloadedCopy],
    })
    callStoreJob('job-e', unloadedOwner)

    fireExecutionError('job-e')

    expect(executionErrorOf(graphEId)).toBeNull()
  })

  it('records nothing for an unloaded workflow whose serialized id the shown root graph holds', () => {
    const importedCopy = makeWorkflow('/workflows/a-copy.json', graphAId)
    Object.assign(useWorkflowStore(), { openWorkflows: [importedCopy] })
    callStoreJob('job-copy', importedCopy)

    fireExecutionError('job-copy')

    expect(executionErrorOf(graphAId)).toBeNull()
  })

  it('records nothing for a workflow closed before its failure arrives', () => {
    const closedA = makeWorkflow('/workflows/closed-a.json', graphCId)
    callStoreJob('job-closed', closedA)

    fireExecutionError('job-closed')

    expect(executionErrorOf(graphCId)).toBeNull()
  })

  it('still records a failure produced by the visible workflow', () => {
    callStoreJob('job-a', workflowA)
    fireExecutionError('job-a')

    expect(executionErrorOf(graphAId)?.prompt_id).toBe('job-a')
  })

  it('records structured cloud validation node errors instead of an execution failure', () => {
    callStoreJob('job-a', workflowA)
    fireExecutionError('job-a', {
      node_id: '72',
      node_type: 'CheckpointLoaderSimple',
      exception_message:
        "Prompt outputs failed validation. node 72 (CheckpointLoaderSimple): ckpt_name — value_not_in_list: Value not in list (ckpt_name: 'missing.safetensors' is not a valid value).",
      exception_type: 'ValidationError',
      node_errors: {
        '72': {
          class_type: 'CheckpointLoaderSimple',
          dependent_outputs: ['75'],
          errors: [
            {
              type: 'value_not_in_list',
              message: 'Value not in list',
              details: "ckpt_name: 'missing.safetensors' is not a valid value",
              extra_info: {
                input_name: 'ckpt_name',
                received_value: 'missing.safetensors',
              },
            },
          ],
        },
      },
    })

    expect(executionErrorOf(graphAId)).toBeNull()
    expect(nodeErrorIdsOf(graphAId)).toEqual(['72'])
  })

  it('routes background validation node errors to their own workflow', () => {
    callStoreJob('job-b', workflowB)
    fireExecutionError('job-b', {
      exception_message: cloudValidationMessage,
      exception_type: 'ValidationError',
    })

    expect(nodeErrorIdsOf(graphAId)).toEqual([])
    expect(nodeErrorIdsOf(graphBId)).toEqual(['1'])
  })

  it("keeps validation node errors that arrive before their job's empty submission response", () => {
    store.registerJobWorkflowIdMapping('job-a', graphAId)
    fireExecutionError('job-a', {
      exception_message: cloudValidationMessage,
      exception_type: 'ValidationError',
    })

    errorStore.recordSubmissionNodeErrors(toRootGraphId(graphAId), {}, 'job-a')

    expect(nodeErrorIdsOf(graphAId)).toEqual(['1'])
  })

  it('routes a background service-level error to its own workflow', () => {
    callStoreJob('job-b', workflowB)
    fireExecutionError('job-b', {
      node_id: '',
      exception_message: 'Job has stagnated',
      exception_type: 'StagnationError',
    })

    expect(promptErrorOf(graphAId)).toBeNull()
    expect(promptErrorOf(graphBId)?.message).toContain('Job has stagnated')
  })

  it('falls back to the queue-derived workflow id for jobs from a previous page load', () => {
    store.registerJobWorkflowIdMapping('job-b', graphBId)
    fireExecutionError('job-b')

    expect(executionErrorOf(graphAId)).toBeNull()
    expect(executionErrorOf(graphBId)?.prompt_id).toBe('job-b')
  })

  it('resets the active job and flushes its buffered failure after mapping', () => {
    fireExecutionStart('job-b')
    fireExecutionError('job-b')

    expect(store.isIdle).toBe(true)

    expect(executionErrorOf(graphBId)).toBeNull()

    store.registerJobWorkflowIdMapping('job-b', graphBId)

    expect(executionErrorOf(graphAId)).toBeNull()
    expect(executionErrorOf(graphBId)?.prompt_id).toBe('job-b')
  })

  it('does not replay a buffered failure after execution succeeds', () => {
    fireExecutionError('job-b')
    api.dispatchCustomEvent('execution_success', {
      prompt_id: 'job-b',
      timestamp: 0,
    })

    store.registerJobWorkflowIdMapping('job-b', graphBId)

    expect(executionErrorOf(graphBId)).toBeNull()
  })

  it('does not replay a buffered failure after execution is interrupted', () => {
    fireExecutionError('job-b')
    api.dispatchCustomEvent('execution_interrupted', {
      prompt_id: 'job-b',
      timestamp: 0,
      node_id: '1',
      node_type: 'TestNode',
      executed: [],
    })

    store.registerJobWorkflowIdMapping('job-b', graphBId)

    expect(executionErrorOf(graphBId)).toBeNull()
  })

  it('clears execution-start errors only for the producing workflow', () => {
    errorStore.recordPromptError(toRootGraphId(graphAId), {
      type: 'visible-error',
      message: 'visible workflow failed',
      details: '',
    })
    callStoreJob('job-b', workflowB)
    errorStore.recordPromptError(toRootGraphId(graphBId), {
      type: 'background-error',
      message: 'background workflow failed',
      details: '',
    })

    fireExecutionStart('job-b')

    expect(promptErrorOf(graphAId)?.type).toBe('visible-error')
    expect(promptErrorOf(graphBId)).toBeNull()
  })

  it('buffers a mapped job with an ambiguous path until storeJob', () => {
    const loadedB = makeWorkflow(
      '/workflows/b.json',
      graphBId,
      graphBId,
      liveGraph(graphBId),
    )
    const duplicateWorkflow = makeWorkflow('/workflows/c.json', graphBId)
    Object.assign(useWorkflowStore(), {
      openWorkflows: [workflowA, loadedB, duplicateWorkflow],
    })
    store.registerJobWorkflowIdMapping('job-ambiguous', graphBId)

    fireExecutionError('job-ambiguous')

    expect(executionErrorOf(graphAId)).toBeNull()
    expect(executionErrorOf(graphBId)).toBeNull()

    callStoreJob('job-ambiguous', loadedB)

    expect(executionErrorOf(graphBId)?.prompt_id).toBe('job-ambiguous')
  })

  it('marks the skipped outputs of the visible run as node errors', () => {
    callStoreJob('job-a', workflowA)
    fireOutputsSkipped('job-a', '9')

    expect(nodeErrorIdsOf(graphAId)).toEqual(['9'])
  })

  it('files the skipped outputs of a background run under its workflow', () => {
    callStoreJob('job-b', workflowB)
    fireOutputsSkipped('job-b', '9')

    expect(nodeErrorIdsOf(graphAId)).toEqual([])
    expect(nodeErrorIdsOf(graphBId)).toEqual(['9'])
  })

  it('applies skipped outputs that arrive before the job is stored', () => {
    fireOutputsSkipped('job-a', '9')
    expect(nodeErrorIdsOf(graphAId)).toEqual([])

    callStoreJob('job-a', workflowA)

    expect(nodeErrorIdsOf(graphAId)).toEqual(['9'])
  })

  it('keeps skipped outputs of an unknown job off the visible run', () => {
    callStoreJob('job-a', workflowA)
    fireOutputsSkipped('job-a', '9')
    fireOutputsSkipped('job-unknown', '5')

    expect(nodeErrorIdsOf(graphAId)).toEqual(['9'])
  })

  it('keeps skipped-output errors through execution_start', () => {
    callStoreJob('job-a', workflowA)
    fireOutputsSkipped('job-a', '9')
    fireExecutionStart('job-a')

    expect(nodeErrorIdsOf(graphAId)).toEqual(['9'])
  })

  it('shows skipped outputs whose errors include a bare string', () => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
    const inputError = validationError('required_input_missing', 'images')
    callStoreJob('job-a', workflowA)

    apiEvents.dispatchEvent(
      new CustomEvent('prompt_outputs_skipped', {
        detail: {
          prompt_id: 'job-a',
          node_errors: {
            '9': {
              class_type: 'SaveImage',
              dependent_outputs: ['9'],
              errors: [inputError, 'Image is not valid', 42],
            },
          },
        },
      }),
    )

    expect(
      errorStore.nodeErrorsFor(toRootGraphId(graphAId))?.['9']?.errors,
    ).toEqual([
      inputError,
      { type: 'error', message: 'Image is not valid', details: '' },
    ])
    expect(
      useErrorOverlayStore().isErrorOverlayOpenFor(toRootGraphId(graphAId)),
    ).toBe(true)
  })

  it('ignores a skipped-outputs message with no error to show', () => {
    useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] = true
    callStoreJob('job-a', workflowA)
    fireOutputsSkipped('job-a', '9')
    useErrorOverlayStore().dismissErrorOverlay(toRootGraphId(graphAId))

    apiEvents.dispatchEvent(
      new CustomEvent('prompt_outputs_skipped', {
        detail: {
          prompt_id: 'job-a',
          node_errors: {
            '5': {
              class_type: 'SaveImage',
              dependent_outputs: ['5'],
              errors: [42],
            },
          },
        },
      }),
    )

    expect(nodeErrorIdsOf(graphAId)).toEqual(['9'])
    expect(
      useErrorOverlayStore().isErrorOverlayOpenFor(toRootGraphId(graphAId)),
    ).toBe(false)
  })

  it('does not route an unattributable failure to the visible workflow', () => {
    fireExecutionError('job-unknown')

    expect(executionErrorOf(graphAId)).toBeNull()
    expect(executionErrorOf(graphBId)).toBeNull()
  })

  it('routes a failure under the active graph id, not the initial one', () => {
    const reloadedWorkflow = makeWorkflow(
      '/workflows/c.json',
      graphCId,
      graphDId,
    )
    Object.assign(useWorkflowStore(), {
      openWorkflows: [workflowA, reloadedWorkflow],
    })
    callStoreJob('job-c', reloadedWorkflow)

    fireExecutionError('job-c')

    expect(executionErrorOf(graphDId)).toBeNull()
    expect(executionErrorOf(graphCId)?.prompt_id).toBe('job-c')
  })

  it('falls back to the initial graph id when there is no active state', () => {
    const unloadedWorkflow = makeWorkflow(
      '/workflows/e.json',
      undefined,
      graphEId,
    )
    Object.assign(useWorkflowStore(), {
      openWorkflows: [workflowA, unloadedWorkflow],
    })
    callStoreJob('job-e', unloadedWorkflow)

    fireExecutionError('job-e')

    expect(executionErrorOf(graphEId)?.prompt_id).toBe('job-e')
  })

  it('buffers a failure from a workflow with no graph id until one arrives', () => {
    const idlessWorkflow = makeWorkflow('/workflows/f.json')
    Object.assign(useWorkflowStore(), {
      openWorkflows: [workflowA, idlessWorkflow],
    })
    callStoreJob('job-f', idlessWorkflow)

    fireExecutionError('job-f')
    expect(executionErrorOf(graphAId)).toBeNull()
    expect(executionErrorOf(graphFId)).toBeNull()

    store.registerJobWorkflowIdMapping('job-f', graphFId)

    expect(executionErrorOf(graphFId)?.prompt_id).toBe('job-f')
  })
})

describe('useExecutionStore - clearActiveJobIfStale', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    store = useExecutionStore()
  })

  it('clears the active job and progress state when not in the active set', () => {
    store.activeJobId = 'job-1'
    store.queuedJobs = { 'job-1': { nodes: { 'node-1': false } } }
    store.nodeProgressStates = {
      'node-1': {
        value: 5,
        max: 10,
        state: 'running',
        node_id: 'node-1',
        display_node_id: 'node-1',
        prompt_id: 'job-1',
      },
    }

    store.clearActiveJobIfStale(new Set(['job-2']))

    expect(store.activeJobId).toBeNull()
    expect(store.queuedJobs['job-1']).toBeUndefined()
    expect(store.nodeProgressStates).toEqual({})
  })

  it('preserves the active job when present in the active set', () => {
    store.activeJobId = 'job-1'
    store.queuedJobs = { 'job-1': { nodes: {} } }

    store.clearActiveJobIfStale(new Set(['job-1', 'job-2']))

    expect(store.activeJobId).toBe('job-1')
    expect(store.queuedJobs['job-1']).toBeDefined()
  })

  it('is a no-op when there is no active job', () => {
    store.activeJobId = null
    store.queuedJobs = { other: { nodes: {} } }

    store.clearActiveJobIfStale(new Set())

    expect(store.activeJobId).toBeNull()
    expect(store.queuedJobs['other']).toBeDefined()
  })
})

describe('session workflow paths on workflow rename', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    store = useExecutionStore()
  })

  async function renameWorkflow(workflow: ComfyWorkflow, newPath: string) {
    vi.spyOn(workflow, 'rename').mockImplementation(async (renamedPath) => {
      workflow.path = renamedPath
      return workflow
    })
    await useWorkflowStore().renameWorkflow(workflow, newPath)
  }

  it('rewrites every job of the renamed workflow instance', async () => {
    const renamed = useWorkflowStore().createTemporary('old.app.json')
    const other = useWorkflowStore().createTemporary('keep.app.json')
    store.ensureSessionWorkflowPath('job-1', renamed.path, renamed.instanceId)
    store.ensureSessionWorkflowPath('job-2', other.path, other.instanceId)
    store.ensureSessionWorkflowPath('job-3', renamed.path, renamed.instanceId)

    await renameWorkflow(renamed, 'workflows/new.app.json')

    expect(Object.fromEntries(store.jobIdToSessionWorkflowPath)).toEqual({
      'job-1': 'workflows/new.app.json',
      'job-2': 'workflows/keep.app.json',
      'job-3': 'workflows/new.app.json',
    })
  })

  it('does not rewrite jobs of another workflow sharing the path and graph id', async () => {
    const graph = { ...defaultGraph, id: 'duplicate-workflow-id' }
    const older = useWorkflowStore().createTemporary('Unsaved.json', graph)
    const newer = useWorkflowStore().createTemporary('Unsaved.json', graph)
    store.ensureSessionWorkflowPath('job-old', older.path, older.instanceId)
    store.ensureSessionWorkflowPath('job-new', older.path, newer.instanceId)

    await renameWorkflow(newer, 'workflows/saved.app.json')

    expect(Object.fromEntries(store.jobIdToSessionWorkflowPath)).toEqual({
      'job-old': older.path,
      'job-new': 'workflows/saved.app.json',
    })
  })

  it('keeps the same map when no job belongs to the renamed workflow', async () => {
    const renamed = useWorkflowStore().createTemporary('old.app.json')
    store.ensureSessionWorkflowPath('job-1', 'workflows/keep.app.json')
    const originalMap = store.jobIdToSessionWorkflowPath

    await renameWorkflow(renamed, 'workflows/new.app.json')

    expect(store.jobIdToSessionWorkflowPath).toBe(originalMap)
  })
})

describe('useExecutionStore - executingNode with subgraphs', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    store = useExecutionStore()
  })

  it('should find executing node info in root graph from queued prompt data', () => {
    store.storeJob({
      id: 'test-prompt',
      nodes: ['123'],
      promptOutput: {
        '123': createPromptNode('Test Node', 'TestNode'),
      },
      workflow: createQueuedWorkflow(),
      mode: 'graph',
    })
    store.activeJobId = 'test-prompt'

    store.nodeProgressStates = {
      '123': {
        state: 'running',
        value: 0,
        max: 100,
        display_node_id: '123',
        prompt_id: 'test-prompt',
        node_id: '123',
      },
    }

    expect(store.executingNode).toEqual({
      title: 'Test Node',
      type: 'TestNode',
    })
  })

  it('should find executing node info in subgraph using execution ID', () => {
    store.storeJob({
      id: 'test-prompt',
      nodes: ['456:789'],
      promptOutput: {
        '456:789': createPromptNode('Nested Node', 'NestedNode'),
      },
      workflow: createQueuedWorkflow(),
      mode: 'graph',
    })
    store.activeJobId = 'test-prompt'

    store.nodeProgressStates = {
      '456:789': {
        state: 'running',
        value: 0,
        max: 100,
        display_node_id: '456:789',
        prompt_id: 'test-prompt',
        node_id: '456:789',
      },
    }

    expect(store.executingNode).toEqual({
      title: 'Nested Node',
      type: 'NestedNode',
    })
  })

  it('should return null when no node is executing', () => {
    store.nodeProgressStates = {}

    expect(store.executingNode).toBeNull()
  })

  it('should return null when executing node metadata cannot be found', () => {
    store.storeJob({
      id: 'test-prompt',
      nodes: ['123'],
      promptOutput: {
        '123': createPromptNode('Test Node', 'TestNode'),
      },
      workflow: createQueuedWorkflow(),
      mode: 'graph',
    })
    store.activeJobId = 'test-prompt'

    store.nodeProgressStates = {
      '999': {
        state: 'running',
        value: 0,
        max: 100,
        display_node_id: '999',
        prompt_id: 'test-prompt',
        node_id: '999',
      },
    }

    expect(store.executingNode).toBeNull()
  })
})

describe('useExecutionStore - RAF batching', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    store = useExecutionStore()
    store.bindExecutionEvents()
    const workflow = createQueuedWorkflow()
    useWorkflowStore().activeWorkflow = workflow
    store.storeJob({
      nodes: [],
      id: 'job-1',
      promptOutput: {},
      workflow,
      mode: 'graph',
    })
  })

  describe('handleProgress', () => {
    function fireProgress(value: number, max: number) {
      api.dispatchCustomEvent('progress', {
        value,
        max,
        prompt_id: 'job-1',
        node: '1',
      })
    }

    it('batches multiple progress events into one reactive update per frame', () => {
      fireProgress(1, 10)
      fireProgress(5, 10)
      fireProgress(9, 10)

      expect(store._executingNodeProgress).toBeNull()

      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toEqual({
        value: 9,
        max: 10,
        prompt_id: 'job-1',
        node: '1',
      })
    })

    it('does not update reactive state before RAF fires', () => {
      expect.assertions(1)
      fireProgress(3, 10)

      expect(store._executingNodeProgress).toBeNull()
    })

    it('allows a new batch after the previous RAF fires', () => {
      fireProgress(1, 10)
      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toEqual(
        expect.objectContaining({ value: 1 }),
      )

      fireProgress(7, 10)
      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toEqual(
        expect.objectContaining({ value: 7 }),
      )
    })

    it('updates progress without a frame while the page is hidden', () => {
      const visibility = vi
        .spyOn(document, 'visibilityState', 'get')
        .mockReturnValue('hidden')
      try {
        fireProgress(4, 10)

        expect(store._executingNodeProgress).toEqual(
          expect.objectContaining({ value: 4, max: 10 }),
        )
      } finally {
        visibility.mockRestore()
      }
    })
  })

  describe('handleProgressState', () => {
    function fireProgressState(
      nodeId: string,
      state: NodeProgressState['state'],
      value = 0,
      max = 10,
    ) {
      api.dispatchCustomEvent('progress_state', {
        prompt_id: 'job-1',
        nodes: {
          [nodeId]: {
            value,
            max,
            state,
            node_id: nodeId,
            prompt_id: 'job-1',
            display_node_id: nodeId,
          },
        },
      })
    }

    it('batches multiple progress_state events into one reactive update per frame', () => {
      fireProgressState('1', 'running', 1)
      fireProgressState('1', 'running', 5)
      fireProgressState('1', 'running', 9)

      expect(Object.keys(store.nodeProgressStates)).toHaveLength(0)

      vi.advanceTimersToNextFrame()

      expect(store.nodeProgressStates['1']).toEqual(
        expect.objectContaining({ value: 9, state: 'running' }),
      )
    })

    it('does not update reactive state before RAF fires', () => {
      expect.assertions(1)
      fireProgressState('1', 'running')

      expect(Object.keys(store.nodeProgressStates)).toHaveLength(0)
    })

    it('accepts a snapshot that omits the previously executing node', () => {
      fireProgressState('1', 'running')
      vi.advanceTimersToNextFrame()

      api.dispatchCustomEvent('progress_state', {
        prompt_id: 'job-1',
        nodes: {},
      })

      expect(() => vi.advanceTimersToNextFrame()).not.toThrow()
      expect(store.nodeProgressStates).toEqual({})
    })
  })

  describe('pending RAF is discarded when execution completes', () => {
    it('discards pending progress RAF on execution_success', () => {
      expect.assertions(1)
      api.dispatchCustomEvent('execution_start', {
        prompt_id: 'job-1',
        timestamp: 0,
      })

      api.dispatchCustomEvent('progress', {
        value: 5,
        max: 10,
        prompt_id: 'job-1',
        node: '1',
      })

      api.dispatchCustomEvent('execution_success', {
        prompt_id: 'job-1',
        timestamp: 0,
      })

      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toBeNull()
    })

    it('discards pending progress_state RAF on execution_success', () => {
      expect.assertions(1)
      api.dispatchCustomEvent('execution_start', {
        prompt_id: 'job-1',
        timestamp: 0,
      })

      api.dispatchCustomEvent('progress_state', {
        prompt_id: 'job-1',
        nodes: {
          '1': {
            value: 5,
            max: 10,
            state: 'running',
            node_id: '1',
            prompt_id: 'job-1',
            display_node_id: '1',
          },
        },
      })

      api.dispatchCustomEvent('execution_success', {
        prompt_id: 'job-1',
        timestamp: 0,
      })

      vi.advanceTimersToNextFrame()

      expect(Object.keys(store.nodeProgressStates)).toHaveLength(0)
    })

    it('discards pending progress RAF on execution_error', () => {
      expect.assertions(1)
      api.dispatchCustomEvent('execution_start', {
        prompt_id: 'job-1',
        timestamp: 0,
      })

      api.dispatchCustomEvent('progress', {
        value: 5,
        max: 10,
        prompt_id: 'job-1',
        node: '1',
      })

      apiEvents.dispatchEvent(
        new CustomEvent('execution_error', {
          detail: {
            prompt_id: 'job-1',
            node_id: '1',
            node_type: 'TestNode',
            exception_message: 'error',
            exception_type: 'RuntimeError',
            traceback: [],
          },
        }),
      )

      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toBeNull()
    })

    it('discards pending progress RAF on execution_interrupted', () => {
      expect.assertions(1)
      api.dispatchCustomEvent('execution_start', {
        prompt_id: 'job-1',
        timestamp: 0,
      })

      api.dispatchCustomEvent('progress', {
        value: 5,
        max: 10,
        prompt_id: 'job-1',
        node: '1',
      })

      apiEvents.dispatchEvent(
        new CustomEvent('execution_interrupted', {
          detail: {
            prompt_id: 'job-1',
            node_id: '1',
            node_type: 'TestNode',
            executed: [],
          },
        }),
      )

      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toBeNull()
    })
  })

  describe('unbindExecutionEvents cancels pending RAFs', () => {
    it('cancels pending progress RAF on unbind', () => {
      expect.assertions(1)
      api.dispatchCustomEvent('progress', {
        value: 5,
        max: 10,
        prompt_id: 'job-1',
        node: '1',
      })

      store.unbindExecutionEvents()
      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toBeNull()
    })

    it('cancels pending progress_state RAF on unbind', () => {
      expect.assertions(1)
      api.dispatchCustomEvent('progress_state', {
        prompt_id: 'job-1',
        nodes: {
          '1': {
            value: 0,
            max: 10,
            state: 'running',
            node_id: '1',
            prompt_id: 'job-1',
            display_node_id: '1',
          },
        },
      })

      store.unbindExecutionEvents()
      vi.advanceTimersToNextFrame()

      expect(Object.keys(store.nodeProgressStates)).toHaveLength(0)
    })
  })

  describe('executing preserves node progress state', () => {
    it('applies the initial running state when executing follows in the same frame', () => {
      expect.assertions(1)
      api.dispatchCustomEvent('execution_start', {
        prompt_id: 'job-1',
        timestamp: 0,
      })
      api.dispatchCustomEvent('progress_state', {
        prompt_id: 'job-1',
        nodes: {
          '1': {
            value: 0,
            max: 10,
            state: 'running',
            node_id: '1',
            prompt_id: 'job-1',
            display_node_id: '1',
          },
        },
      })

      apiEvents.dispatchEvent(new CustomEvent('executing', { detail: '1' }))
      vi.advanceTimersToNextFrame()

      expect(store.nodeProgressStates['1']).toEqual(
        expect.objectContaining({ state: 'running' }),
      )
    })
  })

  describe('concurrent progress and progress_state in the same frame', () => {
    it('applies both coalesced updates when RAFs fire in the same tick', () => {
      expect.assertions(2)
      api.dispatchCustomEvent('progress', {
        value: 7,
        max: 10,
        prompt_id: 'job-1',
        node: '1',
      })
      api.dispatchCustomEvent('progress_state', {
        prompt_id: 'job-1',
        nodes: {
          '1': {
            value: 7,
            max: 10,
            state: 'running',
            node_id: '1',
            prompt_id: 'job-1',
            display_node_id: '1',
          },
        },
      })

      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toEqual(
        expect.objectContaining({ value: 7 }),
      )
      expect(store.nodeProgressStates['1']).toEqual(
        expect.objectContaining({ value: 7, state: 'running' }),
      )
    })
  })
})

describe('useExecutionStore - primary running node', () => {
  let store: ReturnType<typeof useExecutionStore>

  function runningNode(
    nodeId: string,
    value: number,
    max: number,
    state: NodeProgressState['state'] = 'running',
  ): NodeProgressState {
    return {
      value,
      max,
      state,
      node_id: nodeId,
      prompt_id: 'job-1',
      display_node_id: nodeId,
    }
  }

  function fireProgressState(nodes: Record<string, NodeProgressState>) {
    api.dispatchCustomEvent('progress_state', { prompt_id: 'job-1', nodes })
    vi.advanceTimersToNextFrame()
  }

  beforeEach(() => {
    store = useExecutionStore()
    store.bindExecutionEvents()
    const workflow = createQueuedWorkflow()
    useWorkflowStore().activeWorkflow = workflow
    store.storeJob({
      nodes: ['5', '12'],
      id: 'job-1',
      promptOutput: {
        '5': createPromptNode('If/else', 'ComfySwitchNode'),
        '12': createPromptNode('KSampler', 'KSampler'),
      },
      workflow,
      mode: 'graph',
    })
    store.activeJobId = 'job-1'
  })

  it('names the node that started last while a lazy switch waits on it', () => {
    // The switch (lower id) starts, asks for its lazy input and stays running
    // on backends that do not move it back to pending.
    fireProgressState({ '5': runningNode('5', 0, 1) })
    fireProgressState({
      '5': runningNode('5', 0, 1),
      '12': runningNode('12', 3, 20),
    })

    expect(store.executingNodeId).toBe('12')
    expect(store.executingNodeForJob('job-1')).toEqual({
      title: 'KSampler',
      type: 'KSampler',
    })
    expect(store._executingNodeProgress).toEqual(
      expect.objectContaining({ value: 3, max: 20, node: '12' }),
    )
  })

  it('keeps the start order when both snapshots land in the same frame', () => {
    api.dispatchCustomEvent('progress_state', {
      prompt_id: 'job-1',
      nodes: { '12': runningNode('12', 0, 1) },
    })
    api.dispatchCustomEvent('progress_state', {
      prompt_id: 'job-1',
      nodes: {
        '5': runningNode('5', 2, 20),
        '12': runningNode('12', 0, 1),
      },
    })
    vi.advanceTimersToNextFrame()

    expect(store.executingNodeId).toBe('5')
    expect(store._executingNodeProgress).toEqual(
      expect.objectContaining({ value: 2, max: 20 }),
    )
  })

  it('goes back to the switch once the sampler finishes', () => {
    fireProgressState({ '5': runningNode('5', 0, 1) })
    fireProgressState({
      '5': runningNode('5', 0, 1),
      '12': runningNode('12', 3, 20),
    })
    fireProgressState({
      '5': runningNode('5', 0, 1),
      '12': runningNode('12', 20, 20, 'finished'),
    })

    expect(store.executingNodeId).toBe('5')
    expect(store.executingNodeForJob('job-1')).toEqual({
      title: 'If/else',
      type: 'ComfySwitchNode',
    })
  })

  it('keeps a pending job start order when another job triggers eviction', () => {
    for (let i = 0; i < MAX_PROGRESS_JOBS; i++) {
      api.dispatchCustomEvent('progress_state', {
        prompt_id: `filler-${i}`,
        nodes: { '1': { ...runningNode('1', 0, 1), prompt_id: `filler-${i}` } },
      })
      vi.advanceTimersToNextFrame()
    }

    api.dispatchCustomEvent('progress_state', {
      prompt_id: 'filler-new',
      nodes: { '1': { ...runningNode('1', 0, 1), prompt_id: 'filler-new' } },
    })
    api.dispatchCustomEvent('progress_state', {
      prompt_id: 'job-1',
      nodes: { '12': runningNode('12', 0, 1) },
    })
    vi.advanceTimersToNextFrame()

    fireProgressState({
      '5': runningNode('5', 2, 20),
      '12': runningNode('12', 0, 1),
    })

    expect(store.executingNodeId).toBe('5')
  })

  it('keeps the start order of a running job evicted from the progress cache', () => {
    fireProgressState({ '12': runningNode('12', 0, 1) })
    for (let i = 0; i < MAX_PROGRESS_JOBS; i++) {
      api.dispatchCustomEvent('progress_state', {
        prompt_id: `filler-${i}`,
        nodes: { '1': { ...runningNode('1', 0, 1), prompt_id: `filler-${i}` } },
      })
      vi.advanceTimersToNextFrame()
    }

    fireProgressState({ '12': runningNode('12', 0, 1) })
    fireProgressState({
      '5': runningNode('5', 2, 20),
      '12': runningNode('12', 0, 1),
    })

    expect(store.executingNodeId).toBe('5')
  })

  it('forgets the start order when the job finishes', () => {
    fireProgressState({ '5': runningNode('5', 0, 1) })
    fireProgressState({
      '5': runningNode('5', 0, 1),
      '12': runningNode('12', 3, 20),
    })

    api.dispatchCustomEvent('execution_success', {
      prompt_id: 'job-1',
      timestamp: 0,
    })

    expect(store.executingNodeForJob('job-1')).toBeNull()
  })
})

describe('useExecutionStore - Start Loop/End Loop progress', () => {
  const opener = '672:642'
  const body = '672:597'
  let store: ReturnType<typeof useExecutionStore>

  function frame(
    nodeId: string,
    state: NodeProgressState['state'],
    displayNodeId = nodeId,
  ): NodeProgressState {
    const runtime = nodeId.startsWith(`${opener}.`)
    return {
      value: state === 'finished' ? 1 : 0,
      max: 1,
      state,
      node_id: nodeId,
      prompt_id: 'job-1',
      display_node_id: displayNodeId,
      parent_node_id: runtime ? opener : undefined,
      real_node_id: runtime ? opener : nodeId,
    }
  }

  function bodyCopy(position: number, state: NodeProgressState['state']) {
    const id = `${opener}.0.0.${position}_${body}`
    return [id, frame(id, state, body)] as const
  }

  function iteration(position: number) {
    const id = `${opener}.0.0.iteration_${position}`
    return [id, frame(id, 'finished', opener)] as const
  }

  function fireProgressState(nodes: Record<string, NodeProgressState>) {
    api.dispatchCustomEvent('progress_state', { prompt_id: 'job-1', nodes })
    vi.advanceTimersToNextFrame()
  }

  beforeEach(() => {
    store = useExecutionStore()
    store.bindExecutionEvents()
    const workflow = createQueuedWorkflow()
    useWorkflowStore().activeWorkflow = workflow
    const promptOutput = {
      '672:640': createPromptNode('Load Video', 'LoadVideo'),
      '672:641': createPromptNode('Load Diffusion Model', 'UNETLoader'),
      [opener]: createPromptNode('Start Loop', 'StartLoop'),
      [body]: createPromptNode('Wan Sampler', 'KSampler'),
      '672:643': createPromptNode('End Loop', 'EndLoop'),
      '672:650': createPromptNode('Save Video', 'SaveVideo'),
    }
    store.storeJob({
      nodes: Object.keys(promptOutput),
      id: 'job-1',
      promptOutput,
      workflow,
      mode: 'graph',
    })
    store.activeJobId = 'job-1'
    api.dispatchCustomEvent('execution_cached', {
      prompt_id: 'job-1',
      nodes: ['672:640'],
      timestamp: 0,
    })
  })

  function fireIterationText(nodeId: string, position: number, total: number) {
    api.dispatchCustomEvent('progress_text', {
      nodeId,
      text: `Iteration ${position} / ${total}`,
      prompt_id: 'job-1',
    })
  }

  it('fills the body node by one iteration at a time', () => {
    const loop: Record<string, NodeProgressState> = {
      '672:640': frame('672:640', 'finished'),
      '672:641': frame('672:641', 'finished'),
      [opener]: frame(opener, 'running'),
    }
    fireProgressState({ ...loop })
    expect(store.executionProgress).toBeCloseTo(2 / 6)

    const totals: number[] = []
    for (let position = 0; position < 4; position++) {
      Object.assign(loop, Object.fromEntries([iteration(position)]))
      Object.assign(loop, Object.fromEntries([bodyCopy(position, 'finished')]))
      fireIterationText(opener, position + 1, 4)
      fireProgressState({ ...loop })
      totals.push(store.executionProgress)
    }

    expect(totals).toEqual(
      [2.25, 2.5, 2.75, 3].map((done) => expect.closeTo(done / 6)),
    )
  })

  it('leaves the body node empty until the loop reports its iterations', () => {
    fireProgressState({
      '672:640': frame('672:640', 'finished'),
      [opener]: frame(opener, 'running'),
      ...Object.fromEntries([iteration(0), bodyCopy(0, 'finished')]),
    })

    expect(store.executionProgress).toBeCloseTo(1 / 6)
  })

  function fireIterationTextWithoutJobId(total: number) {
    api.dispatchCustomEvent('progress_text', {
      nodeId: opener,
      text: `Iteration 1 / ${total}`,
    })
  }

  it('files an iteration count without a job id on the one job running that loop', () => {
    fireProgressState({
      [opener]: frame(opener, 'running'),
      ...Object.fromEntries([bodyCopy(0, 'finished')]),
    })
    fireIterationTextWithoutJobId(4)

    expect(store.executionProgress).toBeCloseTo(1.25 / 6)
  })

  it('ignores an iteration count without a job id while two jobs run that loop', () => {
    fireProgressState({
      [opener]: frame(opener, 'running'),
      ...Object.fromEntries([bodyCopy(0, 'finished')]),
    })
    fireIterationText(opener, 1, 4)
    api.dispatchCustomEvent('progress_state', {
      prompt_id: 'job-2',
      nodes: { [opener]: { ...frame(opener, 'running'), prompt_id: 'job-2' } },
    })
    fireIterationTextWithoutJobId(40)

    expect(store.executionProgressForJob('job-1')).toBeCloseTo(1.25 / 6)
  })

  it('splits a nested loop copy across both iteration counts', () => {
    const innerOpener = `${opener}.0.0.0_672:641`
    const innerCopy = `${innerOpener}.0.0.0_${opener}.0.0.0_${body}`
    fireIterationText(opener, 1, 2)
    fireIterationText(innerOpener, 1, 3)
    fireProgressState({
      '672:640': frame('672:640', 'finished'),
      [opener]: frame(opener, 'running'),
      [innerOpener]: frame(innerOpener, 'running', '672:641'),
      [innerCopy]: {
        ...frame(innerCopy, 'finished', body),
        parent_node_id: innerOpener,
      },
    })

    expect(store.executionProgress).toBeCloseTo((1 + 1 / 6) / 6)
  })

  it('names the running loop copy after the body node it copies', () => {
    fireProgressState({
      '672:640': frame('672:640', 'finished'),
      [opener]: frame(opener, 'running'),
      ...Object.fromEntries([iteration(3), bodyCopy(3, 'running')]),
    })

    const sampler = { title: 'Wan Sampler', type: 'KSampler' }
    expect(store.executingNodeForJob('job-1')).toEqual(sampler)
    expect(store.executingNode).toEqual(sampler)
  })
})

describe('useExecutionStore - WebSocket event handlers', () => {
  let store: ReturnType<typeof useExecutionStore>

  function fire(event: string, detail: unknown) {
    apiEvents.dispatchEvent(new CustomEvent(event, { detail }))
  }

  const VISIBLE_ROOT = toRootGraphId('workflow-id')

  let visibleWorkflow: ReturnType<typeof createQueuedWorkflow>

  function storeVisibleJob(jobId: string, submissionAcceptedAt?: number) {
    useWorkflowStore().activeWorkflow = visibleWorkflow
    Object.assign(useWorkflowStore(), { openWorkflows: [visibleWorkflow] })
    store.storeJob({
      nodes: [],
      id: jobId,
      promptOutput: {},
      submissionAcceptedAt,
      workflow: visibleWorkflow,
      mode: 'graph',
    })
  }

  beforeEach(() => {
    visibleWorkflow = createQueuedWorkflow()
    store = useExecutionStore()
    store.bindExecutionEvents()
  })

  describe('a run refusal from later in a batch', () => {
    function refuseRunAt(time: number) {
      vi.spyOn(performance, 'now').mockReturnValue(time)
      const errorStore = useExecutionErrorStore()
      errorStore.recordSubmissionRefusal(VISIBLE_ROOT, {
        type: 'budget_exceeded',
        message: "You've reached your spending limit in this workspace.",
        details: '',
      })
      useErrorOverlayStore().showErrorOverlay(VISIBLE_ROOT)
      vi.mocked(performance.now).mockRestore()
      return errorStore
    }

    it.for([
      ['starts', 'execution_start'],
      ['finishes', 'execution_success'],
    ])('stays on screen when a job queued before it %s', ([, event]) => {
      storeVisibleJob('job-1', 100)
      const errorStore = refuseRunAt(200)

      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })
      if (event === 'execution_success')
        fire('execution_success', { prompt_id: 'job-1', timestamp: 0 })

      expect(errorStore.promptErrorFor(VISIBLE_ROOT)?.type).toBe(
        'budget_exceeded',
      )
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(VISIBLE_ROOT)).toBe(
        true,
      )
    })

    it("lets a later run clear an earlier run's runtime error that arrived after it was queued", () => {
      storeVisibleJob('job-a', 100)
      storeVisibleJob('job-b', 200)
      const errorStore = useExecutionErrorStore()
      vi.spyOn(performance, 'now').mockReturnValue(300)
      fire('execution_error', {
        prompt_id: 'job-a',
        node_id: '',
        node_type: '',
        exception_message: 'Job has stagnated',
        exception_type: 'StagnationError',
        traceback: [],
      })
      vi.mocked(performance.now).mockRestore()
      expect(errorStore.promptErrorFor(VISIBLE_ROOT)?.type).toBe(
        'StagnationError',
      )

      fire('execution_start', { prompt_id: 'job-b', timestamp: 0 })

      expect(errorStore.promptErrorFor(VISIBLE_ROOT)).toBeNull()
    })

    it('clears when a job queued after it ends', () => {
      const errorStore = refuseRunAt(100)
      storeVisibleJob('job-2', 200)

      fire('execution_success', { prompt_id: 'job-2', timestamp: 0 })

      expect(errorStore.promptErrorFor(VISIBLE_ROOT)).toBeNull()
    })

    it('clears when a job queued after it starts', () => {
      storeVisibleJob('job-2', 200)
      const errorStore = refuseRunAt(100)
      expect(errorStore.promptErrorFor(VISIBLE_ROOT)?.type).toBe(
        'budget_exceeded',
      )
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(VISIBLE_ROOT)).toBe(
        true,
      )

      fire('execution_start', { prompt_id: 'job-2', timestamp: 0 })

      expect(errorStore.promptErrorFor(VISIBLE_ROOT)).toBeNull()
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(VISIBLE_ROOT)).toBe(
        false,
      )
    })
  })

  describe('execution_start', () => {
    it('sets activeJobId and seeds an empty queued job entry', () => {
      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })

      expect(store.activeJobId).toBe('job-1')
      expect(store.queuedJobs['job-1']).toEqual({
        nodes: {},
        executionStartedAt: expect.any(Number),
      })
    })

    it('clears transient errors while preserving validation errors', () => {
      const errorStore = useExecutionErrorStore()
      storeVisibleJob('job-1')
      const nodeErrors = {
        '1': {
          class_type: 'Test',
          dependent_outputs: [],
          errors: [
            {
              type: 'required_input_missing',
              message: 'Missing',
              details: '',
              extra_info: { input_name: 'x' },
            },
          ],
        },
      }
      errorStore.recordExecutionError(VISIBLE_ROOT, {
        prompt_id: 'old-job',
        timestamp: 0,
        node_id: '1',
        node_type: 'Test',
        executed: [],
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        traceback: [],
      })
      errorStore.recordPromptError(VISIBLE_ROOT, {
        type: 'old-error',
        message: 'old prompt error',
        details: '',
      })
      errorStore.recordNodeErrors(VISIBLE_ROOT, nodeErrors)
      useErrorOverlayStore().showErrorOverlay(VISIBLE_ROOT)

      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })

      expect(errorStore.executionErrorFor(VISIBLE_ROOT)).toBeNull()
      expect(errorStore.promptErrorFor(VISIBLE_ROOT)).toBeNull()
      expect(errorStore.nodeErrorsFor(VISIBLE_ROOT)).toEqual(nodeErrors)
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(VISIBLE_ROOT)).toBe(
        true,
      )
    })

    it('clears initializing state for the starting job', () => {
      store.initializingJobIds = new Set(['job-1', 'job-2'])
      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })

      expect(store.initializingJobIds.has('job-1')).toBe(false)
      expect(store.initializingJobIds.has('job-2')).toBe(true)
    })

    describe('a run queued from another connection', () => {
      const runningQueue = {
        queue_running: [
          [
            0,
            'job-1',
            {
              '1': {
                inputs: {},
                class_type: 'EmptyImage',
                _meta: { title: 'Empty Image' },
              },
              '2': {
                inputs: { image: ['1', 0] },
                class_type: 'ImageBlur',
                _meta: { title: 'Blur Image' },
              },
              '3': {
                inputs: { images: ['2', 0] },
                class_type: 'SaveImage',
                _meta: { title: 'Save Image' },
              },
            },
            {},
            ['3'],
          ],
        ],
        queue_pending: [],
      }

      it('counts its nodes and names the running one', async () => {
        vi.mocked(api.fetchApi).mockResolvedValue(Response.json(runningQueue))

        fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })
        await vi.waitFor(() =>
          expect(Object.keys(store.activeJob?.nodes ?? {})).toHaveLength(3),
        )
        fire('executed', {
          node: '1',
          display_node: '1',
          prompt_id: 'job-1',
          output: {},
        })

        expect(api.fetchApi).toHaveBeenCalledWith('/queue')
        expect(store.executionProgress).toBeCloseTo(1 / 3)
        expect(store.activeJob?.nodeLookup?.['2']).toEqual({
          title: 'Blur Image',
          type: 'ImageBlur',
        })
      })

      it('keeps nodes already reported done before the queue answered', async () => {
        let answer: (res: Response) => void = () => {}
        vi.mocked(api.fetchApi).mockReturnValue(
          new Promise<Response>((resolve) => {
            answer = resolve
          }),
        )

        fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })
        fire('execution_cached', {
          prompt_id: 'job-1',
          nodes: ['1'],
          timestamp: 0,
        })
        answer(Response.json(runningQueue))

        await vi.waitFor(() =>
          expect(Object.keys(store.activeJob?.nodes ?? {})).toHaveLength(3),
        )
        expect(store.activeJob?.nodes).toEqual({
          '1': true,
          '2': false,
          '3': false,
        })
      })

      it.for([
        {
          label: 'the request fails',
          answer: () => Promise.reject(new Error('offline')),
        },
        {
          label: 'the server answers with an error',
          answer: () => Promise.resolve(new Response('busy', { status: 503 })),
        },
        {
          label: 'the body is not JSON',
          answer: () =>
            Promise.resolve(new Response('<html>', { status: 200 })),
        },
      ])(
        'reports once to Sentry and leaves the job as it was when $label',
        async ({ answer }) => {
          vi.mocked(api.fetchApi).mockImplementation(answer)

          fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })
          await vi.waitFor(() => expect(reportError).toHaveBeenCalledOnce())

          const [, options] = vi.mocked(reportError).mock.calls[0]
          expect(options).toMatchObject({
            errorType: 'warning_queue_read_failed_for_adopted_run',
            context: { jobId: 'job-1' },
          })
          expect(options.sentryMode).not.toBe('never')
          expect(store.activeJob?.nodes).toEqual({})
          expect(store.activeJob?.nodeLookup).toBeUndefined()
        },
      )

      it('does not read the queue for a run this tab queued', () => {
        storeVisibleJob('job-1')

        fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })

        expect(api.fetchApi).not.toHaveBeenCalled()
      })
    })
  })

  describe('execution_cached', () => {
    it('marks the listed nodes as cached on the active job', () => {
      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })

      fire('execution_cached', {
        prompt_id: 'job-1',
        nodes: ['nodeA', 'nodeB'],
        timestamp: 0,
      })

      expect(store.activeJob?.nodes).toEqual({ nodeA: true, nodeB: true })
    })

    it('is a no-op when no active job exists', () => {
      fire('execution_cached', {
        prompt_id: 'job-1',
        nodes: ['nodeA'],
        timestamp: 0,
      })

      expect(store.activeJob).toBeUndefined()
    })
  })

  describe('execution_interrupted', () => {
    it('clears active job state on interrupt', () => {
      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })
      expect(store.activeJobId).toBe('job-1')

      fire('execution_interrupted', {
        prompt_id: 'job-1',
        node_id: 'n1',
        node_type: 't',
        executed: [],
        timestamp: 0,
      })

      expect(store.activeJobId).toBeNull()
      expect(store.queuedJobs['job-1']).toBeUndefined()
    })
  })

  it.for([
    {
      event: 'execution_success',
      detail: { prompt_id: 'job-1', timestamp: 0 },
    },
    {
      event: 'execution_interrupted',
      detail: {
        prompt_id: 'job-1',
        node_id: '1',
        node_type: 't',
        executed: [],
        timestamp: 0,
      },
    },
    {
      event: 'execution_error',
      detail: {
        prompt_id: 'job-1',
        node_id: '1',
        node_type: 't',
        exception_type: 'RuntimeError',
        exception_message: 'failed',
        traceback: [],
      },
    },
  ])(
    'notifies job reset listeners with the job after $event',
    ({ event, detail }) => {
      const onJobReset = vi.fn()
      store.onJobReset(onJobReset)
      const workflow = createQueuedWorkflow()
      store.storeJob({
        nodes: ['1'],
        id: 'job-1',
        promptOutput: { '1': createPromptNode('Node', 'Node') },
        workflow,
        mode: 'graph',
      })
      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })

      fire(event, detail)

      expect(onJobReset).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ workflow }),
      )
      expect(store.queuedJobs['job-1']).toBeUndefined()
    },
  )

  describe('executed', () => {
    it('marks the executed node as done on the active job', () => {
      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })
      fire('execution_cached', {
        prompt_id: 'job-1',
        nodes: ['n1'],
        timestamp: 0,
      })

      fire('executed', {
        node: 'n1',
        display_node: 'n1',
        prompt_id: 'job-1',
        output: {},
      })

      expect(store.activeJob?.nodes['n1']).toBe(true)
    })

    it('is a no-op when no active job exists', () => {
      expect(() =>
        fire('executed', {
          node: 'n1',
          display_node: 'n1',
          prompt_id: 'orphan',
          output: {},
        }),
      ).not.toThrow()
      expect(store.activeJob).toBeUndefined()
    })
  })

  describe('execution_success', () => {
    it('clears active job and progress state', () => {
      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })

      fire('execution_success', { prompt_id: 'job-1', timestamp: 0 })

      expect(store.activeJobId).toBeNull()
      expect(store.queuedJobs['job-1']).toBeUndefined()
    })

    it('does not track success for jobs this client did not queue', () => {
      fire('execution_success', { prompt_id: 'foreign-job', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).not.toHaveBeenCalled()
      expect(useTelemetry()?.trackSharedWorkflowRun).not.toHaveBeenCalled()
    })

    it('tracks shared workflow run when the queued workflow has share attribution', () => {
      const workflow = createQueuedWorkflow()
      workflow.shareId = 'share-1'
      store.storeJob({
        nodes: ['a'],
        id: 'job-1',
        promptOutput: {
          a: createPromptNode('Node A', 'NodeA'),
        },
        workflow,
        mode: 'graph',
      })
      fire('execution_start', { prompt_id: 'job-1', timestamp: 0 })

      fire('execution_success', { prompt_id: 'job-1', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).toHaveBeenCalledWith({
        jobId: 'job-1',
        is_template: false,
        is_app: false,
        is_app_mode: false,
      })
      expect(useTelemetry()?.trackSharedWorkflowRun).toHaveBeenCalledWith({
        job_id: 'job-1',
        share_id: 'share-1',
        view_mode: 'graph',
        is_app_mode: false,
      })
    })

    it('tracks shared workflow run from the success event job', () => {
      const workflow = createQueuedWorkflow()
      workflow.shareId = 'share-1'
      store.storeJob({
        nodes: ['a'],
        id: 'job-1',
        promptOutput: {
          a: createPromptNode('Node A', 'NodeA'),
        },
        workflow,
        mode: 'graph',
      })

      fire('execution_success', { prompt_id: 'job-1', timestamp: 0 })

      expect(useTelemetry()?.trackSharedWorkflowRun).toHaveBeenCalledWith({
        job_id: 'job-1',
        share_id: 'share-1',
        view_mode: 'graph',
        is_app_mode: false,
      })
    })

    it('attributes shared workflow run to queue-time mode, not completion-time mode', () => {
      const workflow = createQueuedWorkflow()
      workflow.shareId = 'share-1'
      store.storeJob({
        nodes: ['a'],
        id: 'job-1',
        promptOutput: {
          a: createPromptNode('Node A', 'NodeA'),
        },
        workflow,
        mode: 'graph',
      })

      vi.spyOn(useAppMode().mode, 'value', 'get').mockReturnValue('app')
      vi.spyOn(useAppMode().isAppMode, 'value', 'get').mockReturnValue(true)
      fire('execution_success', { prompt_id: 'job-1', timestamp: 0 })

      expect(useTelemetry()?.trackSharedWorkflowRun).toHaveBeenCalledWith({
        job_id: 'job-1',
        share_id: 'share-1',
        view_mode: 'graph',
        is_app_mode: false,
      })
    })

    it('attributes shared workflow run to the passed mode, not the workflow current mode', () => {
      const workflow = createQueuedWorkflow()
      workflow.shareId = 'share-1'
      workflow.activeMode = 'graph'
      store.storeJob({
        nodes: ['a'],
        id: 'job-1',
        promptOutput: {
          a: createPromptNode('Node A', 'NodeA'),
        },
        workflow,
        mode: 'app',
      })

      fire('execution_success', { prompt_id: 'job-1', timestamp: 0 })

      expect(useTelemetry()?.trackSharedWorkflowRun).toHaveBeenCalledWith({
        job_id: 'job-1',
        share_id: 'share-1',
        view_mode: 'app',
        is_app_mode: true,
      })
    })

    it('preserves snapshotted search_id and workflow context across canvas tab switches into execution_success', () => {
      const searchWorkflow = fromPartial<LoadedComfyWorkflow>({
        activeState: { id: 'workflow-search', extra: { linearMode: true } },
        initialState: { id: 'workflow-search', extra: { linearMode: true } },
        path: 'workflows/flux_inpaint.app.json',
        filename: 'flux_inpaint',
        fullFilename: 'flux_inpaint.app.json',
        initialMode: 'app',
        searchId: 'search-id-tab-1',
        searchSessionId: 'search-session-1',
      })
      const otherTabWorkflow = fromPartial<LoadedComfyWorkflow>({
        activeState: { id: 'workflow-other' },
        initialState: { id: 'workflow-other' },
        path: 'workflows/custom_blank.json',
        filename: 'custom_blank',
        fullFilename: 'custom_blank.json',
        initialMode: 'graph',
      })
      useWorkflowStore().activeWorkflow = searchWorkflow

      store.storeJob({
        nodes: ['a'],
        id: 'job-search-1',
        promptOutput: {
          a: createPromptNode('Node A', 'NodeA'),
        },
        workflow: searchWorkflow,
        mode: 'app',
        executionSnapshot: {
          workflow_name: 'flux_inpaint.app',
          is_template: true,
          is_app: true,
          is_app_mode: true,
          search_id: 'search-id-tab-1',
          search_session_id: 'search-session-1',
        },
      })

      useWorkflowStore().activeWorkflow = otherTabWorkflow
      searchWorkflow.searchId = undefined
      searchWorkflow.searchSessionId = undefined

      fire('execution_start', { prompt_id: 'job-search-1', timestamp: 0 })
      fire('execution_success', { prompt_id: 'job-search-1', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).toHaveBeenCalledWith({
        jobId: 'job-search-1',
        workflow_name: 'flux_inpaint.app',
        is_template: true,
        is_app: true,
        is_app_mode: true,
        search_id: 'search-id-tab-1',
        search_session_id: 'search-session-1',
      })

      store.storeJob({
        nodes: ['b'],
        id: 'job-other-2',
        promptOutput: {
          b: createPromptNode('Node B', 'NodeB'),
        },
        workflow: otherTabWorkflow,
        mode: 'graph',
      })
      fire('execution_success', { prompt_id: 'job-other-2', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).toHaveBeenLastCalledWith({
        jobId: 'job-other-2',
        is_template: false,
        is_app: false,
        is_app_mode: false,
      })
    })

    it('omits private workflow_name on execution_error when is_template is false and keeps it for templates', () => {
      const privateWorkflow = fromPartial<LoadedComfyWorkflow>({
        activeState: { id: 'workflow-private' },
        initialState: { id: 'workflow-private' },
        path: 'workflows/secret_client_brief.json',
        filename: 'secret_client_brief',
        fullFilename: 'secret_client_brief.json',
        initialMode: 'graph',
      })
      const templateWorkflow = fromPartial<LoadedComfyWorkflow>({
        activeState: { id: 'workflow-template' },
        initialState: { id: 'workflow-template' },
        path: 'workflows/flux_dev.json',
        filename: 'flux_dev',
        fullFilename: 'flux_dev.json',
        initialMode: 'graph',
        templateName: 'flux_dev',
      })

      Object.assign(useWorkflowStore(), {
        openWorkflows: [privateWorkflow, templateWorkflow],
      })

      store.storeJob({
        nodes: ['a'],
        id: 'job-err-private',
        promptOutput: { a: createPromptNode('Node A', 'NodeA') },
        workflow: privateWorkflow,
        mode: 'graph',
      })
      fire('execution_error', {
        prompt_id: 'job-err-private',
        node_id: 'a',
        node_type: 'NodeA',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })

      expect(useTelemetry()?.trackExecutionError).toHaveBeenLastCalledWith(
        expect.objectContaining({
          jobId: 'job-err-private',
          is_template: false,
          is_app: false,
          is_app_mode: false,
        }),
      )
      expect(
        vi.mocked(useTelemetry()!.trackExecutionError).mock.lastCall?.[0],
      ).not.toHaveProperty('workflow_name')

      store.storeJob({
        nodes: ['b'],
        id: 'job-err-template',
        promptOutput: { b: createPromptNode('Node B', 'NodeB') },
        workflow: templateWorkflow,
        mode: 'graph',
      })
      fire('execution_error', {
        prompt_id: 'job-err-template',
        node_id: 'b',
        node_type: 'NodeB',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })

      expect(useTelemetry()?.trackExecutionError).toHaveBeenLastCalledWith(
        expect.objectContaining({
          jobId: 'job-err-template',
          workflow_name: 'flux_dev',
          is_template: true,
        }),
      )
    })

    it('defers execution_success attribution until storeJob attaches snapshot when WS finishes first during an in-flight submission', () => {
      const workflow = createQueuedWorkflow('flux_inpaint.app')
      workflow.searchId = 'search-early-1'
      workflow.searchSessionId = 'session-early-1'

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'job-early-1', timestamp: 0 })
      fire('execution_success', { prompt_id: 'job-early-1', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).not.toHaveBeenCalled()

      store.storeJob({
        nodes: ['a'],
        id: 'job-early-1',
        promptOutput: {
          a: createPromptNode('Node A', 'NodeA'),
        },
        workflow,
        mode: 'app',
        executionSnapshot: {
          workflow_name: 'flux_inpaint.app',
          is_template: true,
          is_app: true,
          is_app_mode: true,
          search_id: 'search-early-1',
          search_session_id: 'session-early-1',
        },
      })
      store.endQueueSubmission()

      vi.advanceTimersByTime(5_000)

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-early-1',
        workflow_name: 'flux_inpaint.app',
        is_template: true,
        is_app: true,
        is_app_mode: true,
        search_id: 'search-early-1',
        search_session_id: 'session-early-1',
      })
      expect(store.queuedJobs['job-early-1']).toBeUndefined()
    })

    it('emits execution_success and execution_error immediately for agent-started or pre-reload runs when no submission is in flight', () => {
      const agentWorkflow = fromPartial<LoadedComfyWorkflow>({
        activeState: { id: 'workflow-agent' },
        initialState: { id: 'workflow-agent' },
        path: 'workflows/agent_run.json',
        filename: 'agent_run',
        fullFilename: 'agent_run.json',
        initialMode: 'graph',
      })
      Object.assign(useWorkflowStore(), { openWorkflows: [agentWorkflow] })

      fire('execution_start', { prompt_id: 'job-pre-reload', timestamp: 0 })
      fire('execution_success', { prompt_id: 'job-pre-reload', timestamp: 0 })

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-pre-reload',
      })

      store.registerJobOwner('job-agent-err', agentWorkflow)
      fire('execution_error', {
        prompt_id: 'job-agent-err',
        node_id: '4',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })

      expect(
        useTelemetry()?.trackExecutionError,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          jobId: 'job-agent-err',
          nodeId: '4',
          nodeType: 'KSampler',
        }),
      )
    })

    it('settles confirmed execution_success when POST metadata never arrives without leaking another active tab', () => {
      const otherTabWorkflow = createQueuedWorkflow('other_search_tab')
      otherTabWorkflow.searchId = 'search-other-tab'
      otherTabWorkflow.searchSessionId = 'session-other-tab'
      useWorkflowStore().activeWorkflow = otherTabWorkflow

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'job-no-post-1', timestamp: 0 })
      fire('execution_success', { prompt_id: 'job-no-post-1', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).not.toHaveBeenCalled()

      vi.advanceTimersByTime(5_000)
      store.endQueueSubmission()

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-no-post-1',
      })
    })

    it('settles pending execution_success immediately when an in-flight submission finishes without storing job metadata', () => {
      const otherTabWorkflow = createQueuedWorkflow('other_search_tab')
      otherTabWorkflow.searchId = 'search-other-tab'
      useWorkflowStore().activeWorkflow = otherTabWorkflow

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'job-post-fail-1', timestamp: 0 })
      fire('execution_success', { prompt_id: 'job-post-fail-1', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).not.toHaveBeenCalled()

      store.endQueueSubmission()

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-post-fail-1',
      })
    })

    it('emits execution_success and execution_error immediately for agent-owned jobs even while an unrelated page submission is in flight', () => {
      const agentWorkflow = fromPartial<LoadedComfyWorkflow>({
        activeState: { id: 'workflow-agent-concurrent' },
        initialState: { id: 'workflow-agent-concurrent' },
        path: 'workflows/agent_concurrent.json',
        filename: 'agent_concurrent',
        fullFilename: 'agent_concurrent.json',
        initialMode: 'graph',
      })
      Object.assign(useWorkflowStore(), { openWorkflows: [agentWorkflow] })

      store.beginQueueSubmission()
      store.registerJobOwner('agent-job-1', agentWorkflow)
      fire('execution_start', { prompt_id: 'agent-job-1', timestamp: 0 })
      fire('execution_success', { prompt_id: 'agent-job-1', timestamp: 0 })

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'agent-job-1',
      })

      store.registerJobOwner('agent-job-err', agentWorkflow)
      fire('execution_error', {
        prompt_id: 'agent-job-err',
        node_id: '5',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })

      expect(
        useTelemetry()?.trackExecutionError,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          jobId: 'agent-job-err',
          nodeId: '5',
          nodeType: 'KSampler',
        }),
      )

      store.endQueueSubmission()
    })

    it('keeps external agent job identity across unbindExecutionEvents and remount during an unrelated in-flight submission', () => {
      const agentWorkflow = createQueuedWorkflow('workflows/agent_remount.json')
      Object.assign(useWorkflowStore(), { openWorkflows: [agentWorkflow] })

      store.registerJobOwner('agent-remount-success', agentWorkflow)
      store.registerJobOwner('agent-remount-err', agentWorkflow)
      store.beginQueueSubmission()
      store.unbindExecutionEvents()
      store.bindExecutionEvents()

      fire('execution_start', {
        prompt_id: 'agent-remount-success',
        timestamp: 0,
      })
      fire('execution_success', {
        prompt_id: 'agent-remount-success',
        timestamp: 0,
      })

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'agent-remount-success',
      })

      fire('execution_error', {
        prompt_id: 'agent-remount-err',
        node_id: '6',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })

      expect(
        useTelemetry()?.trackExecutionError,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          jobId: 'agent-remount-err',
          nodeId: '6',
          nodeType: 'KSampler',
        }),
      )

      store.endQueueSubmission()
    })

    it('emits execution_success and execution_error immediately for pre-reload jobs even when a later unrelated submission is in flight', () => {
      const workflow = createQueuedWorkflow('workflows/pre_reload.json')
      Object.assign(useWorkflowStore(), { openWorkflows: [workflow] })

      fire('execution_start', { prompt_id: 'pre-reload-A', timestamp: 0 })
      fire('execution_start', { prompt_id: 'pre-reload-err-A', timestamp: 0 })
      store.ensureSessionWorkflowPath('pre-reload-err-A', workflow.path)

      store.beginQueueSubmission()

      fire('execution_success', { prompt_id: 'pre-reload-A', timestamp: 0 })
      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'pre-reload-A',
      })

      fire('execution_error', {
        prompt_id: 'pre-reload-err-A',
        node_id: '8',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })
      expect(
        useTelemetry()?.trackExecutionError,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          jobId: 'pre-reload-err-A',
          nodeId: '8',
          nodeType: 'KSampler',
        }),
      )

      store.endQueueSubmission()
    })

    it('still defers page-job search attribution when the first queue list arrives while that submission is in flight', () => {
      const workflow = createQueuedWorkflow('workflows/late_queue_list.json')
      workflow.searchId = 'search-late-queue-1'
      workflow.searchSessionId = 'session-late-queue-1'

      store.beginQueueSubmission()
      store.recordJobIdsAtLoad(['job-late-queue-1'])
      fire('execution_start', { prompt_id: 'job-late-queue-1', timestamp: 0 })
      fire('execution_success', { prompt_id: 'job-late-queue-1', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).not.toHaveBeenCalled()

      store.storeJob({
        nodes: ['a'],
        id: 'job-late-queue-1',
        promptOutput: { a: createPromptNode('Node A', 'NodeA') },
        workflow,
        mode: 'graph',
        executionSnapshot: {
          workflow_name: 'late_queue_list',
          is_template: true,
          is_app: false,
          is_app_mode: false,
          search_id: 'search-late-queue-1',
          search_session_id: 'session-late-queue-1',
        },
      })
      store.endQueueSubmission()
      vi.advanceTimersByTime(5_000)

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-late-queue-1',
        workflow_name: 'late_queue_list',
        is_template: true,
        is_app: false,
        is_app_mode: false,
        search_id: 'search-late-queue-1',
        search_session_id: 'session-late-queue-1',
      })
    })

    it('emits execution_success immediately for a load-listed pre-reload job whose first socket event arrives during a later submission', () => {
      store.recordJobIdsAtLoad(['pre-reload-listed'])

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'pre-reload-listed', timestamp: 0 })
      fire('execution_success', {
        prompt_id: 'pre-reload-listed',
        timestamp: 0,
      })

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'pre-reload-listed',
      })

      store.endQueueSubmission()
    })

    function fireUnownedError(promptId: string) {
      fire('execution_error', {
        prompt_id: promptId,
        node_id: '1',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })
    }

    function fillUnownedErrorBuffer(prefix: string, count: number) {
      for (let i = 1; i <= count; i++) {
        fireUnownedError(`${prefix}-${i}`)
      }
    }

    it('releases retained non-page job identities when unowned errors are evicted, unbound, or forgotten', () => {
      fire('execution_start', { prompt_id: 'unowned-0', timestamp: 0 })
      fireUnownedError('unowned-0')
      fillUnownedErrorBuffer('unowned', MAX_PROGRESS_JOBS)

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'unowned-0', timestamp: 0 })
      fire('execution_success', { prompt_id: 'unowned-0', timestamp: 0 })
      expect(useTelemetry()?.trackExecutionSuccess).not.toHaveBeenCalled()
      store.endQueueSubmission()
      expect(useTelemetry()?.trackExecutionSuccess).toHaveBeenCalledTimes(1)

      fire('execution_start', { prompt_id: 'unowned-unbind', timestamp: 0 })
      fireUnownedError('unowned-unbind')
      store.unbindExecutionEvents()
      store.bindExecutionEvents()

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'unowned-unbind', timestamp: 0 })
      fire('execution_success', { prompt_id: 'unowned-unbind', timestamp: 0 })
      expect(useTelemetry()?.trackExecutionSuccess).toHaveBeenCalledTimes(1)
      store.endQueueSubmission()
      expect(useTelemetry()?.trackExecutionSuccess).toHaveBeenCalledTimes(2)

      fire('execution_start', { prompt_id: 'pre-switch', timestamp: 0 })
      store.forgetAllJobs()

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'pre-switch', timestamp: 0 })
      fire('execution_success', { prompt_id: 'pre-switch', timestamp: 0 })
      expect(useTelemetry()?.trackExecutionSuccess).toHaveBeenCalledTimes(2)
      store.endQueueSubmission()
      expect(useTelemetry()?.trackExecutionSuccess).toHaveBeenCalledTimes(3)
    })

    it('emits execution_success immediately for a stored job with failed-capture null snapshot while another submission is in flight', () => {
      const workflow = createQueuedWorkflow('failed_capture')
      store.storeJob({
        nodes: ['a'],
        id: 'job-null',
        promptOutput: { a: createPromptNode('Node A', 'NodeA') },
        workflow,
        mode: 'graph',
        executionSnapshot: null,
      })

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'job-null', timestamp: 0 })
      fire('execution_success', { prompt_id: 'job-null', timestamp: 0 })

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-null',
      })

      store.endQueueSubmission()
    })

    it('retains in-flight submission deferral across unbindExecutionEvents and remount so storeJob attaches search attribution', () => {
      const workflow = createQueuedWorkflow('flux_remount')
      workflow.searchId = 'search-A'
      workflow.searchSessionId = 'session-A'

      store.beginQueueSubmission()
      store.unbindExecutionEvents()
      store.bindExecutionEvents()

      fire('execution_start', { prompt_id: 'job-remount-1', timestamp: 0 })
      fire('execution_success', { prompt_id: 'job-remount-1', timestamp: 0 })

      expect(useTelemetry()?.trackExecutionSuccess).not.toHaveBeenCalled()

      store.storeJob({
        nodes: ['a'],
        id: 'job-remount-1',
        promptOutput: { a: createPromptNode('Node A', 'NodeA') },
        workflow,
        mode: 'graph',
        executionSnapshot: {
          workflow_name: 'flux_remount',
          is_template: true,
          is_app: false,
          is_app_mode: false,
          search_id: 'search-A',
          search_session_id: 'session-A',
        },
      })
      store.endQueueSubmission()

      vi.advanceTimersByTime(5_000)

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-remount-1',
        workflow_name: 'flux_remount',
        is_template: true,
        is_app: false,
        is_app_mode: false,
        search_id: 'search-A',
        search_session_id: 'session-A',
      })
    })

    it('keeps error UI immediate while deferring execution_error telemetry until storeJob attaches snapshot during an in-flight submission', () => {
      const workflowA = fromPartial<LoadedComfyWorkflow>({
        instanceId: 'wf-early-err-instance',
        activeState: { id: 'workflow-early-err' },
        initialState: { id: 'workflow-early-err' },
        path: 'workflows/flux_dev.json',
        filename: 'flux_dev',
        fullFilename: 'flux_dev.json',
        initialMode: 'graph',
        templateName: 'flux_dev',
        searchId: 'search-A',
        searchSessionId: 'session-A',
      })
      Object.assign(useWorkflowStore(), { openWorkflows: [workflowA] })

      store.beginQueueSubmission()
      store.ensureSessionWorkflowPath(
        'job-early-err',
        workflowA.path,
        workflowA.instanceId,
      )
      fire('execution_error', {
        prompt_id: 'job-early-err',
        node_id: '7',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })

      expect(
        useExecutionErrorStore().executionErrorFor(
          toRootGraphId('workflow-early-err'),
        ),
      ).toMatchObject({ prompt_id: 'job-early-err', node_id: '7' })
      expect(useTelemetry()?.trackExecutionError).not.toHaveBeenCalled()

      store.storeJob({
        nodes: ['7'],
        id: 'job-early-err',
        promptOutput: { '7': createPromptNode('KSampler', 'KSampler') },
        workflow: workflowA,
        mode: 'graph',
        executionSnapshot: {
          workflow_name: 'flux_dev',
          is_template: true,
          is_app: false,
          is_app_mode: false,
          search_id: 'search-A',
          search_session_id: 'session-A',
        },
      })
      store.endQueueSubmission()

      vi.advanceTimersByTime(5_000)

      expect(
        useTelemetry()?.trackExecutionError,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          jobId: 'job-early-err',
          nodeId: '7',
          nodeType: 'KSampler',
          workflow_name: 'flux_dev',
          is_template: true,
          search_id: 'search-A',
          search_session_id: 'session-A',
        }),
      )
      expect(store.queuedJobs['job-early-err']).toBeUndefined()
    })

    it('settles deferred execution_error when POST metadata never arrives without leaking another active tab', () => {
      const workflowA = fromPartial<LoadedComfyWorkflow>({
        instanceId: 'wf-early-err-unsettled-instance',
        activeState: { id: 'workflow-early-err-unsettled' },
        initialState: { id: 'workflow-early-err-unsettled' },
        path: 'workflows/custom_a.json',
        filename: 'custom_a',
        fullFilename: 'custom_a.json',
        initialMode: 'graph',
      })
      const otherTabWorkflow = createQueuedWorkflow('other_search_tab')
      otherTabWorkflow.searchId = 'search-other-tab'
      Object.assign(useWorkflowStore(), {
        openWorkflows: [workflowA, otherTabWorkflow],
        activeWorkflow: otherTabWorkflow,
      })

      store.beginQueueSubmission()
      store.ensureSessionWorkflowPath(
        'job-early-err-no-post',
        workflowA.path,
        workflowA.instanceId,
      )
      fire('execution_error', {
        prompt_id: 'job-early-err-no-post',
        node_id: '9',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })

      expect(useTelemetry()?.trackExecutionError).not.toHaveBeenCalled()

      vi.advanceTimersByTime(5_000)
      store.endQueueSubmission()

      expect(
        useTelemetry()?.trackExecutionError,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          jobId: 'job-early-err-no-post',
          nodeId: '9',
          nodeType: 'KSampler',
        }),
      )
      expect(
        vi.mocked(useTelemetry()!.trackExecutionError).mock.lastCall?.[0],
      ).not.toHaveProperty('search_id')
    })

    it('settles pending execution_success on unbindExecutionEvents without dropping confirmed telemetry or double-emitting', () => {
      const otherTabWorkflow = createQueuedWorkflow('other_search_tab')
      otherTabWorkflow.searchId = 'search-other-tab'
      useWorkflowStore().activeWorkflow = otherTabWorkflow

      store.beginQueueSubmission()
      fire('execution_start', { prompt_id: 'job-unbind-success', timestamp: 0 })
      fire('execution_success', {
        prompt_id: 'job-unbind-success',
        timestamp: 0,
      })

      expect(useTelemetry()?.trackExecutionSuccess).not.toHaveBeenCalled()

      store.unbindExecutionEvents()
      store.endQueueSubmission()
      vi.advanceTimersByTime(5_000)

      expect(
        useTelemetry()?.trackExecutionSuccess,
      ).toHaveBeenCalledExactlyOnceWith({
        jobId: 'job-unbind-success',
      })
    })

    it('settles pending execution_error on unbindExecutionEvents without leaking active tab or double-emitting', () => {
      const workflowA = fromPartial<LoadedComfyWorkflow>({
        instanceId: 'wf-unbind-err-instance',
        activeState: { id: 'workflow-unbind-err' },
        initialState: { id: 'workflow-unbind-err' },
        path: 'workflows/custom_unbind.json',
        filename: 'custom_unbind',
        fullFilename: 'custom_unbind.json',
        initialMode: 'graph',
      })
      const otherTabWorkflow = createQueuedWorkflow('other_search_tab')
      otherTabWorkflow.searchId = 'search-other-tab'
      Object.assign(useWorkflowStore(), {
        openWorkflows: [workflowA, otherTabWorkflow],
        activeWorkflow: otherTabWorkflow,
      })

      store.beginQueueSubmission()
      store.ensureSessionWorkflowPath(
        'job-unbind-err',
        workflowA.path,
        workflowA.instanceId,
      )
      fire('execution_error', {
        prompt_id: 'job-unbind-err',
        node_id: '11',
        node_type: 'KSampler',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        executed: [],
        traceback: [],
        current_inputs: {},
        current_outputs: {},
        timestamp: 0,
      })

      expect(useTelemetry()?.trackExecutionError).not.toHaveBeenCalled()

      store.unbindExecutionEvents()
      store.endQueueSubmission()
      vi.advanceTimersByTime(5_000)

      expect(
        useTelemetry()?.trackExecutionError,
      ).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          jobId: 'job-unbind-err',
          nodeId: '11',
          nodeType: 'KSampler',
        }),
      )
      expect(
        vi.mocked(useTelemetry()!.trackExecutionError).mock.lastCall?.[0],
      ).not.toHaveProperty('search_id')
    })
  })

  describe('progress', () => {
    it('sets _executingNodeProgress from the event payload (RAF-batched)', () => {
      const payload = { value: 3, max: 10, prompt_id: 'job-1', node: 'n1' }

      fire('progress', payload)
      // RAF-batched: not applied synchronously
      expect(store._executingNodeProgress).toBeNull()

      vi.advanceTimersToNextFrame()

      expect(store._executingNodeProgress).toEqual(payload)
    })
  })

  describe('status', () => {
    it('reads clientId from api once and stops listening', async () => {
      const apiModule = await import('@/scripts/api')

      fire('status', { exec_info: { queue_remaining: 0 } })

      expect(store.clientId).toBe('test-client')
      expect(apiModule.api.removeEventListener).toHaveBeenCalledWith(
        'status',
        expect.any(Function),
      )
    })
  })

  describe('execution_error', () => {
    it('routes a service-level error (no node_id) to the prompt error store', () => {
      const errorStore = useExecutionErrorStore()
      storeVisibleJob('job-1')

      fire('execution_error', {
        prompt_id: 'job-1',
        node_id: null,
        exception_type: 'StagnationError',
        exception_message: 'Job has stagnated',
        traceback: ['line 1', 'line 2'],
      })

      expect(errorStore.promptErrorFor(VISIBLE_ROOT)).toMatchObject({
        type: 'StagnationError',
        message: 'StagnationError: Job has stagnated',
        details: 'line 1\nline 2',
      })
    })

    it('routes a runtime error (with node_id) to lastExecutionError', () => {
      const errorStore = useExecutionErrorStore()
      storeVisibleJob('job-1')

      fire('execution_error', {
        prompt_id: 'job-1',
        node_id: 'n1',
        node_type: 'KSampler',
        exception_type: 'RuntimeError',
        exception_message: 'CUDA OOM',
        traceback: [],
      })

      expect(errorStore.executionErrorFor(VISIBLE_ROOT)).toMatchObject({
        prompt_id: 'job-1',
        node_id: 'n1',
        exception_message: 'CUDA OOM',
      })
    })

    it('keeps a background workflow runtime error out of the overlay and dialog', () => {
      useSettingStore().settingValues['Comfy.RightSidePanel.ShowErrorsTab'] =
        false
      storeVisibleJob('job-1')
      useCanvasStore().currentGraph = new LGraph()

      fire('execution_error', {
        prompt_id: 'job-1',
        node_id: 'n1',
        node_type: 'KSampler',
        exception_type: 'RuntimeError',
        exception_message: 'CUDA OOM',
        traceback: [],
      })

      expect(useExecutionErrorStore().executionErrorFor(VISIBLE_ROOT)).not.toBe(
        null,
      )
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(VISIBLE_ROOT)).toBe(
        false,
      )
      expect(useDialogStore().dialogStack).toEqual([])
    })

    it('keeps a subscription precondition (no node_id) out of the error panel', () => {
      const errorStore = useExecutionErrorStore()

      fire('execution_error', {
        prompt_id: 'job-1',
        node_id: null,
        exception_type: 'InactiveSubscriptionError',
        exception_message:
          'User has no active subscription. Please subscribe to a plan to continue.',
        traceback: [],
      })

      expect(errorStore.executionErrorFor(VISIBLE_ROOT)).toBeNull()
      expect(errorStore.promptErrorFor(VISIBLE_ROOT)).toBeNull()
      expect(errorStore.nodeErrorsFor(VISIBLE_ROOT)).toBeNull()
    })

    it('keeps a sign-in precondition out of the error panel', () => {
      const errorStore = useExecutionErrorStore()

      fire('execution_error', {
        prompt_id: 'job-1',
        node_id: 'n1',
        node_type: 'ApiNode',
        exception_type: 'RuntimeError',
        exception_message: 'Unauthorized: Please login first to use this node.',
        traceback: [],
      })

      expect(errorStore.executionErrorFor(VISIBLE_ROOT)).toBeNull()
      expect(errorStore.promptErrorFor(VISIBLE_ROOT)).toBeNull()
    })

    it('keeps a runtime credit precondition at a node out of the error panel', () => {
      const errorStore = useExecutionErrorStore()

      fire('execution_error', {
        prompt_id: 'job-1',
        node_id: 'n1',
        node_type: 'PartnerApiNode',
        exception_type: 'InsufficientFundsError',
        exception_message:
          'Payment Required: Please add credits to your account to use this node.',
        traceback: [],
      })

      expect(errorStore.executionErrorFor(VISIBLE_ROOT)).toBeNull()
      expect(errorStore.promptErrorFor(VISIBLE_ROOT)).toBeNull()
    })

    it('still routes an ordinary node runtime error to the error panel', () => {
      const errorStore = useExecutionErrorStore()
      storeVisibleJob('job-1')

      fire('execution_error', {
        prompt_id: 'job-1',
        node_id: 'n1',
        node_type: 'KSampler',
        exception_type: 'RuntimeError',
        exception_message: 'Something unrelated broke',
        traceback: [],
      })

      expect(errorStore.executionErrorFor(VISIBLE_ROOT)).not.toBeNull()
    })
  })

  describe('unbindExecutionEvents', () => {
    it('removes every listener registered by bindExecutionEvents', async () => {
      const apiModule = await import('@/scripts/api')

      const events = [
        'execution_start',
        'execution_cached',
        'execution_interrupted',
        'execution_success',
        'executed',
        'progress',
        'progress_state',
        'execution_error',
        'execution_warning',
        'prompt_outputs_skipped',
      ]

      store.unbindExecutionEvents()

      for (const event of events) {
        expect(apiModule.api.removeEventListener).toHaveBeenCalledWith(
          event,
          expect.any(Function),
        )
      }
    })
  })
})

describe('useExecutionStore - frames from a background workflow', () => {
  let store: ReturnType<typeof useExecutionStore>

  function createOpenWorkflow(name: string) {
    return fromPartial<LoadedComfyWorkflow>({
      activeState: { id: `${name}-graph` },
      initialState: { id: `${name}-graph` },
      path: `workflows/${name}.json`,
      instanceId: `${name}-instance`,
    })
  }

  const visibleWorkflow = createOpenWorkflow('visible')
  const backgroundWorkflow = createOpenWorkflow('background')

  function fire(event: string, detail: unknown) {
    apiEvents.dispatchEvent(new CustomEvent(event, { detail }))
  }

  function fireProgressState(jobId: string, nodeId: string) {
    fire('progress_state', {
      prompt_id: jobId,
      nodes: {
        [nodeId]: {
          value: 1,
          max: 10,
          state: 'running',
          node_id: nodeId,
          prompt_id: jobId,
          display_node_id: nodeId,
        },
      },
    })
    vi.advanceTimersToNextFrame()
  }

  function queueJob(jobId: string, workflow: LoadedComfyWorkflow) {
    store.storeJob({
      nodes: ['1'],
      id: jobId,
      promptOutput: { '1': createPromptNode('Node', 'Node') },
      workflow,
      mode: 'graph',
    })
  }

  beforeEach(() => {
    store = useExecutionStore()
    store.bindExecutionEvents()
    useWorkflowStore().activeWorkflow = visibleWorkflow
    Object.assign(useWorkflowStore(), {
      openWorkflows: [visibleWorkflow, backgroundWorkflow],
    })
    queueJob('job-visible', visibleWorkflow)
    queueJob('job-background', backgroundWorkflow)
  })

  it('focuses a background job started while idle without painting the canvas', () => {
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })
    fireProgressState('job-background', '1')

    expect(store.activeJobId).toBe('job-background')
    expect(store.nodeProgressStates).toEqual({})
    expect(store.getWorkflowStatus(backgroundWorkflow)).toBe('running')
    expect(store.getWorkflowStatus(visibleWorkflow)).toBeUndefined()
  })

  it('records background progress per job without painting the canvas', () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fireProgressState('job-visible', '1')
    fire('progress', { value: 2, max: 10, prompt_id: 'job-visible', node: '1' })
    vi.advanceTimersToNextFrame()

    fireProgressState('job-background', '1')
    fire('progress', {
      value: 9,
      max: 10,
      prompt_id: 'job-background',
      node: '1',
    })
    vi.advanceTimersToNextFrame()

    expect(store.nodeProgressStatesByJob['job-background']['1'].value).toBe(1)
    expect(store.nodeProgressStates['1'].prompt_id).toBe('job-visible')
    expect(store.executingNodeProgress).toBe(0.2)
  })

  it.for([
    ['executed', { node: '1', display_node: '1', output: {} }],
    ['execution_cached', { nodes: ['1'], timestamp: 0 }],
  ] as const)(
    'records a background %s frame on its own job, not the active one',
    ([event, detail]) => {
      fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })

      fire(event, { ...detail, prompt_id: 'job-background' })

      expect(store.activeJob?.nodes['1']).toBe(false)
      expect(store.queuedJobs['job-background'].nodes['1']).toBe(true)
    },
  )

  it('adopts the running job of a workflow when switching to its tab', async () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fireProgressState('job-visible', '1')
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })
    fireProgressState('job-background', '1')

    useWorkflowStore().activeWorkflow = backgroundWorkflow
    await nextTick()

    expect(store.activeJobId).toBe('job-background')
    expect(store.nodeProgressStates['1'].prompt_id).toBe('job-background')

    useWorkflowStore().activeWorkflow = visibleWorkflow
    await nextTick()

    expect(store.activeJobId).toBe('job-visible')
    expect(store.nodeProgressStates['1'].prompt_id).toBe('job-visible')
  })

  it("shows each job's warnings on its own root as focus follows the tab", async () => {
    const errorStore = useExecutionErrorStore()
    const visibleRoot = toRootGraphId('visible-graph')
    const backgroundRoot = toRootGraphId('background-graph')
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })
    fire('execution_warning', {
      prompt_id: 'job-visible',
      node: '1',
      text: 'A',
    })
    fire('execution_warning', {
      prompt_id: 'job-background',
      node: '1',
      text: 'B',
    })

    expect(errorStore.nodeWarningsFor(visibleRoot)).toEqual({ '1': ['A'] })

    useWorkflowStore().activeWorkflow = backgroundWorkflow
    await nextTick()

    expect(errorStore.nodeWarningsFor(backgroundRoot)).toEqual({ '1': ['B'] })
    expect(errorStore.nodeWarningsFor(visibleRoot)).toEqual({ '1': ['A'] })
  })

  it("keeps a finished run's warnings until the next run takes focus", () => {
    const errorStore = useExecutionErrorStore()
    const visibleRoot = toRootGraphId('visible-graph')
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_warning', {
      prompt_id: 'job-visible',
      node: '1',
      text: 'A',
    })
    fire('execution_success', { prompt_id: 'job-visible', timestamp: 0 })

    expect(errorStore.nodeWarningsFor(visibleRoot)).toEqual({ '1': ['A'] })

    queueJob('job-next', visibleWorkflow)
    fire('execution_start', { prompt_id: 'job-next', timestamp: 0 })

    expect(errorStore.nodeWarningsFor(visibleRoot)).toBeNull()
  })

  it('clears the canvas but keeps tracking the running job when switching to a workflow with no job', async () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fireProgressState('job-visible', '1')

    useWorkflowStore().activeWorkflow = backgroundWorkflow
    await nextTick()
    fire('progress', { value: 5, max: 10, prompt_id: 'job-visible', node: '1' })
    vi.advanceTimersToNextFrame()

    expect(store.nodeProgressStates).toEqual({})
    expect(store.activeJobId).toBe('job-visible')
    expect(store.isActiveWorkflowRunning).toBe(false)
    expect(store.executingNodeProgress).toBe(0.5)
  })

  it('focuses a job whose workflow is unknown without painting the canvas', () => {
    fire('execution_start', { prompt_id: 'job-elsewhere', timestamp: 0 })
    fireProgressState('job-elsewhere', '1')

    expect(store.activeJobId).toBe('job-elsewhere')
    expect(store.nodeProgressStates).toEqual({})
  })

  it('does not report a background job whose owner is known', () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })

    expect(store.activeJobId).toBe('job-visible')
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([
    ['execution_success', { timestamp: 0 }],
    [
      'execution_interrupted',
      { node_id: '1', node_type: 't', executed: [], timestamp: 0 },
    ],
    [
      'execution_error',
      {
        node_id: '1',
        node_type: 't',
        exception_message: 'boom',
        exception_type: 'RuntimeError',
        traceback: [],
        timestamp: 0,
      },
    ],
  ] as const)(
    'keeps painting the active job when a background job ends with %s',
    ([event, detail]) => {
      fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
      fireProgressState('job-visible', '1')
      fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })

      fire(event, { ...detail, prompt_id: 'job-background' })

      expect(store.activeJobId).toBe('job-visible')
      expect(store.nodeProgressStates['1'].prompt_id).toBe('job-visible')
      expect(store.queuedJobs['job-background']).toBeUndefined()
    },
  )

  it('shows the active node when a backend batch queues the same workflow again', () => {
    queueJob('job-first', visibleWorkflow)
    fire('execution_start', { prompt_id: 'job-first', timestamp: 0 })
    fireProgressState('job-first', '1')
    expect(store.executingNodeIds).toEqual(['1'])
    fire('execution_success', { prompt_id: 'job-first', timestamp: 0 })

    store.recordJobIdsAtLoad([])
    fire('execution_start', {
      prompt_id: 'job-second',
      timestamp: 0,
      workflow_id: 'visible-graph',
      workflow_instance_id: visibleWorkflow.instanceId,
    })
    fireProgressState('job-second', '1')

    expect(store.activeJobId).toBe('job-second')
    expect(store.nodeProgressStatesByJob['job-second']['1'].state).toBe(
      'running',
    )
    expect(store.executingNodeIds).toEqual(['1'])
  })

  it('routes re-queued progress to the correct tab when graph ids match', async () => {
    const duplicate = fromPartial<LoadedComfyWorkflow>({
      ...backgroundWorkflow,
      activeState: visibleWorkflow.activeState,
      initialState: visibleWorkflow.initialState,
    })
    Object.assign(useWorkflowStore(), {
      openWorkflows: [visibleWorkflow, duplicate],
    })
    store.recordJobIdsAtLoad([])
    fire('execution_start', {
      prompt_id: 'job-second',
      timestamp: 0,
      workflow_id: 'visible-graph',
      workflow_instance_id: duplicate.instanceId,
    })
    fireProgressState('job-second', '1')

    expect(store.nodeProgressStatesByJob['job-second']['1'].state).toBe(
      'running',
    )
    expect(store.executingNodeIds).toEqual([])

    useWorkflowStore().activeWorkflow = duplicate
    await nextTick()

    expect(store.activeJobId).toBe('job-second')
    expect(store.executingNodeIds).toEqual(['1'])
  })

  it('drops a background progress frame still queued when its job ends', () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })
    fire('progress_state', {
      prompt_id: 'job-background',
      nodes: {
        '1': {
          value: 1,
          max: 10,
          state: 'running',
          node_id: '1',
          prompt_id: 'job-background',
          display_node_id: '1',
        },
      },
    })

    fire('execution_success', { prompt_id: 'job-background', timestamp: 0 })
    vi.advanceTimersToNextFrame()

    expect(store.nodeProgressStatesByJob['job-background']).toBeUndefined()
    expect(store.runningJobIds).toEqual([])
  })

  it('drops a progress frame still queued when its job is forgotten', () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })
    fire('progress_state', {
      prompt_id: 'job-background',
      nodes: {
        '1': {
          value: 1,
          max: 10,
          state: 'running',
          node_id: '1',
          prompt_id: 'job-background',
          display_node_id: '1',
        },
      },
    })

    store.forgetFinishedJobs(['job-background'])
    vi.advanceTimersToNextFrame()

    expect(store.nodeProgressStatesByJob['job-background']).toBeUndefined()
    expect(store.activeJobId).toBe('job-visible')
  })

  it('applies each job snapshot queued in the same animation frame', () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })
    fire('progress_state', {
      prompt_id: 'job-visible',
      nodes: {
        '1': {
          value: 7,
          max: 10,
          state: 'running',
          node_id: '1',
          prompt_id: 'job-visible',
          display_node_id: '1',
        },
      },
    })
    fire('progress_state', {
      prompt_id: 'job-background',
      nodes: {
        '1': {
          value: 9,
          max: 10,
          state: 'running',
          node_id: '1',
          prompt_id: 'job-background',
          display_node_id: '1',
        },
      },
    })

    vi.advanceTimersToNextFrame()

    expect(store.nodeProgressStatesByJob['job-visible']['1'].value).toBe(7)
    expect(store.nodeProgressStatesByJob['job-background']['1'].value).toBe(9)
    expect(store.nodeProgressStates['1'].prompt_id).toBe('job-visible')
  })

  it('keeps a visible progress frame queued when a background job ends', () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })
    fire('progress_state', {
      prompt_id: 'job-visible',
      nodes: {
        '1': {
          value: 6,
          max: 10,
          state: 'running',
          node_id: '1',
          prompt_id: 'job-visible',
          display_node_id: '1',
        },
      },
    })
    fire('progress', {
      value: 6,
      max: 10,
      prompt_id: 'job-visible',
      node: '1',
    })

    fire('execution_success', { prompt_id: 'job-background', timestamp: 0 })
    vi.advanceTimersToNextFrame()

    expect(store.nodeProgressStates['1'].prompt_id).toBe('job-visible')
    expect(store.executingNodeProgress).toBe(0.6)
  })

  it('keeps the focused job when a later job starts', () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-late', timestamp: 0 })

    expect(store.activeJobId).toBe('job-visible')
  })

  it("hands focus to the active tab's newest job over a newer job elsewhere", () => {
    queueJob('job-visible-2', visibleWorkflow)
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-visible-2', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })

    fire('execution_success', { prompt_id: 'job-visible', timestamp: 0 })

    expect(store.activeJobId).toBe('job-visible-2')
  })

  it('hands focus to the newest job overall when the active tab has none', () => {
    fire('execution_start', { prompt_id: 'job-visible', timestamp: 0 })
    fire('execution_start', { prompt_id: 'job-background', timestamp: 0 })

    fire('execution_success', { prompt_id: 'job-visible', timestamp: 0 })

    expect(store.activeJobId).toBe('job-background')

    fire('execution_success', { prompt_id: 'job-background', timestamp: 0 })

    expect(store.activeJobId).toBeNull()
  })

  it('derives progress from finished frames for a job not queued here', () => {
    const node = (id: string, state: string) => ({
      value: 0,
      max: 1,
      state,
      node_id: id,
      prompt_id: 'job-elsewhere',
      display_node_id: id,
    })
    fire('progress_state', {
      prompt_id: 'job-elsewhere',
      nodes: {
        '1': node('1', 'finished'),
        '2': node('2', 'running'),
        '3': node('3', 'pending'),
        '4': node('4', 'finished'),
      },
    })
    vi.advanceTimersToNextFrame()
    store.queuedJobs['job-elsewhere'] = { nodes: { '1': true } }

    expect(store.executionProgressForJob('job-elsewhere')).toBe(0.5)
  })
})

describe('useExecutionStore - storeJob and workflow path tracking', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    store = useExecutionStore()
  })

  it('storeJob populates queuedJobs and tracks the workflow path', () => {
    const workflow = {
      activeState: { id: 'wf-1' },
      initialState: { id: 'wf-1' },
      path: '/workflows/foo.json',
    } as unknown as Parameters<typeof store.storeJob>[0]['workflow']

    store.storeJob({
      nodes: ['a', 'b'],
      id: 'job-1',
      promptOutput: {
        a: createPromptNode('Node A', 'NodeA'),
        b: createPromptNode('Node B', 'NodeB'),
      },
      workflow,
      mode: 'graph',
    })

    expect(store.queuedJobs['job-1']?.nodes).toEqual({ a: false, b: false })
    expect(store.queuedJobs['job-1']?.nodeLookup).toEqual({
      a: { title: 'Node A', type: 'NodeA' },
      b: { title: 'Node B', type: 'NodeB' },
    })
    expect(store.queuedJobs['job-1']?.workflow).toStrictEqual(workflow)
    expect(store.queuedJobs['job-1']?.shareId).toBeUndefined()
    expect(store.jobIdToSessionWorkflowPath.get('job-1')).toBe(
      '/workflows/foo.json',
    )
  })

  it('registerJobWorkflowIdMapping ignores empty inputs', () => {
    const workflow = fromPartial<LoadedComfyWorkflow>({
      activeState: { id: 'wf-1' },
      path: '/workflows/foo.json',
    })
    Object.assign(useWorkflowStore(), { openWorkflows: [workflow] })
    store.registerJobWorkflowIdMapping('job-1', 'wf-1')
    store.registerJobWorkflowIdMapping('', 'wf-2')
    store.registerJobWorkflowIdMapping('job-2', '')

    expect(store.openWorkflowForJob('job-1')).toStrictEqual(workflow)
    expect(store.openWorkflowForJob('')).toBeUndefined()
    expect(store.openWorkflowForJob('job-2')).toBeUndefined()
  })

  it('ensureSessionWorkflowPath is idempotent and updates on change', () => {
    store.ensureSessionWorkflowPath('job-1', '/a.json')
    store.ensureSessionWorkflowPath('job-1', '/a.json')
    store.ensureSessionWorkflowPath('job-1', '/b.json')

    expect(store.jobIdToSessionWorkflowPath.get('job-1')).toBe('/b.json')
  })
})
