import type { BillingTopUpDenial } from '@comfyorg/billing-core'
import type { PlanProjectChange } from '@comfyorg/ingest-types'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { PaymentIntentSource } from '@comfyorg/telemetry/types'
import type { Component } from 'vue'
import { watch } from 'vue'

import ConfirmationDialogContent from '@/components/dialog/content/ConfirmationDialogContent.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { t } from '@/i18n'
import type {
  DowngradeToPersonalResult,
  SubscriptionDialogOptions,
  TopUpCreditsDialogOptions,
} from '@/platform/billing/composables/types'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import {
  isTopUpDeniedPastDue,
  usePaymentRecoveryDialog,
} from '@/platform/billing/composables/usePaymentRecoveryDialog'
import { opensLocalBillingHandoff } from '@/platform/billing/localBillingWebEnabled'
import { provideBillingDialogs } from '@/platform/billing/subscription/composables/billingDialogsAccess'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import type { CancellationFlowDialogOptions } from '@/platform/billing/subscription/launchCancellationFlow'
import { hasProjectChange } from '@/platform/billing/utils/projectChange'
import { isCloud } from '@/platform/distribution/types'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import type { ShowDialogOptions } from '@/stores/dialogStore'
import { useDialogStore } from '@/stores/dialogStore'

const DENIED_TOP_UP_OUTCOME: Record<
  BillingTopUpDenial | 'unresolved',
  'member' | 'plans' | 'handled' | { toast: string }
> = {
  not_workspace_owner: 'member',
  free_plan: 'plans',
  no_subscription: 'plans',
  subscription_ended: 'plans',
  payment_past_due: 'handled',
  topup_purchases_paused: { toast: 'credits.topUp.deniedTopupsPaused' },
  creator_only_provisioning: { toast: 'credits.topUp.deniedCreatorOnly' },
  tier_not_self_serve: { toast: 'subscription.planUnavailable.salesManaged' },
  not_a_member: { toast: 'subscription.planUnavailable.notAMember' },
  subscription_status_unrecognized: {
    toast: 'subscription.planUnavailable.billingStateUnknown',
  },
  unresolved: { toast: 'subscription.planUnavailable.billingStateUnknown' },
}

function defaultExport(module: { default: Component }) {
  return module.default
}

function loadFailed() {
  return null
}

export function loadTopUpDialogs() {
  return {
    memberDialog:
      import('@/platform/billing/components/InsufficientCreditsMemberDialog.vue').then(
        defaultExport,
        loadFailed,
      ),
    addCreditsDialog:
      import('@/platform/billing/components/AddCreditsDialogContent.vue').then(
        defaultExport,
        loadFailed,
      ),
    workspaceTopUpDialog:
      import('@/platform/billing/components/TopUpCreditsDialogContentWorkspace.vue').then(
        defaultExport,
        loadFailed,
      ),
  }
}

function showDialogLoadFailed() {
  useToast().error(t('credits.topUp.dialogLoadFailed'))
}

function showMemberOutOfCredits() {
  useToast().error(t('credits.insufficient.memberTitle'), {
    description: t('credits.insufficient.memberDescription'),
  })
}

function isSameWorkspaceLater(): () => boolean {
  const identity = useWorkspaceIdentity()
  const {
    identityGeneration,
    workspaceTransitionGeneration,
    activeWorkspaceId,
  } = identity
  return () =>
    identity.identityGeneration === identityGeneration &&
    identity.workspaceTransitionGeneration === workspaceTransitionGeneration &&
    identity.activeWorkspaceId === activeWorkspaceId
}

function trackAddCreditsClicked(options?: TopUpCreditsDialogOptions) {
  useTelemetry()?.trackBillingEvent({
    operation: 'entry',
    stage: 'add_credits_clicked',
    outcome: 'pending',
    payment_intent_source:
      options?.source ??
      (options?.isInsufficientCredits ? 'out_of_credits' : undefined),
  })
}

export function useBillingDialogs() {
  const dialogStore = useDialogStore()

  async function showLoadedDialog(
    isOpeningCurrent: () => boolean,
    {
      component,
      onLoadFailed = showDialogLoadFailed,
      ...options
    }: Omit<ShowDialogOptions, 'component'> & {
      component: Promise<Component | null>
      onLoadFailed?: () => void
    },
  ) {
    const loaded = await component
    if (!isOpeningCurrent()) return undefined
    if (loaded) return dialogStore.showDialog({ ...options, component: loaded })
    onLoadFailed()
    return undefined
  }

  async function showTopUpCreditsDialog(options?: TopUpCreditsDialogOptions) {
    trackAddCreditsClicked(options)
    const isOpeningCurrent = isSameWorkspaceLater()
    const { memberDialog, addCreditsDialog, workspaceTopUpDialog } =
      loadTopUpDialogs()
    const { canTopUp, topUpDenial, isReady, initialize } =
      useBillingCapabilities()
    if (!isReady.value) await initialize()
    if (!isOpeningCurrent()) return
    if (!isReady.value) return

    if (isTopUpDeniedPastDue(topUpDenial.value)) {
      return usePaymentRecoveryDialog().showPaymentRecoveryDialog()
    }

    if (!canTopUp.value) {
      const outcome = DENIED_TOP_UP_OUTCOME[topUpDenial.value ?? 'unresolved']
      if (outcome === 'member') {
        return showLoadedDialog(isOpeningCurrent, {
          key: 'insufficient-credits-member',
          component: memberDialog,
          onLoadFailed: showMemberOutOfCredits,
          props: {
            onClose: () =>
              dialogStore.closeDialog({ key: 'insufficient-credits-member' }),
          },
          dialogComponentProps: {
            headless: true,
          },
        })
      }
      if (outcome === 'plans') {
        await useSubscriptionDialog().show({
          reason: options?.source ?? 'out_of_credits',
        })
      } else if (outcome !== 'handled') {
        useToast().error(t(outcome.toast))
      }
      return
    }

    const opensAddCreditsDialog =
      useFeatureFlags().flags.billingNewUxEnabled || opensLocalBillingHandoff()
    return showLoadedDialog(isOpeningCurrent, {
      key: 'top-up-credits',
      component: opensAddCreditsDialog
        ? addCreditsDialog
        : workspaceTopUpDialog,
      props: options,
      dialogComponentProps: {
        headless: true,
        growsDown: opensAddCreditsDialog,
      },
    })
  }

  async function showSubscriptionRequiredDialog(
    options?: SubscriptionDialogOptions,
  ): Promise<boolean> {
    if (!isCloud) return false

    try {
      if (!window.__CONFIG__?.subscription_required) {
        const { useRemoteConfigStore } =
          await import('@/platform/remoteConfig/remoteConfigStore')
        if (useRemoteConfigStore().loadState === 'unloaded') {
          const { refreshRemoteConfig } =
            await import('@/platform/remoteConfig/refreshRemoteConfig')
          await refreshRemoteConfig()
        }
      }

      if (!window.__CONFIG__?.subscription_required) {
        reportError(
          new Error(
            'showSubscriptionRequiredDialog: subscription_required gate closed',
          ),
          {
            surface: 'billing',
            errorType: 'error_opening_subscription_dialog_gate_closed',
          },
        )
        return false
      }

      const { show } = useSubscriptionDialog()
      return await show(options)
    } catch (error) {
      reportError(error, {
        surface: 'billing',
        errorType: 'error_opening_subscription_dialog',
      })
      return false
    }
  }

  function showBillingComingSoonDialog() {
    return dialogStore.showDialog({
      key: 'billing-coming-soon',
      title: t('subscription.billingComingSoon.title'),
      component: ConfirmationDialogContent,
      props: {
        message: t('subscription.billingComingSoon.message'),
        type: 'info',
        onConfirm: () => {},
      },
      dialogComponentProps: {
        size: 'sm',
      },
    })
  }

  async function showCancelSubscriptionDialog(
    cancelAt?: string,
    flowAlreadyOpened?: boolean,
    isScopeCurrent?: () => boolean,
    flowAlreadyConfirmed?: boolean,
  ) {
    const { default: component } =
      await import('@/platform/billing/subscription/components/CancelSubscriptionDialogContent.vue')
    if (isScopeCurrent && !isScopeCurrent()) return false
    const guardedProps = {
      ...(flowAlreadyOpened !== undefined ? { flowAlreadyOpened } : {}),
      ...(flowAlreadyConfirmed !== undefined ? { flowAlreadyConfirmed } : {}),
      ...(cancelAt !== undefined ? { cancelAt } : {}),
      ...(isScopeCurrent ? { isScopeCurrent } : {}),
    }
    dialogStore.updateDialog({
      key: 'cancel-subscription',
      contentProps: guardedProps,
    })
    return dialogStore.showDialog({
      key: 'cancel-subscription',
      component,
      props: guardedProps,
      dialogComponentProps: {
        headless: true,
      },
    })
  }

  async function showCancellationFlowDialog(
    options: CancellationFlowDialogOptions,
  ) {
    const { default: component } =
      await import('@/platform/billing/subscription/components/CancellationFlowDialogContent.vue')
    if (!options.isScopeCurrent()) return false
    return dialogStore.showDialog({
      key: 'cancel-subscription',
      component,
      props: { ...options },
      dialogComponentProps: {
        headless: true,
        closable: false,
        dismissOnPointerDownOutside: false,
      },
    })
  }

  async function showCancelSubscriptionFlow(cancelAt?: string) {
    const launchWorkspaceId = useWorkspaceIdentity().activeWorkspaceId
    const cancellationFlow =
      await import('@/platform/billing/subscription/launchCancellationFlow')
    return cancellationFlow.launchCancellationFlow({
      cancelAt,
      launchWorkspaceId,
      showFlow: showCancellationFlowDialog,
    })
  }

  /**
   * Downgrade a team plan to a personal plan. Skips the type-"I understand"
   * confirm dialog only when there's nothing to confirm: no other members to
   * remove and no reactivation charge to disclose. Failures on that fast
   * path surface as an error toast.
   */
  async function showDowngradeToPersonalDialog(options: {
    planName: string
    planSlug: string
    paymentIntentSource?: PaymentIntentSource
  }): Promise<DowngradeToPersonalResult | null> {
    const {
      useDowngradeToPersonal,
      ReactivationConfirmationRequiredError,
      ReactivationAmountChangedError,
    } = await import('@/platform/billing/composables/useDowngradeToPersonal')
    const {
      hasOtherMembers,
      refreshMembers,
      previewDowngrade,
      downgradeToPersonal,
    } = useDowngradeToPersonal({
      paymentIntentSource: options.paymentIntentSource,
    })

    let requiresReactivation = false
    let chargeCents = 0
    let projectChange: PlanProjectChange | undefined
    try {
      await refreshMembers()
      const preview = await previewDowngrade(options.planSlug)
      requiresReactivation = preview.requiresReactivationConfirmation
      chargeCents = preview.preview.cost_today_cents
      projectChange = preview.preview.project_change
      if (
        !hasOtherMembers.value &&
        !requiresReactivation &&
        !hasProjectChange(projectChange)
      ) {
        return await downgradeToPersonal(options.planSlug)
      }
    } catch (error) {
      useToast().error(t('subscription.downgrade.failed'), {
        description: getErrorMessage(error) ?? t('g.unknownError'),
      })
      return null
    }

    const { default: component } =
      await import('@/platform/billing/components/dialogs/DowngradeRemoveMembersDialogContent.vue')
    const dialogKey = 'downgrade-remove-members'
    dialogStore.closeDialog({ key: dialogKey })
    return new Promise((resolve) => {
      const stopWatching = watch(
        () => dialogStore.isDialogOpen(dialogKey),
        (isOpen) => {
          if (!isOpen) resolveResult(null)
        },
        { flush: 'sync' },
      )
      function resolveResult(result: DowngradeToPersonalResult | null) {
        stopWatching()
        resolve(result)
      }

      dialogStore.showDialog({
        key: dialogKey,
        component,
        props: {
          planName: options.planName,
          planSlug: options.planSlug,
          requiresRemoval: hasOtherMembers.value,
          requiresReactivation,
          chargeCents,
          projectChange,
          onConfirm: async (planSlug: string, confirmReactivation: boolean) => {
            try {
              const result = await downgradeToPersonal(
                planSlug,
                confirmReactivation,
                chargeCents,
              )
              resolveResult(result)
            } catch (error) {
              // A fresh preview inside downgradeToPersonal() found the
              // dialog's captured state (open-time cancellation/charge) is
              // stale and refused to bill it. Push the corrected values into
              // the still-open dialog so a retry sends what these errors'
              // own preview says is actually true, instead of repeating the
              // same rejected request forever.
              if (
                error instanceof ReactivationConfirmationRequiredError ||
                error instanceof ReactivationAmountChangedError
              ) {
                requiresReactivation = true
                chargeCents = error.preview.cost_today_cents
                projectChange = error.preview.project_change
                dialogStore.updateDialog({
                  key: dialogKey,
                  contentProps: {
                    requiresReactivation,
                    chargeCents,
                    projectChange,
                  },
                })
              }
              throw error
            }
          },
        },
        dialogComponentProps: {
          headless: true,
          closable: false,
          dismissOnPointerDownOutside: false,
          onClose: () => resolveResult(null),
        },
      })
    })
  }

  return {
    showTopUpCreditsDialog,
    showSubscriptionRequiredDialog,
    showBillingComingSoonDialog,
    showCancelSubscriptionDialog,
    showCancelSubscriptionFlow,
    showDowngradeToPersonalDialog,
  }
}

provideBillingDialogs(useBillingDialogs)
