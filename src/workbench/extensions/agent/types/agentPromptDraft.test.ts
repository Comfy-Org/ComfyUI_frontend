import { describe, expect, it } from 'vitest'

import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'

import { hasAgentPromptDraftContent } from './agentPromptDraft'

describe('hasAgentPromptDraftContent', () => {
  it.for([
    { name: 'text', draft: { text: 'a cat' }, has: true },
    { name: 'only whitespace', draft: { text: '   ' }, has: false },
    {
      name: 'only an attachment',
      draft: { text: '', attachments: [{} as ComposerAttachment] },
      has: true,
    },
    {
      name: 'only a workflow reference',
      draft: {
        text: '',
        workflowReferences: [{ id: 'wf-1', name: 'Street', textOffset: 0 }],
      },
      has: true,
    },
    { name: 'nothing', draft: { text: '', attachments: [] }, has: false },
  ])('is $has for $name', ({ draft, has }) => {
    expect(hasAgentPromptDraftContent(draft)).toBe(has)
  })

  it('is false without a draft', () => {
    expect(hasAgentPromptDraftContent(undefined)).toBe(false)
  })
})
