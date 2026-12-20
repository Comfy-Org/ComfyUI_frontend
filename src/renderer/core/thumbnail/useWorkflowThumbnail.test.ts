import { beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { createGraphThumbnail } from '@/renderer/core/thumbnail/graphThumbnailRenderer'
import { useWorkflowThumbnail } from '@/renderer/core/thumbnail/useWorkflowThumbnail'
import { api } from '@/scripts/api'

vi.mock(import('@/renderer/core/thumbnail/graphThumbnailRenderer'), () => ({
  createGraphThumbnail: vi.fn(),
}))

vi.mock(import('@/scripts/api'))

describe('useWorkflowThumbnail', () => {
  let workflowStore: ReturnType<typeof useWorkflowStore>
  let graph: LGraph

  beforeEach(() => {
    workflowStore = useWorkflowStore()
    graph = new LGraph()

    const { clearAllThumbnails } = useWorkflowThumbnail()
    clearAllThumbnails()

    global.URL.createObjectURL = vi.fn(() => 'data:image/png;base64,test')
    global.URL.revokeObjectURL = vi.fn()

    vi.mocked(api.moveUserData).mockResolvedValue({ status: 200 } as Response)

    vi.mocked(createGraphThumbnail).mockReturnValue(
      'data:image/png;base64,test',
    )
  })

  it('should capture minimap thumbnail', async () => {
    const { createMinimapPreview } = useWorkflowThumbnail()
    const thumbnail = await createMinimapPreview(graph)

    expect(createGraphThumbnail).toHaveBeenCalledExactlyOnceWith(graph)
    expect(thumbnail).toBe('data:image/png;base64,test')
  })

  it('should store and retrieve thumbnails', async () => {
    const { storeThumbnail, getThumbnail } = useWorkflowThumbnail()

    const mockWorkflow = { key: 'test-workflow-key' } as ComfyWorkflow

    await storeThumbnail(mockWorkflow, graph)

    const thumbnail = getThumbnail('test-workflow-key')
    expect(thumbnail).toBe('data:image/png;base64,test')
  })

  it('should clear thumbnail', async () => {
    const { storeThumbnail, getThumbnail, clearThumbnail } =
      useWorkflowThumbnail()

    const mockWorkflow = { key: 'test-workflow-key' } as ComfyWorkflow

    await storeThumbnail(mockWorkflow, graph)

    expect(getThumbnail('test-workflow-key')).toBeDefined()

    clearThumbnail('test-workflow-key')

    expect(URL.revokeObjectURL).toHaveBeenCalledWith(
      'data:image/png;base64,test',
    )
    expect(getThumbnail('test-workflow-key')).toBeUndefined()
  })

  it('should clear all thumbnails', async () => {
    const { storeThumbnail, getThumbnail, clearAllThumbnails } =
      useWorkflowThumbnail()

    const mockWorkflow1 = { key: 'workflow-1' } as ComfyWorkflow
    const mockWorkflow2 = { key: 'workflow-2' } as ComfyWorkflow

    await storeThumbnail(mockWorkflow1, graph)
    await storeThumbnail(mockWorkflow2, graph)

    expect(getThumbnail('workflow-1')).toBeDefined()
    expect(getThumbnail('workflow-2')).toBeDefined()

    clearAllThumbnails()

    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
    expect(getThumbnail('workflow-1')).toBeUndefined()
    expect(getThumbnail('workflow-2')).toBeUndefined()
  })

  it('should automatically handle thumbnail cleanup when workflow is renamed', async () => {
    const { storeThumbnail, getThumbnail, workflowThumbnails } =
      useWorkflowThumbnail()

    const workflow = workflowStore.createTemporary('test-workflow.json')
    const originalKey = workflow.key

    await storeThumbnail(workflow, graph)
    expect(getThumbnail(originalKey)).toBe('data:image/png;base64,test')
    expect(workflowThumbnails.value.size).toBe(1)

    const newPath = 'workflows/renamed-workflow.json'
    await workflowStore.renameWorkflow(workflow, newPath)

    const newKey = workflow.key

    expect(getThumbnail(originalKey)).toBeUndefined()
    expect(getThumbnail(newKey)).toBe('data:image/png;base64,test')
    expect(workflowThumbnails.value.size).toBe(1)

    expect(
      URL.revokeObjectURL,
      'a rename moves the thumbnail URL instead of revoking it',
    ).not.toHaveBeenCalled()
  })

  it('should properly revoke old URL when storing thumbnail over existing one', async () => {
    const { storeThumbnail, getThumbnail } = useWorkflowThumbnail()

    const mockWorkflow = { key: 'test-workflow' } as ComfyWorkflow

    await storeThumbnail(mockWorkflow, graph)
    const firstThumbnail = getThumbnail('test-workflow')
    expect(firstThumbnail).toBe('data:image/png;base64,test')

    vi.clearAllMocks()
    global.URL.createObjectURL = vi.fn(() => 'data:image/png;base64,test2')
    vi.mocked(createGraphThumbnail).mockReturnValue(
      'data:image/png;base64,test2',
    )

    await storeThumbnail(mockWorkflow, graph)
    const secondThumbnail = getThumbnail('test-workflow')
    expect(secondThumbnail).toBe('data:image/png;base64,test2')

    expect(URL.revokeObjectURL).toHaveBeenCalledWith(
      'data:image/png;base64,test',
    )
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1)
  })

  it('should clear thumbnail when workflow is deleted', async () => {
    const { storeThumbnail, getThumbnail, workflowThumbnails } =
      useWorkflowThumbnail()

    const workflow = workflowStore.createTemporary('test-delete.json')
    await storeThumbnail(workflow, graph)

    expect(getThumbnail(workflow.key)).toBe('data:image/png;base64,test')
    expect(workflowThumbnails.value.size).toBe(1)

    await workflowStore.deleteWorkflow(workflow)

    expect(getThumbnail(workflow.key)).toBeUndefined()
    expect(workflowThumbnails.value.size).toBe(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(
      'data:image/png;base64,test',
    )
  })

  it('should clear thumbnail when temporary workflow is closed', async () => {
    const { storeThumbnail, getThumbnail, workflowThumbnails } =
      useWorkflowThumbnail()

    const workflow = workflowStore.createTemporary('temp-workflow.json')
    await storeThumbnail(workflow, graph)

    expect(getThumbnail(workflow.key)).toBe('data:image/png;base64,test')
    expect(workflowThumbnails.value.size).toBe(1)

    await workflowStore.closeWorkflow(workflow)

    expect(getThumbnail(workflow.key)).toBeUndefined()
    expect(workflowThumbnails.value.size).toBe(0)
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(
      'data:image/png;base64,test',
    )
  })

  it('should handle multiple renames without leaking', async () => {
    const { storeThumbnail, getThumbnail, workflowThumbnails } =
      useWorkflowThumbnail()

    const workflow = workflowStore.createTemporary('original.json')
    await storeThumbnail(workflow, graph)
    const originalKey = workflow.key

    expect(getThumbnail(originalKey)).toBe('data:image/png;base64,test')
    expect(workflowThumbnails.value.size).toBe(1)

    await workflowStore.renameWorkflow(workflow, 'workflows/renamed1.json')
    const firstRenameKey = workflow.key

    expect(getThumbnail(originalKey)).toBeUndefined()
    expect(getThumbnail(firstRenameKey)).toBe('data:image/png;base64,test')
    expect(workflowThumbnails.value.size).toBe(1)

    await workflowStore.renameWorkflow(workflow, 'workflows/renamed2.json')
    const secondRenameKey = workflow.key

    expect(getThumbnail(originalKey)).toBeUndefined()
    expect(getThumbnail(firstRenameKey)).toBeUndefined()
    expect(getThumbnail(secondRenameKey)).toBe('data:image/png;base64,test')
    expect(workflowThumbnails.value.size).toBe(1)

    expect(
      URL.revokeObjectURL,
      'a rename moves the thumbnail URL instead of revoking it',
    ).not.toHaveBeenCalled()
  })

  it('should handle edge cases like empty keys or invalid operations', async () => {
    const {
      getThumbnail,
      clearThumbnail,
      moveWorkflowThumbnail,
      workflowThumbnails,
    } = useWorkflowThumbnail()

    expect(getThumbnail('non-existent')).toBeUndefined()

    expect(() => clearThumbnail('non-existent')).not.toThrow()
    expect(URL.revokeObjectURL).not.toHaveBeenCalled()

    expect(() => moveWorkflowThumbnail('non-existent', 'target')).not.toThrow()
    expect(workflowThumbnails.value.size).toBe(0)

    const { storeThumbnail } = useWorkflowThumbnail()
    const mockWorkflow = { key: 'test-key' } as ComfyWorkflow
    await storeThumbnail(mockWorkflow, graph)

    expect(workflowThumbnails.value.size).toBe(1)
    moveWorkflowThumbnail('test-key', 'test-key')
    expect(workflowThumbnails.value.size).toBe(1)
    expect(getThumbnail('test-key')).toBe('data:image/png;base64,test')
  })

  it('should return null when createGraphThumbnail throws', async () => {
    vi.mocked(createGraphThumbnail).mockImplementation(() => {
      throw new Error('Canvas not available')
    })

    const { createMinimapPreview } = useWorkflowThumbnail()
    const result = await createMinimapPreview(graph)

    expect(result).toBeNull()
  })

  it('should not store thumbnail when createGraphThumbnail throws', async () => {
    vi.mocked(createGraphThumbnail).mockImplementation(() => {
      throw new Error('Canvas not available')
    })

    const { storeThumbnail, getThumbnail } = useWorkflowThumbnail()
    const mockWorkflow = { key: 'error-workflow' } as ComfyWorkflow

    await storeThumbnail(mockWorkflow, graph)

    expect(getThumbnail('error-workflow')).toBeUndefined()
  })
})
