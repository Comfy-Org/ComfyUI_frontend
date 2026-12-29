import { describe, expect, it } from 'vitest'

import {
  initialChatHistorySearchState,
  isSearchingChatHistory,
  transitionChatHistorySearch,
} from './chatHistorySearchState'

describe('chat history search transitions', () => {
  it('searches on non-empty text and returns to idle when it is emptied', () => {
    const typed = transitionChatHistorySearch(initialChatHistorySearchState, {
      type: 'type',
      text: 'plan',
    })
    const emptied = transitionChatHistorySearch(typed.state, {
      type: 'type',
      text: '',
    })

    expect(typed.state).toEqual({ text: 'plan' })
    expect(isSearchingChatHistory(typed.state)).toBe(true)
    expect(emptied.state).toEqual(initialChatHistorySearchState)
    expect(isSearchingChatHistory(emptied.state)).toBe(false)
  })

  it('keeps whitespace-only text in the field but treats it as idle', () => {
    const { state } = transitionChatHistorySearch(
      { text: 'plan' },
      {
        type: 'type',
        text: '   ',
      },
    )

    expect(state).toEqual({ text: '   ' })
    expect(isSearchingChatHistory(state)).toBe(false)
  })

  it('clears non-empty text on Esc and stays in History', () => {
    expect(
      transitionChatHistorySearch({ text: 'a' }, { type: 'escape' }),
    ).toEqual({ state: initialChatHistorySearchState, effect: 'none' })
  })

  it('clears whitespace-only text on Esc before leaving History', () => {
    expect(
      transitionChatHistorySearch({ text: '  ' }, { type: 'escape' }),
    ).toEqual({ state: initialChatHistorySearchState, effect: 'none' })
  })

  it('leaves History on Esc when the field is empty', () => {
    expect(
      transitionChatHistorySearch(initialChatHistorySearchState, {
        type: 'escape',
      }),
    ).toEqual({
      state: initialChatHistorySearchState,
      effect: 'leaveHistory',
    })
  })
})
