import type {
  BillingEntryInput,
  BillingEnvironment,
  BillingIntent,
  ReturnTarget,
} from '@comfyorg/billing-contract'
import {
  buildBillingEntryUrl,
  resolveReturnTarget,
} from '@comfyorg/billing-contract'
import type { DeployEnv } from '@comfyorg/shared-frontend-utils/telemetry'
import { resolveDeployEnv } from '@comfyorg/telemetry/rumContext'

import { getComfyCloudBaseUrl } from '@/config/comfyApi'
import type { HostedBillingDestination } from '@/platform/billing/billingWeb'
import { getBillingWebUrl } from '@/platform/billing/billingWeb'

export type HostedBillingRoute =
  | { readonly kind: 'billing_web'; readonly url: URL }
  | { readonly kind: 'provider' }

export type HostedBillingRouteFields = Pick<
  BillingEntryInput,
  | 'plan'
  | 'workspaceId'
  | 'teamCreditStopId'
  | 'correlationId'
  | 'source'
  | 'operationId'
  | 'amountCents'
  | 'autoTopUp'
  | 'purchaseId'
>

const PROVIDER: HostedBillingRoute = { kind: 'provider' }

const PRODUCT = 'comfyui'
const RETURN_TO: ReturnTarget = 'comfyui_workspace'

const BILLING_ENVIRONMENT_BY_DEPLOY_ENV: Readonly<
  Record<DeployEnv, BillingEnvironment>
> = {
  'prod-v2': 'production',
  'stg-v2': 'staging',
  'test-v2': 'test',
}

function hostnameOf(url: string): string | undefined {
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}

export function hostBillingEnvironment(
  cloudBaseUrl = getComfyCloudBaseUrl(),
): BillingEnvironment | undefined {
  const hostname = hostnameOf(cloudBaseUrl)
  if (hostname === undefined) return undefined

  const deployEnv = resolveDeployEnv(hostname)
  return deployEnv === undefined
    ? undefined
    : BILLING_ENVIRONMENT_BY_DEPLOY_ENV[deployEnv]
}

function underBase(base: URL, entry: URL): URL {
  const prefix = base.pathname.replace(/\/$/, '')
  return new URL(`${prefix}${entry.pathname}${entry.search}`, base.origin)
}

export function hostedBillingRoute(
  destination: HostedBillingDestination,
  intent: BillingIntent,
  fields: HostedBillingRouteFields = {},
  billingWebBase: URL | null = getBillingWebUrl(),
  environment: BillingEnvironment | undefined = hostBillingEnvironment(),
): HostedBillingRoute {
  if (destination !== 'billing_web' || !billingWebBase) return PROVIDER
  if (!environment || !resolveReturnTarget(RETURN_TO, environment)) {
    return PROVIDER
  }

  const entry = buildBillingEntryUrl({
    ...fields,
    billingOrigin: billingWebBase,
    intent,
    product: PRODUCT,
    returnTo: RETURN_TO,
  })
  return entry.status === 'ok'
    ? { kind: 'billing_web', url: underBase(billingWebBase, entry.url) }
    : PROVIDER
}
