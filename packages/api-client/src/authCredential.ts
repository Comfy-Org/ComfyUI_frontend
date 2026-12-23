import type {
  ApiKeyAuthHeader,
  AuthCredential,
  AuthHeader,
  LoggedInAuthHeader,
} from './authTypes'

const HEADER_CREDENTIAL = {
  Authorization: 'bearer',
  'X-API-KEY': 'api-key',
} as const satisfies Record<
  keyof LoggedInAuthHeader | keyof ApiKeyAuthHeader,
  AuthCredential
>

export function authCredentialOf(header: AuthHeader | null): AuthCredential {
  if (header === null) return 'none'
  const headerKey = Object.keys(HEADER_CREDENTIAL).find((key) => key in header)
  return headerKey === undefined
    ? 'none'
    : HEADER_CREDENTIAL[headerKey as keyof typeof HEADER_CREDENTIAL]
}

export function notifyAuthCredential(
  callback: ((credential: AuthCredential) => void) | undefined,
  credential: AuthCredential,
): void {
  try {
    callback?.(credential)
  } catch (error) {
    console.warn('onAuthCredential callback failed:', error)
  }
}
