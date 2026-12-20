import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fromPartial } from '@total-typescript/shoehorn'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { api } from '@/scripts/api'
import type { WorkflowRuntime } from './comfyWorkflow'
import {
  ComfyWorkflow,
  classifyWorkflowContent,
  registerWorkflowRuntime,
  reportWorkflowStateAnomaly,
  resetReportedWorkflowStateAnomaliesForTests,
} from './comfyWorkflow'

const mockAssert = vi.hoisted(() => vi.fn())

vi.mock(import('@/base/assert'), () => ({
  assert: mockAssert,
}))

vi.mock(import('@/scripts/api'))

const workflow = {
  path: 'workflows/private-name.json',
  isLoaded: false,
  isPersisted: true,
  isTemporary: false,
  changeTracker: null,
  initialState: null,
  activeState: null,
  originalContent: 'null',
}

describe('classifyWorkflowContent', () => {
  it.for([
    [null, 'unavailable'],
    [undefined, 'unavailable'],
    ['', 'empty'],
    ['  \n', 'empty'],
    ['null', 'null'],
    ['{"nodes":[]}', 'object'],
    ['[]', 'other'],
    ['42', 'other'],
    ['"text"', 'other'],
    ['{not json', 'unparseable'],
  ] as const)('classifies %j as %s', ([content, kind]) => {
    expect(classifyWorkflowContent(content)).toBe(kind)
  })
})

describe('reportWorkflowStateAnomaly', () => {
  beforeEach(() => {
    resetReportedWorkflowStateAnomaliesForTests()
  })

  it('reports a static message with a structural context', () => {
    reportWorkflowStateAnomaly('Something is missing', 'site.one', workflow, {
      isActive: true,
    })

    expect(mockAssert).toHaveBeenCalledExactlyOnceWith(
      false,
      'Something is missing',
      {
        method: 'site.one',
        isLoaded: false,
        hasChangeTracker: false,
        hasInitialState: false,
        hasActiveState: false,
        isPersisted: true,
        isTemporary: false,
        originalContentKind: 'null',
        isActive: true,
      },
    )
  })

  it('never sends the workflow path or content', () => {
    reportWorkflowStateAnomaly('Something is missing', 'site.one', workflow)

    expect(JSON.stringify(mockAssert.mock.calls)).not.toContain('private-name')
  })

  it('reports only the method when there is no workflow', () => {
    reportWorkflowStateAnomaly('Something is missing', 'site.two', undefined, {
      hasFirst: false,
    })

    expect(mockAssert).toHaveBeenCalledWith(false, 'Something is missing', {
      method: 'site.two',
      hasFirst: false,
    })
  })

  it('reports a given site and workflow once', () => {
    reportWorkflowStateAnomaly('Something is missing', 'site.one', workflow)
    reportWorkflowStateAnomaly('Something is missing', 'site.one', workflow)
    reportWorkflowStateAnomaly('Something is missing', 'site.two', workflow)
    reportWorkflowStateAnomaly('Something is missing', 'site.one', {
      ...workflow,
      path: 'workflows/other.json',
    })

    expect(mockAssert).toHaveBeenCalledTimes(3)
  })
})

describe('ComfyWorkflow unload', () => {
  const rootGraphId = '00000000-0000-4000-8000-0000000000a1'
  const savedState: ComfyWorkflowJSON = {
    id: rootGraphId,
    last_node_id: 0,
    last_link_id: 0,
    nodes: [],
    groups: [],
    links: [],
    config: {},
    extra: {},
    version: 0.4
  }

  const forgetNodeHistories = vi.fn()
  const getDraft = vi.fn()

  beforeEach(() => {
    registerWorkflowRuntime(
      fromPartial<WorkflowRuntime>({
        createChangeTracker: (_workflow, initialState) =>
          fromPartial({ activeState: initialState }),
        graphEqual: (a, b) => JSON.stringify(a) === JSON.stringify(b),
        getDraftScope: () => 'test',
        getDraft,
        saveDraft: vi.fn(),
        removeDraft: vi.fn(),
        markDraftUsed: vi.fn(),
        isDraftPersistenceEnabled: () => true,
        promptSave: vi.fn(),
        forgetNodeHistories
      })
    )
  })

  const createWorkflow = () =>
    new ComfyWorkflow({
      path: 'workflows/a.json',
      modified: 1,
      size: 1
    })

  it('clears the modified mark when the graph goes away', () => {
    const workflow = createWorkflow()
    workflow.changeTracker = fromPartial({ activeState: savedState })
    workflow.isModified = true

    workflow.unload()

    expect(workflow.isLoaded).toBe(false)
    expect(workflow.changeTracker).toBeNull()
    expect(workflow.isModified).toBe(false)
    expect(forgetNodeHistories).toHaveBeenCalledWith(rootGraphId)
  })

  it('is modified again when reopened with its unsaved draft', async () => {
    const draftState = { ...savedState, extra: { edited: true } }
    getDraft.mockReturnValue({ data: JSON.stringify(draftState), updatedAt: 2 })
    vi.mocked(api.getUserData).mockImplementation(
      async () => new Response(JSON.stringify(savedState), { status: 200 })
    )
    const workflow = createWorkflow()

    await workflow.load()
    workflow.isModified = true
    workflow.unload()
    expect(workflow.isModified).toBe(false)

    await workflow.load()

    expect(workflow.isModified).toBe(true)
    expect(workflow.activeState?.extra).toEqual({ edited: true })
  })
})
