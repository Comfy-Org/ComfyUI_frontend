export const MISSING_CUSTOMER_MESSAGE = 'Failed to find customer'

export async function isMissingCustomerResponse(
  response: Response,
): Promise<boolean> {
  if (response.status !== 409) return false
  try {
    const body: unknown = await response.clone().json()
    return (
      typeof body === 'object' &&
      body !== null &&
      'message' in body &&
      body.message === MISSING_CUSTOMER_MESSAGE
    )
  } catch {
    return false
  }
}

export function isCustomerEndpoint(input: string, base?: string): boolean {
  try {
    const { pathname } = new URL(input, base)
    return pathname === '/customers' || pathname.startsWith('/customers/')
  } catch {
    return false
  }
}

export interface CustomerRecoveryDeps {
  readonly request: () => Promise<Response>
  readonly recoverMissingCustomer: () => Promise<void>
  readonly identityUnchanged?: () => boolean
}

async function retryOnceAfterCustomerRecovery(
  response: Response,
  deps: CustomerRecoveryDeps,
): Promise<Response> {
  const {
    request,
    recoverMissingCustomer,
    identityUnchanged = () => true,
  } = deps
  if (!(await isMissingCustomerResponse(response)) || !identityUnchanged()) {
    return response
  }

  try {
    await recoverMissingCustomer()
  } catch (error) {
    console.warn(
      'Customer provisioning during 409 recovery failed; returning original response',
      error,
    )
    return response
  }

  if (!identityUnchanged()) {
    return response
  }

  try {
    return await request()
  } catch (error) {
    console.warn(
      'Retry after customer provisioning failed; returning original 409 response',
      error,
    )
    return response
  }
}

export async function fetchWithCustomerRecovery(
  input: string,
  deps: CustomerRecoveryDeps & {
    readonly base?: string
  },
): Promise<Response> {
  const response = await deps.request()
  if (!isCustomerEndpoint(input, deps.base)) return response
  return retryOnceAfterCustomerRecovery(response, deps)
}
