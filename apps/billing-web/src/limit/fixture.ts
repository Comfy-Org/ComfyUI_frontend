import { SB122_BILLING_HOST, SB122_CLOUD_ORIGIN } from '@/config/billingPreview'
import { BILLING_WEB_ENV, CLOUD_BASE_URL } from '@/config/env'

export const limitPath = '/qa/limit-reload'

export function limitOrigin() {
  return (
    typeof location !== 'undefined' &&
    location.origin === 'https://' + SB122_BILLING_HOST &&
    BILLING_WEB_ENV === 'test' &&
    CLOUD_BASE_URL === SB122_CLOUD_ORIGIN
  )
}

const hashes = {
  Standard: '29b31a6d5652897ba5d3f137a8bc79dee52495b316c9a571a45e845d9a49e4f9',
  Team: '1ae84a5e4e4a68ef2791085a98a999b38f78bd72f25e71aa286149be1cbb8377',
}

export type Fixture = keyof typeof hashes

export async function fingerprint(input: string) {
  const bytes = new TextEncoder().encode('pr-22415:' + input)
  const hash = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}

export async function identifyFixture(
  workspace: string,
): Promise<Fixture | undefined> {
  if (!/^w-[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(workspace)) return
  const digest = await fingerprint(workspace)
  if (digest === hashes.Standard) return 'Standard'
  return digest === hashes.Team ? 'Team' : undefined
}
