import type { BillingEnvironment } from './contract'
import { parseUrl } from './url'

export const RETURN_TARGETS = [
  'comfyui_workspace',
  'comfyui_credits',
  'platform_account',
  'platform_billing',
] as const

export type ReturnTarget = (typeof RETURN_TARGETS)[number]

type ReturnTargetDestinations = Readonly<
  Partial<Record<BillingEnvironment, string>>
>

const RETURN_TARGET_DESTINATIONS: Readonly<
  Record<ReturnTarget, ReturnTargetDestinations>
> = {
  comfyui_workspace: {
    production: 'https://cloud.comfy.org/',
    staging: 'https://stagingcloud.comfy.org/',
    test: 'https://testcloud.comfy.org/',
  },
  comfyui_credits: {
    production: 'https://cloud.comfy.org/?settings=plan-credits',
    staging: 'https://stagingcloud.comfy.org/?settings=plan-credits',
    test: 'https://testcloud.comfy.org/?settings=plan-credits',
  },
  platform_account: {
    production: 'https://platform.comfy.org/',
    staging: 'https://stagingplatform.comfy.org/',
    test: 'https://testplatform.comfy.org/',
  },
  platform_billing: {
    production: 'https://platform.comfy.org/profile/billing',
    staging: 'https://stagingplatform.comfy.org/profile/billing',
    test: 'https://testplatform.comfy.org/profile/billing',
  },
}

export function isReturnTarget(value: string): value is ReturnTarget {
  return RETURN_TARGETS.some((target) => target === value)
}

export function resolveReturnTarget(
  target: string,
  environment: BillingEnvironment,
): URL | undefined {
  if (!isReturnTarget(target)) return undefined

  const destination = RETURN_TARGET_DESTINATIONS[target][environment]
  return destination === undefined ? undefined : parseUrl(destination)
}
