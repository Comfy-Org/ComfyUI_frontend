import { describe, expect, it } from 'vitest'

import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'

import { useAgentComposerStore } from './agentComposerStore'

const ASKS = {
  job_failure: 'Why did this fail?',
  node_search: 'Find the node pack for this and install it.'
} as const

function askFor(
  entryPoint: keyof typeof ASKS,
  label: string
): [AgentErrorContext, string] {
  return [
    buildEntryPointContext(entryPoint, {
      label,
      problems: [{ message: label }]
    }),
    ASKS[entryPoint]
  ]
}

function errorContext(
  overrides: Partial<AgentErrorContext> = {}
): AgentErrorContext {
  return {
    scope: 'card',
    count: 2,
    label: 'Missing Inputs',
    severity: 'warning',
    problems: [
      { category: 'missing_media', message: 'image missing' },
      { category: 'missing_media', message: 'video missing' }
    ],
    ...overrides
  }
}

describe('agentComposerStore error context', () => {
  it('keeps references in text order when a new chip replaces the old one', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(errorContext({ label: 'First' }))
    const typed = ' Can you fix this'
    store.applyEditorPrompt({
      text: typed,
      references: [
        ...store.prompt.references,
        { kind: 'workflow', id: 'wf-ref', name: 'other', textOffset: 17 }
      ]
    })
    store.setInsertionPoint({ textOffset: 4, referenceIndex: 1 })

    store.setErrorContext(errorContext({ label: 'Second' }))

    expect(store.prompt.text).toBe(' Can you fix this')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { label: 'Second' }, textOffset: 4 },
      { kind: 'workflow', id: 'wf-ref', name: 'other', textOffset: 17 }
    ])
  })

  it('reuses the chip slot on repeated clicks even when text follows the chip', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({ text: 'ab', references: [] })
    store.setInsertionPoint({ textOffset: 1, referenceIndex: 0 })

    store.setErrorContext(errorContext({ label: 'First' }))
    expect(store.prompt.text).toBe('a b')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { label: 'First' }, textOffset: 1 }
    ])

    store.setErrorContext(errorContext({ label: 'Second' }))
    expect(store.prompt.text).toBe('a b')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { label: 'Second' }, textOffset: 1 }
    ])

    store.setErrorContext(errorContext({ label: 'Third' }))
    expect(store.prompt.text).toBe('a b')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { label: 'Third' }, textOffset: 1 }
    ])
  })

  it('inserts between two references at the same offset when the caret is between them', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({
      text: '',
      references: [
        { kind: 'workflow', id: 'wf-a', name: 'a', textOffset: 0 },
        { kind: 'workflow', id: 'wf-b', name: 'b', textOffset: 0 }
      ]
    })
    store.setInsertionPoint({ textOffset: 0, referenceIndex: 1 })

    store.setErrorContext(errorContext())

    expect(store.prompt.references.map((item) => item.kind)).toEqual([
      'workflow',
      'error',
      'workflow'
    ])
    expect(store.prompt.references[0]).toMatchObject({ id: 'wf-a' })

    store.setErrorContext(errorContext({ label: 'Second' }))

    expect(store.prompt.references.map((item) => item.kind)).toEqual([
      'workflow',
      'error',
      'workflow'
    ])
    expect(store.prompt.references[0]).toMatchObject({ id: 'wf-a' })
    expect(store.prompt.references[2]).toMatchObject({ id: 'wf-b' })
  })

  it('reuses the chip slot when a later reference shares the same separator', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({
      text: 'a b',
      references: [
        {
          kind: 'error',
          id: 'err-1',
          context: errorContext({ label: 'First' }),
          textOffset: 1
        },
        { kind: 'workflow', id: 'wf-ref', name: 'wf', textOffset: 1 }
      ]
    })
    store.setInsertionPoint({ textOffset: 2, referenceIndex: 2 })

    store.setErrorContext(errorContext({ label: 'Second' }))

    expect(store.prompt.text).toBe('a b')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { label: 'Second' }, textOffset: 1 },
      { kind: 'workflow', id: 'wf-ref', textOffset: 1 }
    ])
    expect(store.insertionPoint).toEqual({ textOffset: 2, referenceIndex: 2 })

    store.setErrorContext(errorContext({ label: 'Third' }))

    expect(store.prompt.text).toBe('a b')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { label: 'Third' }, textOffset: 1 },
      { kind: 'workflow', id: 'wf-ref', textOffset: 1 }
    ])
    expect(store.insertionPoint).toEqual({ textOffset: 2, referenceIndex: 2 })
  })

  it('reinserts at the requested slot when the caret moves past a later reference before repeat attachment', () => {
    const store = useAgentComposerStore()
    store.applyEditorPrompt({
      text: 'a  b',
      references: [
        {
          kind: 'error',
          id: 'err-1',
          context: errorContext({ label: 'First' }),
          textOffset: 1
        },
        { kind: 'workflow', id: 'wf-ref', name: 'wf', textOffset: 2 }
      ]
    })
    store.setInsertionPoint({ textOffset: 2, referenceIndex: 2 })

    store.setErrorContext(errorContext({ label: 'Second' }))

    expect(store.prompt.text).toBe('a  b')
    expect(store.prompt.references.map((item) => item.kind)).toEqual([
      'workflow',
      'error'
    ])
    expect(store.errorContext?.label).toBe('Second')
  })

  it('attaches the context as an inline reference and marks the origin', () => {
    const store = useAgentComposerStore()

    store.setErrorContext(errorContext())

    expect(store.errorContext).toEqual(errorContext())
    expect(
      store.prompt.references.filter((r) => r.kind === 'error')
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
      { kind: 'error', textOffset: 0 }
    ])
    expect(store.pendingCaret).toEqual({
      textOffset: ` ${ask}`.length,
      referenceIndex: 1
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
        context: { entryPoint: 'node_search', label: 'ipadapter' }
      }
    ])
  })

  it('keeps an edited prefill and swaps only the chip', () => {
    const store = useAgentComposerStore()
    store.setErrorContext(...askFor('job_failure', 'Failed job'))
    const [chip] = store.prompt.references
    store.applyEditorPrompt({
      text: ' Why did my upscale fail?',
      references: [chip]
    })

    store.setErrorContext(...askFor('node_search', 'ipadapter'))

    expect(store.prompt.text).toBe(' Why did my upscale fail?')
    expect(store.prompt.references).toMatchObject([
      { kind: 'error', context: { entryPoint: 'node_search' } }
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
})
