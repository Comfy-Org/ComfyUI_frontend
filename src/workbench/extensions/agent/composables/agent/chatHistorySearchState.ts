export type ChatHistorySearchState = {
  text: string
}

export type ChatHistorySearchEvent =
  | { type: 'type'; text: string }
  | { type: 'escape' }

export type ChatHistorySearchEffect = 'none' | 'leaveHistory'

export const initialChatHistorySearchState: ChatHistorySearchState = {
  text: '',
}

export function isSearchingChatHistory(state: ChatHistorySearchState): boolean {
  return state.text.trim() !== ''
}

export function transitionChatHistorySearch(
  state: ChatHistorySearchState,
  event: ChatHistorySearchEvent,
): { state: ChatHistorySearchState; effect: ChatHistorySearchEffect } {
  switch (event.type) {
    case 'type':
      return { state: { text: event.text }, effect: 'none' }
    case 'escape':
      return {
        state: initialChatHistorySearchState,
        effect: state.text === '' ? 'leaveHistory' : 'none',
      }
  }
}
