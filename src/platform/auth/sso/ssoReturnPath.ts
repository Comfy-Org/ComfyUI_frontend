const SPA_ONLY_CONSENT_PATH = '/oauth/consent'
const SERVED_CONSENT_PATH = '/cloud/oauth/consent'

/**
 * The path SSO's callback can land on with a full page load. The server
 * serves the consent page only at `/cloud/oauth/consent`, which the SPA then
 * redirects; a direct `/oauth/consent` load gets a 404. Remove together with
 * that redirect route once BE-4146 serves `/oauth/consent`.
 */
export function toSsoReturnPath(fullPath: string): string {
  // Split by hand: `new URL` throws for a path such as `//`.
  const suffixStart = fullPath.search(/[?#]/)
  const pathname =
    suffixStart === -1 ? fullPath : fullPath.slice(0, suffixStart)
  if (pathname.replace(/\/+$/, '') !== SPA_ONLY_CONSENT_PATH) {
    return fullPath
  }
  return `${SERVED_CONSENT_PATH}${suffixStart === -1 ? '' : fullPath.slice(suffixStart)}`
}
