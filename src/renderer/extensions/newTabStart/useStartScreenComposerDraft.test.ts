import { describe, expect, it } from 'vitest'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'

import { useStartScreenComposerDraft } from './useStartScreenComposerDraft'

function tab(path: string): ComfyWorkflow {
  return new ComfyWorkflow({ path, modified: 0, size: -1 })
}

describe('useStartScreenComposerDraft', () => {
  it("keeps each tab's draft with that tab's new chat", () => {
    const draft = useStartScreenComposerDraft()
    const first = tab('workflows/Unsaved Workflow.json')
    const second = tab('workflows/Unsaved Workflow (2).json')

    draft.bindToTab(first)
    draft.carryText('a knitted octopus')
    draft.bindToTab(second)

    expect(draft.draftText()).toBe('')
    draft.bindToTab(first)
    expect(draft.draftText()).toBe('a knitted octopus')
  })

  it('claims the draft for the tab, as the agent panel does for a new chat', () => {
    const first = tab('workflows/Unsaved Workflow.json')

    useStartScreenComposerDraft().bindToTab(first)

    expect(useAgentComposerStore().trackDraftThread).toHaveBeenCalledWith(
      null,
      first.path
    )
  })
})
