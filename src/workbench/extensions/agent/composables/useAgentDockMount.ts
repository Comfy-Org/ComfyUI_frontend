import { reportError } from '@comfyorg/telemetry/reportError'
import type { Component, ComputedRef } from 'vue'
import { computed, defineAsyncComponent, watch } from 'vue'

import { transientReadReporting } from '@/platform/billing/composables/transientReadReporting'
import { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useAgentConsentStore } from '@/workbench/extensions/agent/stores/agent/agentConsentStore'
import { useAgentPanelRenderStore } from '@/workbench/extensions/agent/stores/agent/agentPanelRenderStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { useBillingIdentity } from './useBillingIdentity'

interface AgentDockMount {
  docked: ComputedRef<boolean>
  DockedAgentPanel: Component
  setMinimumWorkspaceWidth: (px: number, floorPx?: number) => void
}

const ACCEPTANCE_FUNDS_RECHECK_TIMEOUT_MS = 31_000
// Saving consent lands the free Agent grant, but the grant can arrive after the
// first fresh read (prod median ~1.5 s, p90 ~6 s after acceptance in late Dec).
// Re-read on this schedule while the read still says "no funds", so the
// standing out-of-credits card is not flashed at a user whose grant is landing.
const ACCEPTANCE_GRANT_RETRY_DELAYS_MS = [1_000, 2_000, 3_000, 4_000] as const

export function useAgentDockMount(): AgentDockMount {
  const agentPanelStore = useAgentPanelStore()
  useAgentPanelRenderStore()
  const { subscription, fetchStatus, fetchStatusFresh, type } =
    useBillingContext()

  watch(
    () => subscription.value?.agentHasFunds,
    (hasFunds) => {
      if (hasFunds === true) agentPanelStore.reportedExhaustionIdentity = null
    },
    { immediate: true },
  )

  const consentStore = useAgentConsentStore()
  const billingIdentity = useBillingIdentity()

  function reportBillingRefreshError(error: unknown): void {
    reportError(error, {
      errorType: 'error_refreshing_agent_billing_status',
      surface: 'agent',
      ...transientReadReporting(error),
    })
  }

  function acceptanceRefreshKey(
    billingType: string,
    identity: string,
    acceptances: number,
  ): string {
    return `${billingType}:${identity}:acceptance:${acceptances}`
  }

  const readBillingFresh = async (): Promise<boolean> => {
    return fetchStatusFresh?.({ fresh: true }) ?? false
  }

  const readAcceptanceBillingFresh = async (): Promise<boolean> => {
    let adopted = await readBillingFresh()
    for (const delayMs of ACCEPTANCE_GRANT_RETRY_DELAYS_MS) {
      if (subscription.value?.agentHasFunds !== false) return adopted
      await new Promise((resolve) => setTimeout(resolve, delayMs))
      adopted = (await readBillingFresh()) || adopted
    }
    return adopted
  }

  watch(
    () => consentStore.confirmedAcceptances,
    (count) => {
      if (!count || count <= agentPanelStore.billingRefreshedAcceptances) return
      agentPanelStore.billingRefreshedAcceptances = count
      const identity = billingIdentity.value
      if (type.value === 'unknown') {
        void fetchStatus({ fresh: true }).catch(reportBillingRefreshError)
        return
      }
      const recheck = agentPanelStore.beginFundsRecheck(
        identity,
        undefined,
        ACCEPTANCE_FUNDS_RECHECK_TIMEOUT_MS,
      )
      const settle = () => agentPanelStore.finishFundsRecheck(recheck)
      if (fetchStatusFresh === undefined) {
        void fetchStatus({ fresh: true })
          .catch(reportBillingRefreshError)
          .finally(settle)
        return
      }
      const read = agentPanelStore.refreshBillingStatus(
        acceptanceRefreshKey(type.value, identity, count),
        readAcceptanceBillingFresh,
        false,
        reportBillingRefreshError,
        settle,
      )
      agentPanelStore.recordAcceptanceBillingRefresh(
        type.value,
        identity,
        read,
        settle,
      )
      void read.then(
        (adopted) => {
          if (adopted) settle()
        },
        (error: unknown) => {
          reportBillingRefreshError(error)
          settle()
        },
      )
    },
    { immediate: true, flush: 'sync' },
  )

  function adoptTransitionBaseline(
    billingType: string,
    identity: string,
    epoch: number,
  ): void {
    if (billingIdentity.value !== identity || type.value !== billingType) return
    if (!agentPanelStore.completeCreditTransitionRefresh(identity, epoch))
      return
    observeFreshScopedFunds(identity)
  }

  function refreshTransitionBaseline(identity: string, epoch: number): void {
    if (fetchStatusFresh === undefined || type.value === 'unknown') return
    const billingType = type.value
    const key = `${billingType}:${identity}:${epoch}`
    void agentPanelStore
      .refreshBillingStatus(
        key,
        fetchStatusFresh,
        false,
        reportBillingRefreshError,
        () => adoptTransitionBaseline(billingType, identity, epoch),
      )
      .then((adopted) => {
        if (adopted) adoptTransitionBaseline(billingType, identity, epoch)
      }, reportBillingRefreshError)
  }

  watch(billingIdentity, (identity, previousIdentity) => {
    if (identity === previousIdentity) return
    const refreshEpoch = agentPanelStore.beginCreditTransitionRefresh(identity)
    refreshTransitionBaseline(identity, refreshEpoch)
  })

  function observeFreshScopedFunds(
    expectedIdentity = billingIdentity.value,
  ): void {
    if (billingIdentity.value !== expectedIdentity) return
    const identity = expectedIdentity
    const scopedHasFunds = subscription.value?.agentScopedHasFunds
    if (scopedHasFunds === undefined) return
    if (subscription.value?.agentScopedHasFundsAuthoritative !== true) return
    const refresh = agentPanelStore.creditTransitionRefresh
    if (refresh?.identity !== identity) {
      agentPanelStore.observeAgentScopedFunds(identity, scopedHasFunds)
      return
    }
    if (
      refresh.ready &&
      agentPanelStore.claimCompletedCreditTransitionRefresh(identity)
    )
      agentPanelStore.observeAgentScopedFunds(identity, scopedHasFunds)
  }

  watch(
    [
      billingIdentity,
      () => subscription.value?.agentScopedHasFunds,
      () => subscription.value?.agentScopedHasFundsAuthoritative,
      () => agentPanelStore.creditTransitionRefresh,
    ],
    () => observeFreshScopedFunds(),
    { immediate: true },
  )

  watch(type, (billingType, previousType) => {
    if (billingType === 'unknown' || billingType === previousType) return
    const refresh = agentPanelStore.creditTransitionRefresh
    if (refresh?.identity === billingIdentity.value && !refresh.ready) {
      refreshTransitionBaseline(refresh.identity, refresh.epoch)
    }
  })

  function refreshOnOpen(
    identity: string,
    epoch: number,
    readStatus?: () => Promise<boolean>,
    afterCurrent = true,
  ): Promise<boolean> | undefined {
    const statusReader = readStatus ?? fetchStatusFresh
    if (statusReader === undefined) return
    if (!agentPanelStore.isOpen || agentPanelStore.panelOpenEpoch !== epoch)
      return
    const read = agentPanelStore.refreshBillingStatus(
      `${type.value}:${identity}:reopen:${epoch}`,
      statusReader,
      afterCurrent,
      reportBillingRefreshError,
    )
    void read.catch(reportBillingRefreshError)
    return read
  }

  watch(
    () => agentPanelStore.isOpen,
    (isOpen, wasOpen) => {
      if (!isOpen || wasOpen || type.value !== 'workspace') return
      const identity = billingIdentity.value
      const refresh = agentPanelStore.creditTransitionRefresh
      if (refresh?.identity === identity && !refresh.ready) {
        refreshTransitionBaseline(identity, refresh.epoch)
        return
      }
      const epoch = agentPanelStore.panelOpenEpoch
      const accepted = agentPanelStore.acceptanceBillingRefreshForOpen(
        type.value,
        identity,
      )
      if (accepted) {
        void accepted.read.then(
          (adopted) => {
            if (adopted) return
            const retry = refreshOnOpen(
              identity,
              epoch,
              readBillingFresh,
              false,
            )
            if (!retry) return
            void retry.then((retryAdopted) => {
              if (retryAdopted) accepted.settle()
            }, accepted.settle)
          },
          () => {
            void refreshOnOpen(identity, epoch, readBillingFresh, false)
          },
        )
        return
      }
      void refreshOnOpen(identity, epoch)
    },
  )

  return {
    docked: computed(() => agentPanelStore.isVisible),
    DockedAgentPanel: defineAsyncComponent(
      () =>
        import('@/workbench/extensions/agent/components/agent/DockedAgentPanel.vue'),
    ),
    setMinimumWorkspaceWidth: agentPanelStore.setMinimumWorkspaceWidth,
  }
}
