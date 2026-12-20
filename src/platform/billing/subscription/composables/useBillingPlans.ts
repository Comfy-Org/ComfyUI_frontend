import { computed, effectScope, readonly, ref, watch } from 'vue'

import type {
  BillingPlansResponse,
  Plan,
  TeamCreditStops,
} from '@comfyorg/billing-core'
import type {
  PlanProjectChange,
  SubscriptionPaymentRecovery,
} from '@comfyorg/ingest-types'
import { zSubscriptionPaymentRecovery } from '@comfyorg/ingest-types/zod'
import { reportError } from '@comfyorg/telemetry/reportError'
import { billingApi } from '@/platform/billing/api/billingApi'
import { readOnRail } from '@/platform/billing/composables/readOnRail'
import { sessionEndedReporting } from '@/platform/billing/composables/sessionEndedReporting'
import { useBillingReadRail } from '@/platform/billing/composables/useBillingReadRail'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { t } from '@/i18n'

const plans = ref<Plan[]>([])
const currentPlanSlug = ref<string | null>(null)
const teamCreditStops = ref<TeamCreditStops | null>(null)
const cancelProjectChange = ref<PlanProjectChange | undefined>()
const catalogRevision = ref(0)
const subscriptionPaymentRecovery = ref<SubscriptionPaymentRecovery | null>(
  null,
)
const isLoading = ref(false)
const error = ref<string | null>(null)
let fetchPromise: Promise<void> | null = null
let fetchPromiseScopeKey: string | null = null
let adoptedScopeKey: string | null = null
let errorScopeKey: string | null = null
let isScopeWatcherInitialized = false
const MAX_SCOPE_REISSUES = 4

function billingScopeKey(): string {
  const identity = useCurrentUser().resolvedUserInfo.value?.id ?? 'anonymous'
  const workspace = useWorkspaceIdentity().activeWorkspaceId ?? 'personal'
  return `${identity}:${workspace}`
}

function clearCatalog(): void {
  plans.value = []
  currentPlanSlug.value = null
  teamCreditStops.value = null
  cancelProjectChange.value = undefined
  subscriptionPaymentRecovery.value = null
  adoptedScopeKey = null
  error.value = null
  errorScopeKey = null
}

function isAnonymousScope(scopeKey: string): boolean {
  return scopeKey.startsWith('anonymous:')
}

function hasCatalogForScope(scopeKey: string): boolean {
  return adoptedScopeKey === scopeKey && plans.value.length > 0
}

function reportCatalogFallback(err: unknown, hasCachedPlans: boolean): void {
  const hasTeamCreditStops = (teamCreditStops.value?.stops.length ?? 0) > 0
  reportError(err, {
    surface: 'billing',
    errorType: 'cloud_billing_plan_catalog_fallback',
    tags: {
      failure_kind: 'degraded',
      feature_area: 'billing',
      has_cached_plans: hasCachedPlans,
      has_team_credit_stops: hasTeamCreditStops,
      operation: 'load',
      outcome: hasCachedPlans ? 'recovered' : 'failed',
    },
    level: 'warning',
    ...sessionEndedReporting(err),
  })
}

function ensureScopeWatcher(): void {
  if (isScopeWatcherInitialized) return
  isScopeWatcherInitialized = true
  effectScope(true).run(() =>
    watch(billingScopeKey, (scopeKey) => {
      if (adoptedScopeKey !== null && adoptedScopeKey !== scopeKey)
        clearCatalog()
      else if (errorScopeKey !== null && errorScopeKey !== scopeKey) {
        error.value = null
        errorScopeKey = null
      }
    }),
  )
}

export function useBillingPlans() {
  ensureScopeWatcher()
  function adopt(
    response: BillingPlansResponse,
    scopeKey: string,
  ): TypeError | undefined {
    if (!Array.isArray(response.plans)) {
      return new TypeError('Billing plans response did not contain a plan list')
    }
    if (
      response.team_credit_stops != null &&
      !Array.isArray(response.team_credit_stops.stops)
    ) {
      return new TypeError(
        'Billing plans response did not contain a team credit stop list',
      )
    }
    plans.value = response.plans
    currentPlanSlug.value = response.current_plan_slug ?? null
    teamCreditStops.value = response.team_credit_stops ?? null
    cancelProjectChange.value = response.cancel_project_change
    const recovery = zSubscriptionPaymentRecovery.safeParse(
      response.subscription_payment_recovery,
    )
    subscriptionPaymentRecovery.value = recovery.success ? recovery.data : null
    adoptedScopeKey = scopeKey
    catalogRevision.value++
  }

  function fetchPlans(reissueCount = 0): Promise<void> {
    const scopeKey = billingScopeKey()
    if (fetchPromise && fetchPromiseScopeKey === scopeKey) return fetchPromise
    if (adoptedScopeKey !== null && adoptedScopeKey !== scopeKey) {
      clearCatalog()
    } else if (errorScopeKey !== null && errorScopeKey !== scopeKey) {
      error.value = null
      errorScopeKey = null
    }
    const rail = useBillingReadRail()
    const priorError = error.value
    isLoading.value = true
    error.value = null

    const reissueForCurrentScope = (): Promise<void> | undefined => {
      const currentScope = billingScopeKey()
      if (errorScopeKey === currentScope) error.value = priorError
      if (isAnonymousScope(currentScope)) return
      if (currentScope === scopeKey) return
      if (reissueCount >= MAX_SCOPE_REISSUES) {
        const exhaustion = new Error(t('subscription.plansLoadFailed'), {
          cause: { reissueCount, scopeKey: currentScope },
        })
        error.value ??= t('subscription.plansLoadFailed')
        errorScopeKey = currentScope
        reportCatalogFallback(exhaustion, hasCatalogForScope(currentScope))
        return
      }
      if (fetchPromise === request) {
        fetchPromise = null
        fetchPromiseScopeKey = null
      }
      return fetchPlans(reissueCount + 1)
    }

    const recordCatalogFailure = (err: unknown): void => {
      error.value = err instanceof Error ? err.message : 'Failed to fetch plans'
      errorScopeKey = scopeKey
      reportCatalogFallback(err, hasCatalogForScope(scopeKey))
    }

    const request: Promise<void> = (
      rail
        ? readOnRail(rail.readPlans, 'getBillingPlans')
        : billingApi.getBillingPlans()
    )
      .then((response) => {
        if (fetchPromise !== request) return fetchPromise ?? undefined
        if (response === undefined || billingScopeKey() !== scopeKey)
          return reissueForCurrentScope()
        const rejection = adopt(response, scopeKey)
        if (rejection) recordCatalogFailure(rejection)
      })
      .catch((err: unknown) => {
        if (fetchPromise !== request) return fetchPromise ?? undefined
        if (billingScopeKey() !== scopeKey) {
          return reissueForCurrentScope()
        }
        recordCatalogFailure(err)
      })
      .finally(() => {
        if (fetchPromise !== request) return
        isLoading.value = false
        fetchPromise = null
        fetchPromiseScopeKey = null
      })

    fetchPromise = request
    fetchPromiseScopeKey = scopeKey
    return request
  }

  const monthlyPlans = computed(() =>
    plans.value.filter((p) => p.duration === 'MONTHLY'),
  )

  const annualPlans = computed(() =>
    plans.value.filter((p) => p.duration === 'ANNUAL'),
  )

  function getPlanBySlug(slug: string) {
    return plans.value.find((p) => p.slug === slug)
  }

  function getPlansForTier(tier: Plan['tier']) {
    return plans.value.filter((p) => p.tier === tier)
  }

  const isCurrentPlan = (slug: string) => currentPlanSlug.value === slug

  return {
    plans,
    currentPlanSlug,
    teamCreditStops,
    cancelProjectChange,
    catalogRevision: readonly(catalogRevision),
    subscriptionPaymentRecovery,
    isLoading,
    error,
    monthlyPlans,
    annualPlans,
    fetchPlans,
    getPlanBySlug,
    getPlansForTier,
    isCurrentPlan,
  }
}
