/** Storybook mock for `useAuthStore`, whose real store starts Firebase. */
export function useAuthStore() {
  return { userEmail: null }
}
