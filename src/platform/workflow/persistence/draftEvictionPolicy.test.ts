import { describe, expect, it } from 'vitest'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'

import { createDraftEvictionPolicy } from './draftEvictionPolicy'

function workflow(state: Partial<ComfyWorkflow>): ComfyWorkflow {
  return {
    isLoaded: true,
    isPersisted: true,
    isTemporary: false,
    isModified: false,
    ...state
  } as ComfyWorkflow
}

function policyFor(
  workflows: Record<string, ComfyWorkflow>,
  open: string[] = []
) {
  return createDraftEvictionPolicy({
    getWorkflowByPath: (path) => workflows[path] ?? null,
    isOpen: (wf) => open.some((path) => workflows[path] === wf)
  })
}

describe('createDraftEvictionPolicy', () => {
  it('treats only a loaded, saved, unmodified workflow as matching its file', () => {
    const policy = policyFor({
      'saved.json': workflow({}),
      'edited.json': workflow({ isModified: true }),
      'unloaded.json': workflow({ isLoaded: false }),
      'temp.json': workflow({ isTemporary: true, isPersisted: false })
    })

    expect(policy.matchesSaved?.('saved.json')).toBe(true)
    expect(policy.matchesSaved?.('edited.json')).toBe(false)
    expect(policy.matchesSaved?.('unloaded.json')).toBe(false)
    expect(policy.matchesSaved?.('temp.json')).toBe(false)
    expect(policy.matchesSaved?.('missing.json')).toBe(false)
  })

  it('reports whether a draft belongs to an open tab', () => {
    const policy = policyFor(
      { 'open.json': workflow({}), 'closed.json': workflow({}) },
      ['open.json']
    )

    expect(policy.isOpen?.('open.json')).toBe(true)
    expect(policy.isOpen?.('closed.json')).toBe(false)
    expect(policy.isOpen?.('missing.json')).toBe(false)
  })
})
