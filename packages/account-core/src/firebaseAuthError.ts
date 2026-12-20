export interface FirebaseAuthErrorLike {
  code: string
  message: string
}

const POPUP_DISMISSED_CODES: readonly string[] = [
  'auth/popup-closed-by-user',
  'auth/cancelled-popup-request',
  'auth/popup-blocked',
]

const UNAUTHORIZED_DOMAIN_CODES: readonly string[] = [
  'auth/unauthorized-domain',
  'auth/invalid-dynamic-link-domain',
  'auth/unauthorized-continue-uri',
]

export type AuthErrorClassification =
  | { kind: 'unauthorized-domain'; code: string }
  | { kind: 'signup-blocked'; code: string }
  | { kind: 'popup-dismissed'; code: string }
  | { kind: 'auth'; code: string }
  | { kind: 'unknown' }

export function isFirebaseAuthErrorLike(
  error: unknown,
): error is FirebaseAuthErrorLike {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string' &&
    error.code.startsWith('auth/') &&
    'message' in error &&
    typeof error.message === 'string'
  )
}

export function classifyAuthError(error: unknown): AuthErrorClassification {
  if (!isFirebaseAuthErrorLike(error)) return { kind: 'unknown' }
  if (UNAUTHORIZED_DOMAIN_CODES.includes(error.code)) {
    return { kind: 'unauthorized-domain', code: error.code }
  }
  if (error.message.toLowerCase().includes('signup_blocked')) {
    return { kind: 'signup-blocked', code: error.code }
  }
  if (POPUP_DISMISSED_CODES.includes(error.code)) {
    return { kind: 'popup-dismissed', code: error.code }
  }
  return { kind: 'auth', code: error.code }
}

export type AuthToastSeverity = 'error' | 'warning'

export function severityForAuthError(
  classification: AuthErrorClassification,
): AuthToastSeverity {
  return classification.kind === 'popup-dismissed' ? 'warning' : 'error'
}

export type AuthErrorCopy = Readonly<Record<string, string>> & {
  readonly generic: string
  readonly signupBlocked: string
}

const ENUMERATION_NEUTRAL_CODES: ReadonlySet<string> = new Set([
  'auth/user-not-found',
  'auth/wrong-password',
])

export function authErrorMessage(
  classification: AuthErrorClassification,
  copy: AuthErrorCopy,
): string {
  switch (classification.kind) {
    case 'signup-blocked':
      return copy.signupBlocked
    case 'popup-dismissed':
    case 'auth':
      if (ENUMERATION_NEUTRAL_CODES.has(classification.code)) {
        return copy['auth/invalid-credential'] ?? copy.generic
      }
      return copy[classification.code] ?? copy.generic
    case 'unauthorized-domain':
    case 'unknown':
      return copy.generic
  }
}
