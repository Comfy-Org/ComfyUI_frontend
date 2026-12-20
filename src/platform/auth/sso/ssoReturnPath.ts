const SPA_ONLY_CONSENT_PATH = '/oauth/consent'
const SERVED_CONSENT_PATH = '/cloud/oauth/consent'

export function toSsoReturnPath(fullPath: string): string {
  const suffixStart = fullPath.search(/[?#]/)
  const pathname =
    suffixStart === -1 ? fullPath : fullPath.slice(0, suffixStart)
  if (pathname.replace(/\/+$/, '') !== SPA_ONLY_CONSENT_PATH) {
    return fullPath
  }
  return `${SERVED_CONSENT_PATH}${suffixStart === -1 ? '' : fullPath.slice(suffixStart)}`
}
