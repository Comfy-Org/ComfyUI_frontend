import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { describe, expect, it } from 'vitest'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { createMockChangeTracker } from '@/utils/__tests__/litegraphTestUtils'

import { createDraftEvictionPolicy } from './draftEvictionPolicy'

const SAVED: ComfyWorkflowJSON = {
  last_node_id: 1,
  last_link_id: 0,
  nodes: [
    {
      id: 1,
      type: 'KSampler',
      pos: [0, 0],
      size: [200, 100],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
    },
  ],
  links: [],
  groups: [],
  config: {},
  extra: {},
  version: 0.4,
}
const EDITED = {
  ...SAVED,
  nodes: SAVED.nodes.map((node) => ({ ...node, type: 'VAEDecode' })),
}

function savedWorkflow(path: string, initialState: ComfyWorkflowJSON | null) {
  const workflow = new ComfyWorkflow({ path, modified: 1, size: 10 })
  if (initialState)
    workflow.changeTracker = createMockChangeTracker({
      initialState,
    })
  return workflow
}

function policyFor(workflows: ComfyWorkflow[], storedOpenPaths: string[] = []) {
  const byPath = new Map(workflows.map((wf) => [wf.path, wf]))
  return createDraftEvictionPolicy(
    {
      getWorkflowByPath: (path) => byPath.get(path) ?? null,
      isOpen: (wf) => wf.path === 'workflows/open.json',
    },
    () => storedOpenPaths,
  )
}

describe('createDraftEvictionPolicy', () => {
  it('matches a stored draft equal to the loaded saved file', () => {
    const policy = policyFor([savedWorkflow('workflows/a.json', SAVED)])

    expect(policy.matchesSaved('workflows/a.json', JSON.stringify(SAVED))).toBe(
      true,
    )
  })

  it('does not match a stored draft another tab edited', () => {
    const policy = policyFor([savedWorkflow('workflows/a.json', SAVED)])

    expect(
      policy.matchesSaved('workflows/a.json', JSON.stringify(EDITED)),
    ).toBe(false)
  })

  it('preserves changed root extension data', () => {
    const policy = policyFor([savedWorkflow('workflows/a.json', SAVED)])
    const draft = { ...SAVED, extensions: { custom: { version: 1 } } }

    expect(policy.matchesSaved('workflows/a.json', JSON.stringify(draft))).toBe(
      false,
    )
  })

  it('does not match modified, temporary, unloaded or unknown workflows', () => {
    const modified = savedWorkflow('workflows/modified.json', SAVED)
    modified.isModified = true
    const temporary = new ComfyWorkflow({
      path: 'workflows/temp.json',
      modified: 1,
      size: -1,
    })
    const policy = policyFor([
      modified,
      temporary,
      savedWorkflow('workflows/unloaded.json', null),
    ])
    const data = JSON.stringify(SAVED)

    expect(policy.matchesSaved('workflows/modified.json', data)).toBe(false)
    expect(policy.matchesSaved('workflows/temp.json', data)).toBe(false)
    expect(policy.matchesSaved('workflows/unloaded.json', data)).toBe(false)
    expect(policy.matchesSaved('workflows/missing.json', data)).toBe(false)
    expect(policy.matchesSaved('workflows/modified.json', 'not json')).toBe(
      false,
    )
  })

  it('treats open tabs and tabs still waiting to be restored as open', () => {
    const policy = policyFor(
      [savedWorkflow('workflows/open.json', SAVED)],
      ['workflows/restoring.json'],
    )

    expect(policy.isOpen('workflows/open.json')).toBe(true)
    expect(policy.isOpen('workflows/restoring.json')).toBe(true)
    expect(policy.isOpen('workflows/closed.json')).toBe(false)
  })
})
