/** Storybook mock for `useAuthStore`, whose real store starts Firebase. */
export function useAuthStore() {
  return { userEmail: null }
}

/** No story signs in, so these only have to exist for `instanceof` checks. */
export class AuthStoreError extends Error {
  readonly status: number | undefined
  readonly code: string | undefined
}

export class SsoRequiredAuthError extends AuthStoreError {
  readonly organizationId: string | undefined
}
