export type TurnstileMode = 'off' | 'shadow' | 'enforce'

export function normalizeTurnstileMode(raw: string | undefined): TurnstileMode {
  return raw === 'shadow' || raw === 'enforce' ? raw : 'off'
}

export function isTurnstileEnabled(
  mode: TurnstileMode,
  siteKey: string,
): boolean {
  return mode !== 'off' && siteKey !== ''
}
