import { SB122_BILLING_HOST, SB122_CLOUD_ORIGIN } from '@/config/billingPreview'
import { BILLING_WEB_ENV, CLOUD_BASE_URL } from '@/config/env'

export const c16Path = '/qa/c16-reload'

export function onPreview() {
  return (
    typeof location !== 'undefined' &&
    location.origin === 'https://' + SB122_BILLING_HOST &&
    BILLING_WEB_ENV === 'test' &&
    CLOUD_BASE_URL === SB122_CLOUD_ORIGIN
  )
}
