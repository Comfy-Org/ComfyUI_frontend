import type { components } from '@/types/comfyRegistryTypes'

type AuditLog = components['schemas']['AuditLog']

const TOOLTIP_PARAM_ALLOWLIST = [
  'credits_used',
  'amount',
  'model',
  'api_name',
  'endpoint',
  'subscription_id',
  'gpu_seconds',
  'duration',
  'charge_micro_usd',
  'input_tokens',
  'output_tokens',
  'cached_input_tokens',
] as const

type TooltipParamKey = (typeof TOOLTIP_PARAM_ALLOWLIST)[number]

const DETAILS_COLUMN_PARAM_KEYS: Partial<
  Record<string, readonly TooltipParamKey[]>
> = {
  credit_added: ['amount'],
  api_usage_completed: ['api_name', 'model'],
}

export function presentTooltipParamKeys(params: Record<string, unknown>) {
  return TOOLTIP_PARAM_ALLOWLIST.filter(
    (key) => params[key] != null && params[key] !== '',
  )
}

export function hasParamsBeyondDetailsColumn(event: AuditLog) {
  const shownInDetails = DETAILS_COLUMN_PARAM_KEYS[event.event_type ?? ''] ?? []
  return presentTooltipParamKeys(event.params || {}).some(
    (key) => !shownInDetails.includes(key),
  )
}

/** Where a grant went, as served; null unless part of it covered earlier usage. */
export function grantUsageSplit(params: AuditLog['params']) {
  const appliedCents = toFiniteNumber(params?.uncovered_usage_applied_cents)
  const availableCents = toFiniteNumber(params?.made_available_cents)
  return appliedCents !== undefined &&
    appliedCents > 0 &&
    availableCents !== undefined
    ? { appliedCents, availableCents }
    : null
}

export function toFiniteNumber(raw: unknown) {
  const value = typeof raw === 'string' && raw.trim() ? Number(raw) : raw
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}
