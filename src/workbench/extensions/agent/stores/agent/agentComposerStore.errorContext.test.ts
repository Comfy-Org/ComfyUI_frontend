import { describe, expect, it } from 'vitest'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'

import { useAgentComposerStore } from './agentComposerStore'

const ASKS = {
  job_failure: 'Why did this fail?',
  node_search: 'Find the node pack for this and install it.',
} as const

function askFor(
  entryPoint: keyof typeof ASKS,
  label: string,
): [AgentErrorContext, string] {
  return [
    buildEntryPointContext(entryPoint, {
      label,
      problems: [{ message: label }],
    }),
    ASKS[entryPoint],
  ]
}

function errorContext(
  overrides: Partial<AgentErrorContext> = {},
): AgentErrorContext {
  return {
    scope: 'card',
    count: 2,
    label: 'Missing Inputs',
    severity: 'warning',
    problems: [
      { category: 'missing_media', message: 'image missing' },
      { category: 'missing_media', message: 'video missing' },
    ],
    ...overrides,
  }
}

describe('agentComposerStore error context', () => {
  it('swaps an existing chip in place, keeping references in text order', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(errorContext({ label: 'First' }))
    store.applyEditorPrompt({
      text: ' Can you fix this',
      references: [
        ...store.prompt.references,
        { kind: 'workflow', id: 'wf-ref', name: 'other', textOffset: 17 },
      ],
    })
    store.setInsertionPoint({ textOffset: 4, referenceIndex: 1 })

    store.setErrorContext(errorContext({ label: 'Second' }))

    expect(store.prompt.text).toBe(' Can you fix this')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { label: 'Second' }, textOffset: 0 },
      { kind: 'workflow', id: 'wf-ref', name: 'other', textOffset: 17 },
    ])
  })

  it('puts the chip in front of a typed draft wherever the caret is', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({ text: 'my own words', references: [] })
    store.setInsertionPoint({ textOffset: 3, referenceIndex: 0 })

    store.setErrorContext(errorContext())

    expect(store.prompt.text).toBe(' my own words')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', textOffset: 0 },
    ])
    expect(store.pendingCaret).toEqual({ textOffset: 13, referenceIndex: 1 })
  })

  it('puts the chip before other references in the draft', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({
      text: 'use  here',
      references: [{ kind: 'workflow', id: 'wf-a', name: 'a', textOffset: 4 }],
    })
    store.setInsertionPoint({ textOffset: 9, referenceIndex: 1 })

    store.setErrorContext(errorContext())

    expect(store.prompt.text).toBe(' use  here')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', textOffset: 0 },
      { kind: 'workflow', id: 'wf-a', textOffset: 5 },
    ])
  })

  it('swaps the chip in place on repeated clicks', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({ text: 'ab', references: [] })

    store.setErrorContext(errorContext({ label: 'First' }))
    store.setInsertionPoint({ textOffset: 2, referenceIndex: 1 })
    store.setErrorContext(errorContext({ label: 'Second' }))
    store.setErrorContext(errorContext({ label: 'Third' }))

    expect(store.prompt.text).toBe(' ab')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { label: 'Third' }, textOffset: 0 },
    ])
  })

  it('attaches the context as an inline reference and marks the origin', () => {
    const store = useAgentComposerStore()

    store.setErrorContext(errorContext())

    expect(store.errorContext).toEqual(errorContext())
    expect(
      store.prompt.references.filter((r) => r.kind === 'error'),
    ).toHaveLength(1)
    expect(store.promptOrigin).toBe('error_context')
  })

  it('replaces an existing error reference rather than stacking', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(errorContext({ label: 'First' }))

    store.setErrorContext(errorContext({ label: 'Second' }))

    const errors = store.prompt.references.filter((r) => r.kind === 'error')
    expect(errors).toHaveLength(1)
    expect(store.errorContext?.label).toBe('Second')
  })

  it('removes the reference and restores the typed origin on clear', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(errorContext())

    store.clearErrorContext()

    expect(store.errorContext).toBeNull()
    expect(store.promptOrigin).toBe('typed')
  })

  it('leaves a typed draft able to send on its own after removing the chip', () => {
    const store = useAgentComposerStore()
    store.setText('explain this')
    store.setErrorContext(errorContext())

    store.clearErrorContext()

    expect(store.errorContext).toBeNull()
    expect(store.draft.trim()).toBe('explain this')
  })

  it('resets the error-context origin when the reference is removed via the editor', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(errorContext())

    store.applyEditorPrompt({ text: '', references: [] })

    expect(store.errorContext).toBeNull()
    expect(store.promptOrigin).toBe('typed')
  })

  it('drops the attached context when a submission starts', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(errorContext())

    store.startGateHold('cm-1')

    expect(store.errorContext).toBeNull()
  })

  it('prefills the entry point ask after the chip when the composer is empty', () => {
    const store = useAgentComposerStore()
    const ask = ASKS.job_failure

    store.setErrorContext(...askFor('job_failure', 'Failed job'))

    expect(store.prompt.text).toBe(` ${ask}`)
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', textOffset: 0 },
    ])
    expect(store.pendingCaret).toEqual({
      textOffset: ` ${ask}`.length,
      referenceIndex: 1,
    })
  })

  it('swaps an untouched prefill for the next entry point', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(...askFor('job_failure', 'Failed job'))

    store.setErrorContext(...askFor('node_search', 'ipadapter'))

    expect(store.prompt.text).toBe(` ${ASKS.node_search}`)
    expect(store.prompt.references).toMatchObject([
      {
        kind: 'error',
        textOffset: 0,
        context: { entryPoint: 'node_search', label: 'ipadapter' },
      },
    ])
  })

  it('keeps an edited prefill and swaps only the chip', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(...askFor('job_failure', 'Failed job'))
    const [chip] = store.prompt.references
    store.applyEditorPrompt({
      text: ' Why did my upscale fail?',
      references: [chip],
    })

    store.setErrorContext(...askFor('node_search', 'ipadapter'))

    expect(store.prompt.text).toBe(' Why did my upscale fail?')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { entryPoint: 'node_search' } },
    ])
  })

  it('keeps the typed draft and adds only the chip when text exists', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({ text: 'my own words', references: [] })
    store.setInsertionPoint({ textOffset: 12, referenceIndex: 0 })

    store.setErrorContext(...askFor('job_failure', 'Failed job'))

    expect(store.prompt.text).not.toContain(ASKS.job_failure)
    expect(store.prompt.text).toContain('my own words')
  })
  it('treats a whitespace-only draft as empty and prefills the ask', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({ text: '  ', references: [] })
    store.setInsertionPoint({ textOffset: 2, referenceIndex: 0 })

    store.setErrorContext(...askFor('job_failure', 'Failed job'))

    expect(store.prompt.text).toBe(` ${ASKS.job_failure}`)
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', textOffset: 0 },
    ])
  })

  it('keeps reference offsets when the ask follows a draft of only references', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({
      text: '  ',
      references: [{ kind: 'workflow', id: 'wf-a', name: 'a', textOffset: 1 }],
    })

    store.setErrorContext(...askFor('job_failure', 'Failed job'))

    const { text, references } = store.prompt
    expect(text.endsWith(ASKS.job_failure)).toBe(true)
    expect(references).toMatchObject([
      { kind: 'error', textOffset: 0 },
      { kind: 'workflow', id: 'wf-a' },
    ])
    expect(references[1].textOffset).toBeLessThan(
      text.length - ASKS.job_failure.length,
    )
  })

  it('does not treat retyped ask text in a cleared draft as the prefill', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(...askFor('job_failure', 'Failed job'))
    const prefilledText = store.prompt.text
    store.clearDraft()
    store.applyEditorPrompt({ text: prefilledText, references: [] })

    store.setErrorContext(...askFor('node_search', 'ipadapter'))

    expect(store.prompt.text).toContain(ASKS.job_failure)
    expect(store.prompt.text).not.toContain(ASKS.node_search)
  })

  it('remembers an untouched prefill per chat across chat switches', () => {
    const store = useAgentComposerStore()
    store.activateDraft('chat-a')
    store.setErrorContext(...askFor('job_failure', 'Failed job'))
    store.activateDraft('chat-b')
    store.setErrorContext(...askFor('node_search', 'controlnet'))
    store.activateDraft('chat-a')

    store.setErrorContext(...askFor('node_search', 'ipadapter'))

    expect(store.prompt.text).toBe(` ${ASKS.node_search}`)
  })

  it('replaces an untouched ask that sits next to a workflow reference', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({
      text: '',
      references: [{ kind: 'workflow', id: 'wf-a', name: 'a', textOffset: 0 }],
    })
    store.setErrorContext(...askFor('job_failure', 'Failed job'))

    store.setErrorContext(...askFor('node_search', 'ipadapter'))

    expect(store.prompt.text).toContain(ASKS.node_search)
    expect(store.prompt.text).not.toContain(ASKS.job_failure)
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { entryPoint: 'node_search' } },
      { kind: 'workflow', id: 'wf-a' },
    ])
  })

  it('keeps reference offsets inside the text when an untouched ask is replaced', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(...askFor('job_failure', 'Failed job'))
    const { text, references } = store.prompt
    store.applyEditorPrompt({
      text,
      references: [
        ...references,
        { kind: 'workflow', id: 'wf-a', name: 'a', textOffset: text.length },
      ],
    })

    store.setErrorContext(errorContext({ label: 'Second' }))

    for (const reference of store.prompt.references)
      expect(reference.textOffset).toBeLessThanOrEqual(store.prompt.text.length)
  })
})
