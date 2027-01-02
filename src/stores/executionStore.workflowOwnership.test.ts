import { zeroUuid } from '@comfyorg/graph-model/uuid'
import { useTelemetry } from '@comfyorg/telemetry'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, toRaw } from 'vue'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useExecutionStore } from '@/stores/executionStore'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'

vi.mock(import('@/composables/useAppMode'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

const apiEvents: EventTarget = api

function workflow(path: string): LoadedComfyWorkflow {
  return createMockLoadedWorkflow({
    path,
    instanceId: `instance-${path}`,
    activeState: { id: 'shared-graph-id' },
    initialState: { id: 'shared-graph-id' },
  })
}

const workflowA = workflow('workflows/a.json')
const workflowB = workflow('workflows/b.json')
const uniqueWorkflow = createMockLoadedWorkflow({
  path: 'workflows/unique.json',
  instanceId: 'instance-unique',
  activeState: { id: 'unique-graph-id' },
  initialState: { id: 'unique-graph-id' },
})
const closedWorkflow = createMockLoadedWorkflow({
  path: 'workflows/closed.json',
  instanceId: 'instance-closed',
  activeState: { id: 'closed-graph-id' },
  initialState: { id: 'closed-graph-id' },
})

function promptNode() {
  return { inputs: {}, class_type: 'TestNode', _meta: { title: 'Node' } }
}

function openTabs(...workflows: LoadedComfyWorkflow[]) {
  const workflowStore = useWorkflowStore()
  for (const wf of workflows) {
    if (workflowStore.isOpen(wf)) continue
    workflowStore.attachWorkflow(wf, workflowStore.openWorkflows.length)
  }
}

describe('executionStore workflow ownership', () => {
  let store: ReturnType<typeof useExecutionStore>

  beforeEach(() => {
    openTabs(workflowA, workflowB)
    useWorkflowStore().activeWorkflow = workflowA
    store = useExecutionStore()
    store.bindExecutionEvents()
  })

  afterEach(() => {
    store.unbindExecutionEvents()
  })

  function queueJobFrom(jobId: string, wf: LoadedComfyWorkflow) {
    store.storeJob({
      nodes: ['1'],
      id: jobId,
      promptOutput: { '1': promptNode() },
      workflow: wf,
      mode: 'graph',
    })
  }

  function fire(event: string, detail: Record<string, unknown>) {
    apiEvents.dispatchEvent(new CustomEvent(event, { detail }))
  }

  it('does not separate two tabs by their shared graph id', () => {
    queueJobFrom('job-a', workflowA)
    queueJobFrom('job-b', workflowB)

    expect(store.rememberStampAndCheckActiveWorkflow('job-a')).toBe(true)
    expect(store.rememberStampAndCheckActiveWorkflow('job-b')).toBe(false)
  })

  it('rejects a frame that names no job at all', () => {
    expect(store.rememberStampAndCheckActiveWorkflow(undefined)).toBe(false)
  })

  describe('finding the open tab a job belongs to', () => {
    it.for<{
      name: string
      register: (s: ReturnType<typeof useExecutionStore>) => void
      expected: LoadedComfyWorkflow | undefined
    }>([
      {
        name: 'the workflow it was queued from',
        register: () => queueJobFrom('job', workflowB),
        expected: workflowB,
      },
      {
        name: 'the tab instance',
        register: (s) =>
          s.ensureSessionWorkflowPath(
            'job',
            'workflows/renamed.json',
            workflowB.instanceId,
          ),
        expected: workflowB,
      },
      {
        name: 'the session path',
        register: (s) => s.ensureSessionWorkflowPath('job', workflowB.path),
        expected: workflowB,
      },
      {
        name: 'a graph id only one tab holds',
        register: (s) => {
          openTabs(uniqueWorkflow)
          s.registerJobWorkflowIdMapping('job', 'unique-graph-id')
        },
        expected: uniqueWorkflow,
      },
      {
        name: 'the first tab, for a graph id two tabs share',
        register: (s) =>
          s.registerJobWorkflowIdMapping('job', 'shared-graph-id'),
        expected: workflowA,
      },
      {
        name: 'nothing, for a job whose tab is closed',
        register: () => queueJobFrom('job', closedWorkflow),
        expected: undefined,
      },
    ])('resolves $name', ({ register, expected }) => {
      register(store)

      expect(toRaw(store.openWorkflowForJob('job'))).toBe(expected)
    })
  })

  describe('the session path, when no tab instance is known', () => {
    it('places a job by the path it was queued from', () => {
      store.ensureSessionWorkflowPath('job-b', workflowB.path)

      expect(store.rememberStampAndCheckActiveWorkflow('job-b')).toBe(false)
      useWorkflowStore().activeWorkflow = workflowB
      expect(store.rememberStampAndCheckActiveWorkflow('job-b')).toBe(true)
    })

    it('loses to the tab instance when the two disagree', () => {
      queueJobFrom('job-a', workflowA)
      store.ensureSessionWorkflowPath(
        'job-a',
        workflowB.path,
        workflowA.instanceId,
      )

      useWorkflowStore().activeWorkflow = workflowB
      expect(
        store.rememberStampAndCheckActiveWorkflow('job-a'),
        'the instance still says A, so B does not own it',
      ).toBe(false)
    })
  })

  describe("the frame's own workflow id, when no per-tab mapping exists", () => {
    it('places a job queued before this page load', () => {
      expect(
        store.rememberStampAndCheckActiveWorkflow(
          'job-from-a-previous-page',
          'other-graph',
        ),
      ).toBe(false)
      expect(
        store.rememberStampAndCheckActiveWorkflow(
          'job-from-a-previous-page',
          'shared-graph-id',
        ),
      ).toBe(true)
    })

    it('does not place a job by the all-zero sentinel', () => {
      expect(
        store.rememberStampAndCheckActiveWorkflow(
          'job-on-a-fresh-graph',
          zeroUuid,
        ),
      ).toBe(false)
    })

    it('reaches the gate from a real progress_state frame', async () => {
      fire('progress_state', {
        prompt_id: 'job-elsewhere',
        workflow_id: 'other-graph',
        nodes: {
          '1': {
            value: 3,
            max: 10,
            state: 'running',
            node_id: '1',
            prompt_id: 'job-elsewhere',
          },
        },
      })
      await vi.waitFor(() =>
        expect(store.nodeProgressStatesByJob['job-elsewhere']).toBeDefined(),
      )

      expect(
        store.nodeProgressStates['1'],
        "a frame stamped with another graph's id does not reach the visible tab",
      ).toBeUndefined()
    })

    it('loses to the session path when the two disagree', () => {
      store.ensureSessionWorkflowPath('job-b', workflowB.path)

      expect(
        store.rememberStampAndCheckActiveWorkflow('job-b', 'shared-graph-id'),
        'the path says B owns it, even though the graph id matches A',
      ).toBe(false)
    })
  })

  describe('the stamp remembered from an earlier frame of the same job', () => {
    function foreignJobStarted(jobId: string, workflowId?: string) {
      fire('execution_start', {
        prompt_id: jobId,
        workflow_id: workflowId,
        timestamp: 1,
      })
      return jobId
    }

    it('places a job for a caller that holds no frame', () => {
      foreignJobStarted('job-elsewhere', 'other-graph')

      expect(
        store.rememberStampAndCheckActiveWorkflow('job-elsewhere'),
        'the stamp seen on execution_start still decides when no id is passed',
      ).toBe(false)
    })

    it('keeps the first stamp when a later frame disagrees', () => {
      foreignJobStarted('job-elsewhere', 'other-graph')

      store.rememberStampAndCheckActiveWorkflow(
        'job-elsewhere',
        'shared-graph-id',
      )

      expect(
        store.rememberStampAndCheckActiveWorkflow('job-elsewhere'),
        'the later stamp must not relabel the job onto the visible tab',
      ).toBe(false)
    })

    it('loses to the tab instance, which is still the strongest leg', () => {
      queueJobFrom('job-a', workflowA)
      store.rememberStampAndCheckActiveWorkflow('job-a', 'other-graph')

      useWorkflowStore().activeWorkflow = workflowB
      expect(
        store.rememberStampAndCheckActiveWorkflow('job-a'),
        'the instance says A, so the remembered stamp must not outrank it',
      ).toBe(false)
      useWorkflowStore().activeWorkflow = workflowA
      expect(store.rememberStampAndCheckActiveWorkflow('job-a')).toBe(true)
    })

    it('loses to the session path', () => {
      store.ensureSessionWorkflowPath('job-b', workflowB.path)
      store.rememberStampAndCheckActiveWorkflow('job-b', 'shared-graph-id')

      expect(
        store.rememberStampAndCheckActiveWorkflow('job-b'),
        'the path says B owns it, even though the remembered stamp matches A',
      ).toBe(false)
    })

    it('stops a tab switch from painting a foreign job', async () => {
      foreignJobStarted('job-elsewhere', 'other-graph')
      expect(store.queuedJobs['job-elsewhere']).toBeDefined()

      useWorkflowStore().activeWorkflow = workflowB
      await nextTick()

      expect(store.rememberStampAndCheckOutputOwner('job-elsewhere')).toBe(
        false,
      )
      expect(store.nodeProgressStates).toEqual({})
    })

    it('is forgotten with the job', () => {
      foreignJobStarted('job-focused', 'other-graph')
      foreignJobStarted('job-here', 'shared-graph-id')
      expect(store.rememberStampAndCheckActiveWorkflow('job-here')).toBe(true)

      store.forgetFinishedJobs(['job-here'])

      expect(store.rememberStampAndCheckActiveWorkflow('job-here')).toBe(false)
    })
  })

  it('keeps outputs of a job from before a reload on its loaded background tab', () => {
    ChangeTracker.init()
    openTabs(uniqueWorkflow)
    const job = { prompt_id: 'job-at-load', workflow_id: 'unique-graph-id' }
    store.recordJobIdsAtLoad([job.prompt_id])

    fire('progress_state', {
      ...job,
      nodes: { '1': { node_id: '1', state: 'running', value: 0, max: 1 } },
    })
    fire('executed', { ...job, node: '1', output: { text: ['done'] } })

    expect(uniqueWorkflow.changeTracker.nodeOutputs).toEqual({
      shared: { '1': { text: ['done'] } },
      instances: {},
    })
  })

  it('forgets cached job outputs of a subgraph host removed from its workflow', () => {
    const rootGraph = createTestRootGraph()
    const definition = createTestSubgraph({ rootGraph })
    rootGraph.subgraphs.set(definition.id, definition)
    const interior = new LGraphNode('SaveImage')
    definition.add(interior)
    const host = createTestSubgraphNode(definition, { id: 5 })
    rootGraph.add(host)
    const hostWorkflow = createMockLoadedWorkflow({
      path: 'workflows/host.json',
      instanceId: 'instance-host',
      activeState: { id: 'host-graph-id' },
      initialState: { id: 'host-graph-id' },
      graph: rootGraph,
    })
    openTabs(hostWorkflow)
    queueJobFrom('job-host', hostWorkflow)
    const interiorRun = `${host.id}:${interior.id}`
    fire('executed', {
      prompt_id: 'job-host',
      node: '1',
      output: { text: ['root'] },
    })
    fire('executed', {
      prompt_id: 'job-host',
      node: interiorRun,
      output: { text: ['interior'] },
    })

    rootGraph.remove(host)

    expect(store.queuedJobs['job-host']?.outputs).toEqual({
      '1': { text: ['root'] },
    })
  })

  describe('counting frames nothing can place', () => {
    const tracked = () => vi.mocked(useTelemetry()!.trackUnroutableJobFrame)

    it('reports a job once when its frames carry no workflow id', () => {
      store.rememberStampAndCheckOutputOwner('job-unstamped')
      store.rememberStampAndCheckOutputOwner('job-unstamped', zeroUuid)

      expect(tracked()).toHaveBeenCalledExactlyOnceWith({
        predates_load: true,
      })
    })

    it.for<{ name: string; frame: () => void }>([
      {
        name: 'a frame stamped with a workflow id',
        frame: () =>
          store.rememberStampAndCheckOutputOwner('job-stamped', 'other-graph'),
      },
      {
        name: 'a job queued from an open tab',
        frame: () => {
          queueJobFrom('job-b', workflowB)
          store.rememberStampAndCheckOutputOwner('job-b')
        },
      },
      {
        name: 'a job mapped to a workflow id',
        frame: () => {
          store.registerJobWorkflowIdMapping('job-mapped', 'other-graph')
          store.rememberStampAndCheckOutputOwner('job-mapped')
        },
      },
      {
        name: 'an ownership check outside a frame',
        frame: () => store.rememberStampAndCheckActiveWorkflow('job-history'),
      },
    ])('does not report $name', ({ frame }) => {
      frame()

      expect(tracked()).not.toHaveBeenCalled()
    })
  })
})
