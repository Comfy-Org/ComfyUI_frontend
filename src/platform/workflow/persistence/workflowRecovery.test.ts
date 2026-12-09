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
      isTemporary: true
    })
  })

  it('leaves the draft at its stored path when called without options and createTemporary returns a different path', () => {
    const workflowStore = useWorkflowStore()
    vi.mocked(workflowStore.getWorkflowByPath).mockReturnValue(null)
    vi.mocked(workflowStore.createTemporary).mockReturnValue(
      fromPartial<ComfyWorkflow>({
        path: REMAPPED_PATH,
        key: 'Unsaved Workflow (2).json'
      })
    )
    const draftStore = useWorkflowDraftStoreV2()
    const moveSpy = vi.spyOn(draftStore, 'moveDraft')

    const result = restoreTemporaryWorkflowsFromDrafts([STORED_PATH])

    expect(result.get(STORED_PATH)).toBe(REMAPPED_PATH)
    expect(moveSpy).not.toHaveBeenCalled()
    expect(draftStore.getDraft(STORED_PATH)?.data).toBe(DRAFT_DATA)
    expect(draftStore.getDraft(REMAPPED_PATH)).toBeNull()
  })

  it('moves the draft when skipExistingPath is set and createTemporary returns a different path', () => {
    const workflowStore = useWorkflowStore()
    vi.mocked(workflowStore.getWorkflowByPath).mockReturnValue(
      fromPartial<ComfyWorkflow>({ path: STORED_PATH })
    )
    vi.mocked(workflowStore.createTemporary).mockReturnValue(
      fromPartial<ComfyWorkflow>({
        path: REMAPPED_PATH,
        key: 'Unsaved Workflow (2).json'
      })
    )
    const draftStore = useWorkflowDraftStoreV2()

    const result = restoreTemporaryWorkflowsFromDrafts([STORED_PATH], {
      skipExistingPath: STORED_PATH
    })

    expect(result.get(STORED_PATH)).toBe(REMAPPED_PATH)
    expect(draftStore.getDraft(STORED_PATH)).toBeNull()
    expect(draftStore.getDraft(REMAPPED_PATH)?.data).toBe(DRAFT_DATA)
  })
})
