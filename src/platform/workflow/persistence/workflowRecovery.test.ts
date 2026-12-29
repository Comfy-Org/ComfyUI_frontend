import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { restoreTemporaryWorkflowsFromDrafts } from '@/platform/workflow/persistence/workflowRecovery'

const STORED_PATH = 'workflows/Unsaved Workflow.json'
const REMAPPED_PATH = 'workflows/Unsaved Workflow (2).json'
const DRAFT_DATA = JSON.stringify({ id: 'draft-1', nodes: [], links: [] })

describe('restoreTemporaryWorkflowsFromDrafts', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    useWorkflowDraftStoreV2().saveDraft(STORED_PATH, DRAFT_DATA, {
      name: 'Unsaved Workflow.json',
      isTemporary: true,
    })
  })

  it('leaves the draft at its stored path when called without options and createTemporary returns a different path', () => {
    const workflowStore = useWorkflowStore()
    vi.mocked(workflowStore.getWorkflowByPath).mockReturnValue(null)
    vi.mocked(workflowStore.createTemporary).mockReturnValue(
      fromPartial<ComfyWorkflow>({
        path: REMAPPED_PATH,
        key: 'Unsaved Workflow (2).json',
      }),
    )
    const draftStore = useWorkflowDraftStoreV2()
    const moveSpy = vi.spyOn(draftStore, 'moveDraft')
    const tryMoveSpy = vi.spyOn(draftStore, 'tryMoveDraft')

    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts([
      STORED_PATH,
    ])

    expect(restoredPaths.get(STORED_PATH)).toBe(REMAPPED_PATH)
    expect(failedPaths.size).toBe(0)
    expect(moveSpy).not.toHaveBeenCalled()
    expect(tryMoveSpy).not.toHaveBeenCalled()
    expect(draftStore.getDraft(STORED_PATH)?.data).toBe(DRAFT_DATA)
    expect(draftStore.getDraft(REMAPPED_PATH)).toBeNull()
  })

  it('moves the draft and preserves draft.updatedAt when skipExistingPath is set and createTemporary returns a different path', () => {
    const workflowStore = useWorkflowStore()
    vi.mocked(workflowStore.getWorkflowByPath).mockImplementation((path) =>
      path === STORED_PATH ? fromPartial<ComfyWorkflow>({ path }) : null,
    )
    const restored = fromPartial<ComfyWorkflow>({
      path: REMAPPED_PATH,
      key: 'Unsaved Workflow (2).json',
      lastModified: Date.now() + 10_000,
    })
    vi.mocked(workflowStore.createTemporary).mockReturnValue(restored)
    const draftStore = useWorkflowDraftStoreV2()
    const originalUpdatedAt = draftStore.getDraft(STORED_PATH)?.updatedAt

    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts(
      [STORED_PATH],
      {
        skipExistingPath: STORED_PATH,
      },
    )

    expect(restoredPaths.get(STORED_PATH)).toBe(REMAPPED_PATH)
    expect(failedPaths.size).toBe(0)
    expect(restored.lastModified).toBe(originalUpdatedAt)
    expect(draftStore.getDraft(STORED_PATH)).toBeNull()
    expect(draftStore.getDraft(REMAPPED_PATH)?.data).toBe(DRAFT_DATA)
  })

  it('restores non-colliding pending drafts before remapping the holding-colliding path', () => {
    const draftStore = useWorkflowDraftStoreV2()
    const secondDraft = JSON.stringify({ id: 'draft-2', nodes: [], links: [] })
    draftStore.saveDraft(REMAPPED_PATH, secondDraft, {
      name: 'Unsaved Workflow (2).json',
      isTemporary: true,
    })

    const lookup = new Map<string, ComfyWorkflow>([
      [STORED_PATH, fromPartial<ComfyWorkflow>({ path: STORED_PATH })],
    ])
    const workflowStore = useWorkflowStore()
    vi.mocked(workflowStore.getWorkflowByPath).mockImplementation(
      (path) => lookup.get(path) ?? null,
    )
    vi.mocked(workflowStore.createTemporary).mockImplementation((name) => {
      const requested = `workflows/${name ?? 'Unsaved Workflow.json'}`
      let allocated = requested
      for (let i = 2; lookup.has(allocated); i++) {
        allocated = `workflows/Unsaved Workflow (${i}).json`
      }
      const wf = fromPartial<ComfyWorkflow>({
        path: allocated,
        key: allocated.replace(/^workflows\//, ''),
        lastModified: Date.now() + 10_000,
      })
      lookup.set(allocated, wf)
      return wf
    })

    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts(
      [STORED_PATH, REMAPPED_PATH],
      { skipExistingPath: STORED_PATH },
    )

    expect(restoredPaths.get(REMAPPED_PATH)).toBe(REMAPPED_PATH)
    const allocatedFirst = restoredPaths.get(STORED_PATH)
    expect(allocatedFirst).toBe('workflows/Unsaved Workflow (3).json')
    expect(failedPaths.size).toBe(0)
    expect(draftStore.getDraft(REMAPPED_PATH)?.data).toBe(secondDraft)
    expect(draftStore.getDraft(allocatedFirst!)?.data).toBe(DRAFT_DATA)
  })

  it('skips destinations occupied by unrelated stored drafts from another tab', () => {
    const draftStore = useWorkflowDraftStoreV2()
    const otherTabDraft = JSON.stringify({
      id: 'other-tab-draft',
      nodes: [],
      links: [],
    })
    draftStore.saveDraft(REMAPPED_PATH, otherTabDraft, {
      name: 'Unsaved Workflow (2).json',
      isTemporary: true,
    })
    draftStore.reset()

    const lookup = new Map<string, ComfyWorkflow>([
      [STORED_PATH, fromPartial<ComfyWorkflow>({ path: STORED_PATH })],
    ])
    const workflowStore = useWorkflowStore()
    vi.mocked(workflowStore.getWorkflowByPath).mockImplementation(
      (path) => lookup.get(path) ?? null,
    )
    vi.mocked(workflowStore.createTemporary).mockImplementation((name) => {
      const allocated = `workflows/${name ?? 'Unsaved Workflow.json'}`
      const wf = fromPartial<ComfyWorkflow>({
        path: allocated,
        key: allocated.replace(/^workflows\//, ''),
        lastModified: Date.now() + 10_000,
      })
      lookup.set(allocated, wf)
      return wf
    })

    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts(
      [STORED_PATH],
      {
        skipExistingPath: STORED_PATH,
      },
    )

    const allocated = restoredPaths.get(STORED_PATH)
    expect(allocated).toBe('workflows/Unsaved Workflow (3).json')
    expect(failedPaths.size).toBe(0)
    expect(draftStore.getDraft(REMAPPED_PATH)?.data).toBe(otherTabDraft)
    expect(draftStore.getDraft(allocated!)?.data).toBe(DRAFT_DATA)
    expect(draftStore.getDraft(STORED_PATH)).toBeNull()
  })

  it('keeps the original draft and unregisters the created workflow when tryMoveDraft fails', () => {
    const draftStore = useWorkflowDraftStoreV2()
    const workflowStore = useWorkflowStore()
    const created = fromPartial<ComfyWorkflow>({
      path: REMAPPED_PATH,
      key: 'Unsaved Workflow (2).json',
      isTemporary: true,
    })
    vi.mocked(workflowStore.getWorkflowByPath).mockImplementation((path) =>
      path === STORED_PATH ? fromPartial<ComfyWorkflow>({ path }) : null,
    )
    vi.mocked(workflowStore.createTemporary).mockReturnValue(created)
    vi.mocked(workflowStore.isOpen).mockReturnValue(false)
    vi.spyOn(draftStore, 'tryMoveDraft').mockReturnValue(false)

    const { restoredPaths, failedPaths } = restoreTemporaryWorkflowsFromDrafts(
      [STORED_PATH],
      {
        skipExistingPath: STORED_PATH,
      },
    )

    expect(restoredPaths.has(STORED_PATH)).toBe(false)
    expect(failedPaths.has(STORED_PATH)).toBe(true)
    expect(workflowStore.closeWorkflow).toHaveBeenCalledWith(created, {
      keepDraft: true,
    })
    expect(draftStore.getDraft(STORED_PATH)?.data).toBe(DRAFT_DATA)
  })
})
