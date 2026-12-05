/** The search results listbox, which the search field controls. */
export const RESULTS_LISTBOX_ID = 'new-tab-start-results'

/** The DOM id of the results option at this index in the menu's targets. */
export function resultOptionId(index: number): string {
  return `new-tab-start-option-${index}`
}
