import type { ReturnUrlInput } from '@comfyorg/billing-contract'
import { buildReturnUrl } from '@comfyorg/billing-contract'

import { SB122_CLOUD_ORIGIN } from '@/config/billingPreview'
import { BILLING_WEB_ENV, CLOUD_BASE_URL } from '@/config/env'

function previewTarget(target: string): string {
  if (target === 'platform_billing') return 'comfyui_credits'
  if (target === 'platform_account') return 'comfyui_workspace'
  return target
}

export function buildBillingWebReturnUrl(
  input: Omit<ReturnUrlInput, 'environment'>,
): URL | undefined {
  const sandbox = CLOUD_BASE_URL === SB122_CLOUD_ORIGIN
  const url = buildReturnUrl({
    ...input,
    target: sandbox ? previewTarget(input.target) : input.target,
    environment: BILLING_WEB_ENV,
  })
  if (sandbox && url) url.host = new URL(SB122_CLOUD_ORIGIN).host
  return url
}
