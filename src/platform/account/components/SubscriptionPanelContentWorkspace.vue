<template>
  <div
    class="flex grow flex-col overflow-auto pt-2"
    @scroll="handlePanelScroll"
  >
    <DefineWorkspaceMenu>
      <Menu :items="menuEntries">
        <template #trigger>
          <Button
            :tooltip="$t('g.moreOptions')"
            variant="secondary"
            size="icon-lg"
            icon="icon-[lucide--ellipsis]"
            :aria-label="$t('g.moreOptions')"
          />
        </template>
      </Menu>
    </DefineWorkspaceMenu>
    <!-- Loading state while subscription is being set up -->
    <div v-if="isSettingUp" class="rounded-2xl border p-6">
      <div class="flex items-center gap-2 py-4 text-muted-foreground">
        <i
          class="icon-[lucide--loader-circle] animate-spin motion-reduce:animate-none"
        />
        <span>{{ $t('billingOperation.subscriptionProcessing') }}</span>
      </div>
      <Button
        v-if="subscriptionActionUrl && permissions.canManageSubscription"
        variant="primary"
        size="lg"
        class="font-normal"
        @click="openSubscriptionVerification"
      >
        {{ $t('subscription.preview.completeVerification') }}
      </Button>
    </div>

    <!-- Billing data still loading: avoid rendering a false Free/$0 plan -->
    <div v-else-if="isLoading && !subscription" class="rounded-2xl border p-6">
      <div class="flex items-center gap-2 py-4 text-muted-foreground">
        <i
          class="icon-[lucide--loader-circle] animate-spin motion-reduce:animate-none"
        />
        <span>{{ $t('g.loading') }}</span>
      </div>
    </div>

    <!-- Billing fetch failed: offer retry rather than a misleading Free plan -->
    <div
      v-else-if="error && !subscription"
      class="flex flex-col items-start gap-3 rounded-2xl border p-6"
    >
      <div class="flex items-center gap-2 text-muted-foreground">
        <i class="icon-[lucide--circle-alert] text-destructive" />
        <span class="text-sm">{{ $t('subscription.planLoadError') }}</span>
      </div>
      <Button
        variant="secondary"
        size="lg"
        class="font-normal"
        :loading="isLoading"
        @click="handleRetry"
      >
        {{ $t('subscription.planLoadErrorRetry') }}
      </Button>
    </div>

    <template v-else>
      <!-- Cancelled subscription info card -->
      <div
        v-if="showSubscriptionStateCard"
        data-testid="subscription-state-card"
        class="mb-6 flex gap-1 rounded-2xl border border-warning bg-warning/20 p-4"
      >
        <div
          class="flex size-8 shrink-0 items-center justify-center rounded-full text-warning"
        >
          <i class="icon-[lucide--info]" />
        </div>
        <div class="flex flex-col gap-2 text-sm">
          <h2 class="m-0 pt-1.5 font-bold text-foreground">
            {{ subscriptionStateCardTitle }}
          </h2>
          <p class="m-0 text-muted-foreground">
            {{ subscriptionStateCardDescription }}
          </p>
        </div>
      </div>

      <div class="rounded-2xl border p-6">
        <div>
          <div
            class="flex flex-col gap-4 md:flex-row md:items-center md:justify-between md:gap-2"
          >
            <!-- OWNER Unsubscribed TEAM workspace -->
            <template v-if="showTeamSubscribePrompt">
              <div class="flex flex-col gap-2">
                <h3
                  :class="
                    cn(
                      'm-0 font-bold text-foreground',
                      showInactiveTeamSubscription ? 'text-base' : 'text-sm'
                    )
                  "
                >
                  {{
                    $t(
                      showInactiveTeamSubscription
                        ? 'subscription.inactiveTeamTitle'
                        : 'subscription.workspaceNotSubscribed'
                    )
                  }}
                </h3>
                <div class="text-sm text-muted-foreground">
                  {{
                    $t(
                      showInactiveTeamSubscription
                        ? 'subscription.inactiveTeamDescription'
                        : 'subscription.subscriptionRequiredMessage'
                    )
                  }}
                </div>
              </div>
              <div class="flex flex-wrap gap-2 md:ml-auto">
                <Button
                  v-if="
                    permissions.canManageSubscription &&
                    (isCloud || showInactiveTeamSubscription)
                  "
                  size="lg"
                  variant="secondary"
                  class="bg-muted font-normal"
                  @click="manageSubscription"
                >
                  {{ $t('subscription.billingAndInvoices') }}
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  class="font-normal"
                  @click="handleSubscribeWorkspace"
                >
                  {{
                    $t(
                      showInactiveTeamSubscription
                        ? 'subscription.reactivatePlan'
                        : 'subscription.subscribeNow'
                    )
                  }}
                </Button>
                <WorkspaceMenu
                  v-if="showInactiveTeamSubscription && menuEntries.length > 0"
                />
              </div>
            </template>

            <!-- MEMBER View - read-only, workspace not subscribed -->
            <template v-else-if="isMemberView">
              <div class="flex flex-col gap-2 text-sm">
                <h3 class="m-0 font-bold text-foreground">
                  {{ $t('subscription.workspaceNotSubscribed') }}
                </h3>
                <div class="text-muted-foreground">
                  {{ $t('subscription.contactOwnerToSubscribe') }}
                </div>
              </div>
            </template>

            <!-- OWNER personal workspace without subscription (Free plan) -->
            <template v-else-if="isPersonalFree">
              <div class="flex flex-col gap-2">
                <h3 class="m-0 text-base font-bold text-foreground">
                  {{ $t('subscription.tiers.free.name') }}
                </h3>
                <div
                  v-if="!isPriceCycleUnknown"
                  class="flex items-baseline gap-1 font-inter"
                >
                  <span class="text-2xl font-semibold">{{ displayPrice }}</span>
                  <span class="text-base">{{ priceUnitLabel }}</span>
                </div>
              </div>
              <div class="flex flex-wrap gap-2 md:ml-auto">
                <Button
                  v-if="isCloud && permissions.canManageSubscription"
                  size="lg"
                  variant="secondary"
                  class="bg-muted font-normal"
                  @click="manageSubscription"
                >
                  {{ $t('subscription.billingAndInvoices') }}
                </Button>
                <Button
                  variant="primary"
                  size="lg"
                  class="font-normal"
                  @click="handleSubscribeWorkspace"
                >
                  {{ $t('subscription.subscribe') }}
                </Button>
                <WorkspaceMenu v-if="menuEntries.length > 0" />
              </div>
            </template>

            <!-- Normal Subscribed State (Owner with subscription, or member viewing subscribed workspace) -->
            <template v-else>
              <div class="flex flex-col gap-2">
                <div class="flex items-center gap-2">
                  <h3 class="m-0 text-base font-bold text-foreground">
                    {{ planDisplayName }}
                  </h3>
                  <Badge
                    v-if="planStatusBadge"
                    data-testid="plan-status-badge"
                    variant="label"
                    :severity="planStatusBadge.severity"
                  >
                    {{ planStatusBadge.label }}
                  </Badge>
                </div>
                <div
                  v-if="!isNonCatalogPlan && !isPriceCycleUnknown"
                  class="flex items-baseline gap-1 font-inter"
                >
                  <span class="text-2xl font-semibold">{{ displayPrice }}</span>
                  <span class="text-base">{{ priceUnitLabel }}</span>
                </div>
                <div
                  v-if="planDateDisplay"
                  class="text-sm text-muted-foreground"
                >
                  {{ planDateDisplay }}
                </div>
                <p
                  v-if="isEndedEnterprise"
                  class="m-0 text-sm text-muted-foreground"
                >
                  {{ $t('subscription.inactiveEnterpriseDescription') }}
                </p>
              </div>

              <div
                v-if="
                  canAccessSubscriptionFeatures ||
                  (isCloud && permissions.canManageSubscription)
                "
                class="flex flex-wrap gap-2 md:ml-auto"
              >
                <Button
                  v-if="
                    permissions.canManageSubscription &&
                    (isCloud || !isFreeTierPlan)
                  "
                  size="lg"
                  variant="secondary"
                  class="bg-muted font-normal"
                  @click="manageSubscription"
                >
                  {{
                    $t(
                      isCloud
                        ? 'subscription.billingAndInvoices'
                        : 'subscription.manageBilling'
                    )
                  }}
                </Button>
                <!-- The server capability alone decides who may reactivate:
                     hideLifecycleCapabilities closes this for sales-managed
                     tiers (cloud common/billing/policy/capabilities.go). -->
                <Button
                  v-if="isSubscriptionCancelled && canReactivatePlan"
                  size="lg"
                  variant="primary"
                  class="font-normal"
                  :loading="isResubscribing"
                  @click="handleResubscribe"
                >
                  {{ $t('subscription.reactivatePlan') }}
                </Button>
                <Button
                  v-else-if="
                    !isSubscriptionCancelled &&
                    canAccessSubscriptionFeatures &&
                    canChangePlan
                  "
                  size="lg"
                  variant="secondary"
                  class="bg-muted font-normal"
                  :data-dd-action-name="BILLING_ACTION_NAME.upgradePlanPanel"
                  @click="handleUpgrade"
                >
                  {{
                    isInPersonalWorkspace && !isTeamPlan
                      ? $t('subscription.upgradePlan')
                      : $t('subscription.changePlan')
                  }}
                </Button>
                <WorkspaceMenu v-if="menuEntries.length > 0" />
              </div>
            </template>
          </div>
        </div>

        <div class="flex flex-col gap-6 pt-6 lg:flex-row lg:items-stretch">
          <div class="w-full lg:max-w-md">
            <component
              :is="creditsTile"
              :zero-state="showZeroState"
              :inactive-plan="showInactiveTeamSubscription || isEndedEnterprise"
            />
          </div>

          <div
            v-if="
              !isNonCatalogPlan &&
              (canAccessSubscriptionFeatures ||
                isPersonalFree ||
                showInactiveTeamSubscription)
            "
            class="flex flex-col gap-2"
          >
            <i18n-t
              v-if="isTeamActive || showInactiveTeamSubscription"
              :keypath="
                showInactiveTeamSubscription
                  ? 'subscription.inactiveTeamPlanIncludes'
                  : 'subscription.teamPlanIncludes'
              "
              tag="div"
              class="text-sm text-muted-foreground"
            >
              <template #plan>
                <span class="text-foreground">
                  {{ $t('subscription.tiers.pro.name') }}
                </span>
              </template>
            </i18n-t>
            <div
              v-else-if="isPersonalFree"
              class="text-sm text-muted-foreground"
            >
              {{ $t('subscription.whatsIncluded') }}
            </div>
            <div v-else class="text-sm text-foreground">
              {{ $t('subscription.yourPlanIncludes') }}
            </div>

            <div class="flex flex-col gap-0">
              <div
                v-for="benefit in tierBenefits"
                :key="benefit.key"
                class="flex items-center gap-2 py-2"
              >
                <i
                  v-if="benefit.type === 'feature'"
                  :class="
                    cn(
                      'icon-[lucide--check] size-3',
                      showInactiveTeamSubscription
                        ? 'text-muted-foreground'
                        : 'text-foreground'
                    )
                  "
                />
                <span
                  v-else-if="benefit.type === 'metric' && benefit.value"
                  class="text-sm font-normal whitespace-nowrap text-foreground"
                >
                  {{ benefit.value }}
                </span>
                <span class="text-sm text-muted-foreground">
                  {{ benefit.label }}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      <SubscriptionFooterLinks
        class="mt-auto pt-6"
        :show-plans-link="canOpenPricingSurface"
        :show-invoice-history="permissions.canManageSubscription"
        :show-usage-activity="workspaceRole === 'owner'"
        @view-plans="handleViewMoreDetails"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { useWorkspaceBillingStateStore } from '@/platform/billing/stores/workspaceBillingStateStore'

import { BILLING_ACTION_NAME } from '@/platform/billing/utils/billingActionNames'
import { useSettingsHeaderCollapse } from '@/platform/settings/composables/useSettingsHeaderCollapse'
import { cn } from '@comfyorg/tailwind-utils'
import { createReusableTemplate, useTimestamp } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import CreditsTile from '@/platform/billing/subscription/components/CreditsTile.vue'
import CreditsTileLegacy from '@/platform/billing/legacy160/platform/billing/subscription/components/CreditsTile.vue'
import SubscriptionFooterLinks from '@/platform/billing/subscription/components/SubscriptionFooterLinks.vue'
import Menu from '@comfyorg/design-system/menu/Menu'
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import { useSubscriptionPaywall } from '@/platform/billing/composables/useSubscriptionPaywall'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { useFreeTierQuota } from '@/platform/billing/subscription/composables/useFreeTierQuota'
import {
  hasEndingNoticeStarted,
  isWithinEnterpriseEndingNotice,
  isSalesManagedTier
} from '@/platform/billing/subscription/constants/tierPricing'
import type { IngestSubscriptionTier } from '@/platform/billing/subscription/constants/tierPricing'
import type { TierBenefit } from '@/platform/billing/subscription/utils/tierBenefits'
import { getCommonTierBenefits } from '@/platform/billing/subscription/utils/tierBenefits'
import { isCloud } from '@/platform/distribution/types'
import { useBillingBanner } from '@/platform/billing/composables/useBillingBanner'
import { useBillingBanner as useBillingBannerLegacy } from '@/platform/billing/legacy160/platform/billing/composables/useBillingBanner'
import { useResubscribe } from '@/platform/billing/composables/useResubscribe'
import { useScheduledPlanChange } from '@/platform/billing/composables/useScheduledPlanChange'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { useSubscriptionOperationView } from '@/platform/billing/composables/useSubscriptionRail'
import { useWorkspaceMenuItems } from '@/platform/account/composables/useWorkspaceMenuItems'
import { useWorkspacePlanPricing } from '@/platform/billing/composables/useWorkspacePlanPricing'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import { useWorkspaceUI } from '@/platform/workspace/composables/useWorkspaceUI'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import {
  formatSubscriptionDate,
  resolveSubscriptionTierKey
} from '@/platform/billing/components/subscriptionPanelWorkspace.logic'
import { productLink } from '@/platform/links/productLink'

const { handlePanelScroll } = useSettingsHeaderCollapse()

const [DefineWorkspaceMenu, WorkspaceMenu] = createReusableTemplate()

const workspaceStore = useWorkspaceIdentity()
const isInPersonalWorkspace = computed(
  () => workspaceStore.isInPersonalWorkspace
)
const { isWorkspaceSubscribed } = storeToRefs(useWorkspaceBillingStateStore())
const { workspaceRole } = useWorkspaceUI()
const {
  permissions,
  isSubscriptionCancelled,
  canReactivatePlan,
  canOpenPricingSurface
} = useBillingUI()
const {
  canChangeSeats,
  canSubscribeSelfServe,
  runDeniedPaymentPastDue,
  endingNoticeStartsAt,
  planKind
} = useBillingCapabilities()
const { maxAvailable: freeRunsAllowance, quotaEnabled: freeRunsQuotaEnabled } =
  useFreeTierQuota()
const { t, n, locale } = useI18n()
const { flags } = useFeatureFlags()

const { isSettingUp, subscriptionActionUrl } = useSubscriptionOperationView()

function openSubscriptionVerification() {
  if (!subscriptionActionUrl.value) return
  window.open(subscriptionActionUrl.value, '_blank', 'noopener,noreferrer')
}

const {
  canAccessSubscriptionFeatures,
  isFreeTier: isFreeTierPlan,
  isTeamPlan,
  subscription,
  billingStatus,
  subscriptionStatus,
  isLoading,
  error,
  manageSubscription,
  initialize
} = useBillingContext()

const { showPricingTable } = useSubscriptionDialog()
const { showSubscriptionDialog } = useSubscriptionPaywall()

const { isResubscribing, handleResubscribe } = useResubscribe()
const { displayPrice, priceUnitLabel, isPriceCycleUnknown } =
  useWorkspacePlanPricing()
const { menuEntries } = useWorkspaceMenuItems()

const isSubscriptionEnded = computed(() => {
  if (subscriptionStatus.value === 'ended') return true
  if (canAccessSubscriptionFeatures.value) return false
  return (
    isSubscriptionCancelled.value ||
    (isInPersonalWorkspace.value && billingStatus.value === 'inactive')
  )
})

// Show subscribe prompt to owners without active subscription. A cancelled plan
// stays active until its end date, so it keeps the subscribed treatment.
const showSubscribePrompt = computed(() => {
  if (
    !(isCloud
      ? canSubscribeSelfServe.value
      : permissions.value.canManageSubscription)
  )
    return false
  if (isSubscriptionEnded.value) return true
  if (isSubscriptionCancelled.value) return false
  if (
    subscription.value &&
    !isFreeTierPlan.value &&
    (subscription.value.planSlug || subscription.value.tier)
  )
    return false
  if (isInPersonalWorkspace.value) return !canAccessSubscriptionFeatures.value
  return !isWorkspaceSubscribed.value
})

const canChangePlan = computed(() =>
  isCloud ? canChangeSeats.value : permissions.value.canManageSubscription
)

// The never-subscribed upsell is Cloud-only; on Local the policy table keeps
// top-up available instead. An ended Team plan keeps its inactive treatment
// everywhere so billing, invoices, and reactivation stay reachable.
const showTeamSubscribePrompt = computed(
  () =>
    showSubscribePrompt.value &&
    !isInPersonalWorkspace.value &&
    (isCloud || (isSubscriptionEnded.value && isTeamPlan.value))
)

const showInactiveTeamSubscription = computed(
  () =>
    permissions.value.canManageSubscription &&
    !isInPersonalWorkspace.value &&
    isSubscriptionEnded.value &&
    isTeamPlan.value
)

const isPersonalFree = computed(
  () =>
    isInPersonalWorkspace.value &&
    (showSubscribePrompt.value || isFreeTierPlan.value)
)

const isTeamActive = computed(
  () => isTeamPlan.value && canAccessSubscriptionFeatures.value
)

const isMemberView = computed(() => {
  if (runDeniedPaymentPastDue.value) return false
  return (
    !permissions.value.canManageSubscription &&
    !canAccessSubscriptionFeatures.value &&
    !isWorkspaceSubscribed.value
  )
})

const showZeroState = computed(
  () => showTeamSubscribePrompt.value || isMemberView.value
)

function handleSubscribeWorkspace() {
  showSubscriptionDialog({ reason: 'settings_billing_panel' })
}

function handleUpgrade() {
  if (isFreeTierPlan.value)
    showPricingTable({ reason: 'settings_billing_panel' })
  else showSubscriptionDialog({ reason: 'settings_billing_panel' })
}

function handleViewMoreDetails() {
  window.open(
    productLink('https://comfy.org/cloud/pricing/', 'subscription_panel'),
    '_blank'
  )
}

async function handleRetry() {
  await initialize()
}

const isYearlySubscription = computed(
  () => subscription.value?.duration === 'ANNUAL'
)

const formattedRenewalDate = computed(() =>
  formatSubscriptionDate(subscription.value?.renewalDate, locale.value)
)

const formattedEndDate = computed(() =>
  formatSubscriptionDate(subscription.value?.endDate, locale.value)
)

const {
  scheduledChange,
  planName: scheduledPlanName,
  formattedDate: formattedChangeDate
} = useScheduledPlanChange()

const isNonCatalogPlan = computed(() =>
  isSalesManagedTier(subscription.value?.tier)
)

const isEnterprisePlan = computed(() =>
  pendingServerFact('BE-25244', subscription.value?.tier === 'ENTERPRISE')
)

const isEndedEnterprise = computed(
  () =>
    (flags.billingNewUxEnabled
      ? planKind.value === 'sales_managed'
      : isEnterprisePlan.value) && isSubscriptionEnded.value
)

const hasScheduledEnterpriseEnd = computed(() => {
  if (flags.billingNewUxEnabled) return endingNoticeStartsAt.value !== null
  const endDate = subscription.value?.endDate
  return pendingServerFact(
    'BE-25244',
    isEnterprisePlan.value && !!endDate && !Number.isNaN(Date.parse(endDate))
  )
})

const now = useTimestamp({ interval: 60_000 })

const isQuietEnterpriseEnding = computed(
  () =>
    hasScheduledEnterpriseEnd.value &&
    !(flags.billingNewUxEnabled
      ? hasEndingNoticeStarted(endingNoticeStartsAt.value, now.value)
      : pendingServerFact(
          'BE-25244',
          isWithinEnterpriseEndingNotice(subscription.value?.endDate, now.value)
        ))
)

const currentBillingBanner = useBillingBanner()
const legacyBillingBanner = useBillingBannerLegacy()
const billingBannerKind = computed(() =>
  flags.billingNewUxEnabled
    ? currentBillingBanner.kind.value
    : legacyBillingBanner.kind.value
)
const creditsTile = computed(() =>
  flags.billingNewUxEnabled ? CreditsTile : CreditsTileLegacy
)

// An end-dated Enterprise plan never shows the amber card; inside the notice
// window the muted ending banner carries the message instead. The banner is
// still rolling out, so the card stays wherever the ending banner is not shown.
const showSubscriptionStateCard = computed(
  () =>
    isSubscriptionCancelled.value &&
    !isSubscriptionEnded.value &&
    !hasScheduledEnterpriseEnd.value &&
    billingBannerKind.value !== 'ending'
)

const subscriptionStateCardTitle = computed(() =>
  t('subscription.canceledCard.title')
)

const subscriptionStateCardDescription = computed(() =>
  formattedEndDate.value
    ? t('subscription.canceledCard.description', {
        date: formattedEndDate.value
      })
    : t('subscription.canceledCard.descriptionWithoutDate')
)

const planStatusBadge = computed(() => {
  if (isSubscriptionEnded.value)
    return {
      label: t('subscription.inactive.badge'),
      severity: 'secondary' as const
    }
  if (isSubscriptionCancelled.value && !hasScheduledEnterpriseEnd.value)
    return { label: t('subscription.canceled'), severity: 'warning' as const }
  return null
})

const planDateDisplay = computed(() => {
  if (!canAccessSubscriptionFeatures.value || isSubscriptionEnded.value)
    return ''
  if (isSubscriptionCancelled.value) {
    if (isQuietEnterpriseEnding.value) return ''
    return formattedEndDate.value
      ? t('subscription.endsOnDate', { date: formattedEndDate.value })
      : ''
  }
  if (scheduledChange.value) {
    return scheduledPlanName.value && formattedChangeDate.value
      ? t('subscription.changesToPlanOnDate', {
          plan: scheduledPlanName.value,
          date: formattedChangeDate.value
        })
      : ''
  }
  return formattedRenewalDate.value
    ? t('subscription.renewsOnDate', { date: formattedRenewalDate.value })
    : ''
})

const subscriptionTierName = computed(() => {
  const tier = subscription.value?.tier
  if (!tier) return ''
  const key = resolveSubscriptionTierKey(tier)
  const baseName = t(`subscription.tiers.${key}.name`)
  return isYearlySubscription.value
    ? t('subscription.tierNameYearly', { name: baseName })
    : baseName
})

const SALES_MANAGED_TIER_NAME_KEYS: Partial<
  Record<IngestSubscriptionTier, string>
> = { ENTERPRISE: 'subscription.tiers.enterprise.name' }

function salesManagedTierNameKey(
  tier: IngestSubscriptionTier | null | undefined
): string | undefined {
  return tier && Object.hasOwn(SALES_MANAGED_TIER_NAME_KEYS, tier)
    ? SALES_MANAGED_TIER_NAME_KEYS[tier]
    : undefined
}

const planDisplayName = computed(() => {
  if (isNonCatalogPlan.value)
    return t(
      salesManagedTierNameKey(subscription.value?.tier) ??
        'subscription.unknownTierName'
    )
  return isTeamPlan.value
    ? t('subscription.teamPlanName')
    : subscriptionTierName.value
})

const tierKey = computed(() =>
  resolveSubscriptionTierKey(subscription.value?.tier)
)

const TEAM_PERK_KEYS = [
  'inviteMembers',
  'concurrentRuns',
  'sharedCreditPool',
  'rolePermissions'
] as const

const tierBenefits = computed((): TierBenefit[] => {
  if (isNonCatalogPlan.value) return []
  if (isTeamActive.value || showInactiveTeamSubscription.value) {
    return TEAM_PERK_KEYS.map((key) => ({
      key,
      type: 'feature',
      label: t(`subscription.teamPerks.${key}`)
    }))
  }
  if (isPersonalFree.value) {
    return [
      ...(freeRunsQuotaEnabled.value
        ? [
            {
              key: 'freeRuns',
              type: 'feature' as const,
              label: t(
                'subscription.freePerks.freeRuns',
                freeRunsAllowance.value
              )
            }
          ]
        : []),
      {
        key: 'maxRuntime',
        type: 'feature',
        label: t('subscription.freePerks.maxRuntime', {
          duration: t('subscription.maxDuration.free')
        })
      }
    ]
  }
  return getCommonTierBenefits(tierKey.value, t, n)
})
</script>
