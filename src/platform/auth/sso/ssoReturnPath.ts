const SPA_ONLY_CONSENT_PATH = '/oauth/consent'
const SERVED_CONSENT_PATH = '/cloud/oauth/consent'

export function toSsoReturnPath(fullPath: string): string {
  const url = new URL(fullPath, 'http://sso.invalid')
  if (url.pathname.replace(/\/+$/, '') !== SPA_ONLY_CONSENT_PATH) {
    return fullPath
  }
  return `${SERVED_CONSENT_PATH}${url.search}${url.hash}`
}
