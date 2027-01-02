import { describe, expect, it, vi } from 'vitest'

import { toTurnId } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import type { ChatSession } from '@/workbench/extensions/agent/stores/agent/agentChatHistoryStore'
import type { ConversationEntry } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { HistoryGroups } from '@/workbench/extensions/agent/utils/chatHistoryGroups'

import { deriveSessionTitle, withCurrentSessionTitle } from './sessionTitle'

function userEntry(text: string): ConversationEntry {
  return { id: toTurnId('turn-1'), role: 'user', text }
}

describe('deriveSessionTitle', () => {
  it.for([
    ['a ZWJ family emoji', '👨‍👩‍👧‍👦'],
    ['a flag', '🇺🇸'],
    ['a letter with a combining accent', 'é'],
  ])('keeps %s whole at the truncation boundary', ([, cluster]) => {
    expect(
      deriveSessionTitle([userEntry(`${'a'.repeat(59)}${cluster}tail`)]),
    ).toBe(`${'a'.repeat(59)}${cluster}`)
  })

  it('does not leave trailing whitespace at the truncation boundary', () => {
    expect(deriveSessionTitle([userEntry(`${'a'.repeat(59)} tail`)])).toBe(
      'a'.repeat(59),
    )
  })

  it('normalizes raw workflow reference links in derived fallback titles', () => {
    expect(
      deriveSessionTitle([
        userEntry('Fix [Portrait flow](workflow://wf-123)  lighting'),
      ]),
    ).toBe('Fix Portrait flow lighting')
  })

  it('keeps an earlier unbalanced literal bracket before a workflow link', () => {
    expect(
      deriveSessionTitle([
        userEntry('Normalize to [0,1) in [Flow](workflow://wf-1)'),
      ]),
    ).toBe('Normalize to [0,1) in Flow')
  })

  it('returns undefined without a user message', () => {
    expect(deriveSessionTitle([])).toBeUndefined()
  })

  it('skips failed pending user entries when deriving the chat title', () => {
    const failedEntry: ConversationEntry = {
      id: toTurnId('cm-failed'),
      role: 'user',
      text: 'Failed before thread creation',
      pending: {
        clientMessageId: 'cm-failed',
        status: 'failed',
        failure: { kind: 'request', message: 'Rejected' },
      },
    }
    expect(deriveSessionTitle([failedEntry])).toBeUndefined()
    expect(
      deriveSessionTitle([failedEntry, userEntry('Accepted thread starter')]),
    ).toBe('Accepted thread starter')
  })

  it('defers building the grapheme segmenter until a title is derived', async () => {
    vi.spyOn(Intl, 'Segmenter')
    vi.resetModules()

    const sessionTitle = await import('./sessionTitle')
    expect(Intl.Segmenter).not.toHaveBeenCalled()

    expect(sessionTitle.deriveSessionTitle([userEntry('hello')])).toBe('hello')
    expect(Intl.Segmenter).toHaveBeenCalledOnce()
  })

  it('falls back to code points when Intl.Segmenter is unavailable', async () => {
    const originalIntl = Intl
    vi.stubGlobal(
      'Intl',
      Object.create(originalIntl, {
        Segmenter: { value: undefined, configurable: true },
      }),
    )

    try {
      vi.resetModules()
      const sessionTitle = await import('./sessionTitle')

      expect(
        sessionTitle.deriveSessionTitle([
          userEntry(`${'a'.repeat(59)}🙂trailing`),
        ]),
      ).toBe(`${'a'.repeat(59)}🙂`)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('withCurrentSessionTitle', () => {
  const session = (
    id: string,
    titleSource: ChatSession['titleSource'],
  ): ChatSession => ({ id, title: `preview ${id}`, updatedAt: 1, titleSource })

  const groupsOf = (current: ChatSession[], other: ChatSession[] = []) => {
    const currentItems = current.map((s) => ({
      session: s,
      workflowName: 'Portrait',
      isCurrent: true,
    }))
    const otherItems = other.map((s) => ({
      session: s,
      workflowName: 'Portrait',
      isCurrent: false,
    }))
    return {
      recent: [...currentItems, ...otherItems],
      workflows: [
        {
          key: 'wf-1',
          workflowId: 'wf-1',
          workflowName: 'Portrait',
          isOpen: true,
          isCurrent: true,
          items: [...currentItems, ...otherItems],
        },
      ],
    } satisfies HistoryGroups
  }

  it('replaces the preview of the active fallback session in recent and workflows', () => {
    const groups = groupsOf([session('a', 'fallback')])
    const patched = withCurrentSessionTitle(groups, 'First message')

    expect(patched.recent[0]?.session.title).toBe('First message')
    expect(patched.workflows[0]?.items[0]?.session.title).toBe('First message')
  })

  it('keeps a server-authored title', () => {
    const groups = groupsOf([session('a', 'server')])
    const patched = withCurrentSessionTitle(groups, 'First message')

    expect(patched.recent[0]?.session.title).toBe('preview a')
    expect(patched.workflows[0]?.items[0]?.session.title).toBe('preview a')
  })

  it('leaves non-current sessions untouched', () => {
    const groups = groupsOf(
      [session('a', 'fallback')],
      [session('b', 'fallback')],
    )
    const patched = withCurrentSessionTitle(groups, 'First message')

    expect(patched.recent[1]?.session).toEqual(session('b', 'fallback'))
    expect(patched.workflows[0]?.items[1]?.session).toEqual(
      session('b', 'fallback'),
    )
  })

  it('leaves the groups untouched without a title', () => {
    const groups = groupsOf([session('a', 'fallback')])

    expect(withCurrentSessionTitle(groups, undefined)).toBe(groups)
  })
})
