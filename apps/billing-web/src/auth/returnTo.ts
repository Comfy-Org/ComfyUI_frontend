import { safeInternalPath } from '@comfyorg/account-core/redirect'

const HOME = '/'

export function safeReturnTo(raw: unknown): string {
  const candidate = Array.isArray(raw) ? raw[0] : raw
  return safeInternalPath(
    typeof candidate === 'string' ? candidate : undefined,
    window.location.origin,
    HOME,
  )
}
