import {
  getStopDiscountedMonthlyUsd,
  mapApiTeamCreditStops,
} from '@comfyorg/account-ui/billing/catalog'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import type {
  SubscriptionCheckoutSelection,
  SubscriptionDialogOptions,
} from '@/platform/billing/composables/types'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useBillingRouting } from '@/platform/billing/composables/useBillingRouting'
import { useBillingUI } from '@/platform/billing/composables/useBillingUI'
import {
  navigateToPlatformPlans,
  openPlatformPlans,
} from '@/platform/billing/openPlatformPlans'
import { useBillingSdkStore } from '@/platform/billing/sdk/billingSdkStore'
import { useBillingOperationStore } from '@/platform/billing/stores/billingOperationStore'
import { provideSubscriptionDialog } from '@/platform/billing/subscription/composables/subscriptionDialogAccess'
import { useFreeTierQuota } from '@/platform/billing/subscription/composables/useFreeTierQuota'
import { toCurrentTier } from '@/platform/billing/subscription/utils/billingPlanTelemetry'
import { getWorkspaceTelemetryContext } from '@/platform/billing/telemetry/workspaceTelemetryContext'
import {
  clearPendingSubscriptionCheckout,
  clearPendingSubscriptionCheckoutIfTerminal,
  getPendingSubscriptionCheckout,
} from '@/platform/billing/utils/pendingSubscriptionCheckout'
import type { PendingSubscriptionCheckout } from '@/platform/billing/utils/pendingSubscriptionCheckout'
import { isCloud } from '@/platform/distribution/types'
import { provideProjectPlans } from '@/platform/workspace/ports/projectPlans'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useDialogService } from '@/services/dialogService'
import { useDialogStore } from '@/stores/dialogStore'

const DIALOG_KEY = 'subscription-required'

interface PlansLinkCopy {
  title: string
  body: string
  linkLabel: string
}

function paymentIntentSourceOf(
  options?: SubscriptionDialogOptions,
): PaymentIntentSource | undefined {
  return options?.paymentIntentSource ?? options?.reason
}

function getInitialPlanMode(
  explicitMode: SubscriptionDialogOptions['planMode'],
  isTeamPlan: boolean,
  hasCurrentPlan: boolean,
  isPersonalWorkspace: boolean,
): NonNullable<SubscriptionDialogOptions['planMode']> {
  if (explicitMode) return explicitMode
  if (isTeamPlan) return 'team'
  if (hasCurrentPlan) return 'personal'
  return isPersonalWorkspace ? 'personal' : 'team'
}

export const useSubscriptionDialog = () => {
  const { shouldUseWorkspaceBilling } = useBillingRouting()
  const dialogService = useDialogService()
  const dialogStore = useDialogStore()
  const workspaceStore = useWorkspaceIdentity()
  const { flags } = useFeatureFlags()

  function hide() {
    dialogStore.closeDialog({ key: DIALOG_KEY })
  }

  function trackModalOpened(
    reason?: PaymentIntentSource,
    refusalType?: string,
  ) {
    const { tier } = useBillingContext()
    useTelemetry()?.trackSubscription('modal_opened', {
      current_tier: tier.value?.toLowerCase(),
      reason,
      ...(refusalType && { refusal_type: refusalType }),
      ...getWorkspaceTelemetryContext(),
    })
  }

  function trackPaywallShown(paymentIntentSource?: PaymentIntentSource) {
    const { tier } = useBillingContext()
    useTelemetry()?.trackBillingEvent({
      operation: 'entry',
      stage: 'paywall_shown',
      outcome: 'pending',
      payment_intent_source: paymentIntentSource,
      current_tier: toCurrentTier(tier.value),
    })
  }

  function trackPaywallEntry(
    reason?: PaymentIntentSource,
    paymentIntentSource?: PaymentIntentSource,
    refusalType?: string,
  ) {
    trackModalOpened(reason, refusalType)
    trackPaywallShown(paymentIntentSource)
  }

  async function showInactiveMemberDialog(
    paymentIntentSource?: PaymentIntentSource,
  ): Promise<boolean> {
    if (!shouldUseWorkspaceBilling.value) return false

    const { permissions } = useBillingUI()
    if (permissions.value.canManageSubscription) return false

    dialogService.showLayoutDialog({
      key: DIALOG_KEY,
      component: (
        await import('@/platform/billing/components/SubscriptionInactiveMemberDialog.vue')
      ).default,
      props: { onClose: hide },
    })
    trackPaywallShown(paymentIntentSource)
    return true
  }

  function runRefusedCopy(refusalType?: string): PlansLinkCopy {
    if (refusalType === 'FREE_TIER_EXHAUSTED') {
      return {
        title: t('subscription.plansLink.runRefusedTitle'),
        body: t('errorCatalog.runtimeErrors.free_tier_exhausted.title'),
        linkLabel: t('subscription.plansLink.choosePlan'),
      }
    }
    const { subscriptionState } = useBillingContext()
    const { available, maxAvailable } = useFreeTierQuota()
    const body =
      subscriptionState.value === 'ended'
        ? t('subscription.plansLink.runRefusedEnded')
        : refusalType !== 'CLOUD_SUBSCRIPTION_REQUIRED' &&
            subscriptionState.value === 'never_subscribed' &&
            maxAvailable.value > 0 &&
            available.value === 0
          ? t('subscription.plansLink.runRefusedFreeRunsUsed', {
              total: maxAvailable.value,
            })
          : t('subscription.plansLink.runRefusedNoPlan')
    return {
      title: t('subscription.plansLink.runRefusedTitle'),
      body,
      linkLabel: t('subscription.plansLink.choosePlan'),
    }
  }

  function googleSignInCopy(): PlansLinkCopy {
    return {
      title: t('subscription.plansLink.runRefusedGoogleSignInTitle'),
      body: t('subscription.plansLink.runRefusedGoogleSignIn'),
      linkLabel: t('subscription.plansLink.choosePlan'),
    }
  }

  async function showPlansLinkDialog(copy: PlansLinkCopy): Promise<void> {
    dialogService.showLayoutDialog({
      key: DIALOG_KEY,
      component: (
        await import('@/platform/billing/components/PlatformPlansLinkDialog.vue')
      ).default,
      props: { ...copy, onClose: hide },
    })
  }

  async function handOffToPlatformPlans(
    options: SubscriptionDialogOptions | undefined,
    trackEntry: () => void,
  ): Promise<void> {
    if (options?.runRefused) {
      await showPlansLinkDialog(runRefusedCopy(options.refusalType))
      trackEntry()
      return
    }
    if (options?.sameTab) {
      trackPaywallShown(paymentIntentSourceOf(options))
      navigateToPlatformPlans()
      return
    }
    if (openPlatformPlans()) {
      trackPaywallShown(paymentIntentSourceOf(options))
      return
    }
    await showPlansLinkDialog(
      options?.resumingCheckout
        ? {
            title: t('subscription.plansLink.checkoutUnfinishedTitle'),
            body: t('subscription.plansLink.checkoutUnfinishedBody'),
            linkLabel: t('subscription.plansLink.openPlansPage'),
          }
        : {
            title: t('subscription.plansLink.blockedTitle'),
            body: t('subscription.plansLink.blockedBody'),
            linkLabel: t('subscription.plansLink.openPlansPage'),
          },
    )
    trackEntry()
  }

  async function showPricingTable(
    options?: SubscriptionDialogOptions,
  ): Promise<boolean> {
    if (!isCloud) return false
    try {
      const {
        whenRoutingKnown,
        currentPlanSlug,
        isLegacyTeamPlan,
        isTeamPlan,
      } = useBillingContext()
      if (!(await whenRoutingKnown())) return false
      const paymentIntentSource = paymentIntentSourceOf(options)
      if (await showInactiveMemberDialog(paymentIntentSource)) return true

      const { reason, creditsLocked, refusalType } = options ?? {}
      const dialogProps = {
        onClose: hide,
        reason,
        paymentIntentSource,
        creditsLocked,
      }
      const trackEntry = () =>
        trackPaywallEntry(reason, paymentIntentSource, refusalType)

      if (options?.runRefused && options.googleSignInRequired) {
        await showPlansLinkDialog(googleSignInCopy())
        trackEntry()
        return true
      }

      if (flags.billingNewUxEnabled) {
        await handOffToPlatformPlans(options, trackEntry)
        return true
      }
      if (!options?.resumingCheckout && openPlatformPlans()) {
        trackPaywallShown(paymentIntentSource)
        return true
      }

      const nonDismissableDialogProps = {
        dismissOnPointerDownOutside: false,
      } as const

      if (isLegacyTeamPlan.value) {
        const personalInitialCheckout =
          options?.initialCheckout?.planMode === 'personal'
            ? options.initialCheckout
            : undefined
        dialogService.showLayoutDialog({
          key: DIALOG_KEY,
          component: (
            await import('@/platform/billing/components/SubscriptionRequiredDialogContentWorkspace.vue')
          ).default,
          props: {
            ...dialogProps,
            ...(personalInitialCheckout
              ? {
                  initialCheckout: personalInitialCheckout,
                  isPersonal: true,
                }
              : {}),
          },
          dialogComponentProps: nonDismissableDialogProps,
        })
        trackEntry()
        return true
      }

      dialogService.showLayoutDialog({
        key: DIALOG_KEY,
        component: (
          await import('@/platform/billing/components/SubscriptionRequiredDialogContentUnified.vue')
        ).default,
        props: {
          ...dialogProps,
          initialCheckout: options?.initialCheckout,
          initialPlanMode: getInitialPlanMode(
            options?.planMode,
            isTeamPlan.value,
            currentPlanSlug.value !== null,
            workspaceStore.isInPersonalWorkspace,
          ),
        },
        dialogComponentProps: {
          dismissOnPointerDownOutside: false,
        },
      })
      trackEntry()
      return true
    } catch (error) {
      reportError(error, {
        surface: 'billing',
        errorType: 'error_opening_subscription_dialog',
      })
      return false
    }
  }

  async function restoreCheckoutSelection(
    pending: PendingSubscriptionCheckout,
  ): Promise<SubscriptionCheckoutSelection | null> {
    const selection = pending.selection
    if (selection.planMode === 'personal') return selection

    const {
      fetchPlans,
      fetchStatus,
      teamCreditStops,
      currentTeamCreditStop,
      subscription,
      subscriptionStatus,
    } = useBillingContext()
    await Promise.all([fetchPlans(), fetchStatus()])
    const stop = mapApiTeamCreditStops(teamCreditStops.value?.stops ?? []).find(
      ({ id }) => id === selection.teamCreditStopId,
    )
    if (!stop?.id) return null

    return {
      planMode: 'team',
      stop: {
        id: stop.id,
        usd: stop.usd,
        credits: stop.credits,
        discountedUsd: getStopDiscountedMonthlyUsd(
          stop,
          selection.billingCycle,
        ),
        periodChargeUsd: stop.periodChargeUsd,
      },
      billingCycle: selection.billingCycle,
      isChange:
        currentTeamCreditStop.value !== null &&
        subscriptionStatus.value !== 'ended' &&
        (currentTeamCreditStop.value.id !== stop.id ||
          (subscription.value?.duration === 'MONTHLY'
            ? 'monthly'
            : 'yearly') !== selection.billingCycle),
    }
  }

  async function resumePendingCheckout(
    pending: PendingSubscriptionCheckout,
  ): Promise<void> {
    if (
      pending.workspaceId !== workspaceStore.activeWorkspaceId ||
      pending.ownerUid !== useAuthStore().userId
    ) {
      clearPendingSubscriptionCheckout(pending.operationId)
      return
    }

    const operation = flags.billingSdkRailEnabled
      ? await useBillingSdkStore().recoverPendingOperation(pending.operationId)
      : await useBillingOperationStore().startOperation(
          pending.operationId,
          'subscription',
          {
            tier:
              pending.selection.planMode === 'personal'
                ? pending.selection.tierKey
                : 'team',
            cycle: pending.selection.billingCycle,
            attemptStartedAt: pending.attemptedAt,
          },
        )
    if (!operation) {
      clearPendingSubscriptionCheckout(pending.operationId)
      return
    }
    clearPendingSubscriptionCheckoutIfTerminal(
      pending.operationId,
      operation.status,
    )
    if (operation.status !== 'failed') return

    const initialCheckout = await restoreCheckoutSelection(pending)
    await showPricingTable({
      planMode: pending.selection.planMode,
      resumingCheckout: true,
      ...(initialCheckout && { initialCheckout }),
    })
  }

  async function resumePendingPricingFlow(): Promise<void> {
    const pendingCheckout = getPendingSubscriptionCheckout()
    if (pendingCheckout) return resumePendingCheckout(pendingCheckout)
  }

  return {
    show: showPricingTable,
    showPricingTable,
    hide,
    resumePendingPricingFlow,
  }
}

provideSubscriptionDialog(useSubscriptionDialog)
provideProjectPlans(useSubscriptionDialog)
