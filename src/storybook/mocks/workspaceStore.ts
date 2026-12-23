/**
 * Storybook mock for `useWorkspaceStore`.
 *
 * The real store starts Firebase, which throws before remote config loads. The
 * Run button only reads whether Shift is held.
 */
export function useWorkspaceStore() {
  return { shiftDown: false }
}
