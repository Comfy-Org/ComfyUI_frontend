interface DeletableUserCredential {
  user: { delete: () => Promise<void> }
}

function reportWithoutDisplacingOriginalError(
  report: ((error: unknown) => void) | undefined,
  error: unknown,
): void {
  try {
    report?.(error)
  } catch {
    void 0
  }
}

export async function signUpWithProvisioning<
  T extends DeletableUserCredential,
>(deps: {
  createUser: () => Promise<T>
  provisionCustomer: (credential: T) => Promise<unknown>
  onRollbackFailure?: (error: unknown) => void
}): Promise<T> {
  const credential = await deps.createUser()
  try {
    await deps.provisionCustomer(credential)
  } catch (error) {
    try {
      try {
        await credential.user.delete()
      } catch {
        await credential.user.delete()
      }
    } catch (rollbackError) {
      reportWithoutDisplacingOriginalError(
        deps.onRollbackFailure,
        rollbackError,
      )
    }
    throw error
  }
  return credential
}

export async function socialSignInWithProvisioning<T>(deps: {
  signIn: () => Promise<T>
  provisionCustomer: (credential: T) => Promise<unknown>
}): Promise<T> {
  const credential = await deps.signIn()
  await deps.provisionCustomer(credential)
  return credential
}

export const CUSTOMER_PROVISIONING_PATH = '/customers'

export function customerProvisioningRequest(options: {
  authHeaders: Record<string, string>
  signupSource: string
  turnstileToken?: string
  signal?: AbortSignal
}): RequestInit {
  const { authHeaders, signupSource, turnstileToken, signal } = options
  return {
    method: 'POST',
    headers: { ...authHeaders, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      signup_source: signupSource,
      ...(turnstileToken ? { turnstile_token: turnstileToken } : {}),
    }),
    ...(signal ? { signal } : {}),
  }
}
