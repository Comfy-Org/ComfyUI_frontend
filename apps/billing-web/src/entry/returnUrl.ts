import type { ReturnUrlInput } from '@comfyorg/billing-contract'
import { buildReturnUrl } from '@comfyorg/billing-contract'

import { BILLING_WEB_ENV, CLOUD_BASE_URL } from '@/config/env'

export const PREVIEW_CLOUD_ORIGIN = CLOUD_BASE_URL.endsWith(
  '.testenvs.comfy.org'
)
  ? CLOUD_BASE_URL
  : undefined

export function buildBillingWebReturnUrl(
  input: Omit<ReturnUrlInput, 'environment'>
): URL | undefined {
  let target = input.target
  if (PREVIEW_CLOUD_ORIGIN) {
    if (target === 'platform_billing') target = 'comfyui_credits'
    if (target === 'platform_account') target = 'comfyui_workspace'
  }

  const url = buildReturnUrl({ ...input, target, environment: BILLING_WEB_ENV })
  if (url && PREVIEW_CLOUD_ORIGIN) url.host = new URL(PREVIEW_CLOUD_ORIGIN).host
  return url
}
