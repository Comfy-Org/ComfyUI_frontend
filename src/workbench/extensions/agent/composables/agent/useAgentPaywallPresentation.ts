import { useTelemetry } from '@comfyorg/telemetry'
import type { AgentPaywallSurface } from '@comfyorg/telemetry/types'
import { storeToRefs } from 'pinia'
import type { ComputedRef, Ref } from 'vue'
import { computed, watch } from 'vue'

import type { useBillingContext } from '@/platform/billing/composables/useBillingContext'
import { useAccountPreconditionDialog } from '@/platform/billing/subscription/composables/useAccountPreconditionDialog'
import { isCloud } from '@/platform/distribution/types'
import {
  AGENT_LOW_ALLOWANCE_CENTS,
  isAgentAllowanceLow,
} from '@/workbench/extensions/agent/agentLowAllowance'
import { useFreeUsePlacement } from '@/workbench/extensions/agent/experiments/freeUsePlacement'
import { isCreditsStopPart } from '@/workbench/extensions/agent/services/agent/agentMessageParts'
import type {
  AgentPaywallAction,
  AgentPaywallPresentation,
} from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import {
  toAgentPaywallCta,
  toAgentPaywallReason,
  toAgentPaywallRemediation,
} from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import {
  isCreditTransitionNoticeShown,
  isInitialNoGrant,
} from '@/workbench/extensions/agent/stores/agent/creditTransitionNoticeState'

type BillingContext = ReturnType<typeof useBillingContext>

interface AgentPaywallPresentationOptions {
  billing: Pick<
    BillingContext,
    | 'subscription'
    | 'tier'
    | 'type'
    | 'canAccessSubscriptionFeatures'
    | 'balance'
  >
  /** The billing capability read; its owner stays `useBillingCapabilities`. */
  capabilities: {
    canTopUp: Readonly<Ref<boolean>>
    isReady: Readonly<Ref<boolean>>
    snapshotAuthoritative: Readonly<Ref<boolean>>
  }
  /**
   * The resolved presentation and the standing credit-exhaustion condition.
   * Both still recombine server facts, so they stay where FRONT-3393 and
   * FRONT-2522 migrate them; this module only renders them.
   */
  paywallPresentation: ComputedRef<AgentPaywallPresentation>
  creditsExhausted: ComputedRef<boolean>
  consentAccepted: () => boolean
  billingIdentity: ComputedRef<string>
}

/**
 * Owns the Agent panel paywall and credit-notice presentation: which surface
 * shows, its remediation, the CTA it opens, and its single-emission telemetry.
 *
 * The policy stays with its existing owners: `resolveAgentPaywallPresentation`
 * maps capabilities to a presentation, `useBillingCapabilities` and the billing
 * context hold the facts, and the panel store holds dismissal and impression
 * state. The panel renders what this returns and forwards view events to it.
 */
export function useAgentPaywallPresentation({
  billing,
  capabilities,
  paywallPresentation,
  creditsExhausted,
  consentAccepted,
  billingIdentity,
}: AgentPaywallPresentationOptions) {
  const {
    subscription,
    tier: subscriptionTier,
    type: billingType,
    canAccessSubscriptionFeatures,
    balance: billingBalance,
  } = billing
  const { open: openAccountPrecondition } = useAccountPreconditionDialog()
  const conversationStore = useAgentConversationStore()
  const agentPanelStore = useAgentPanelStore()
  const { messages: conversationMessages, entries: conversationEntries } =
    storeToRefs(conversationStore)

  const {
    canTopUp,
    isReady: capabilityReadSettled,
    snapshotAuthoritative,
  } = capabilities

  // An unavailable read leaves `canTopUp` guessing true for an owner, so the
  // presentation would name a confident reason drawn from a fallback rather
  // than from capabilities. Report the impression as `unknown`.
  function impressionReason() {
    return snapshotAuthoritative.value
      ? toAgentPaywallReason(paywallPresentation.value)
      : 'unknown'
  }

  function onPaywallAction(
    action: AgentPaywallAction,
    surface: AgentPaywallSurface,
  ): void {
    useTelemetry()?.trackAgentPaywallCtaClicked({
      cta: toAgentPaywallCta(action),
      surface,
    })
    if (action === 'addCredits') {
      if (canTopUp.value) {
        useTelemetry()?.trackAddApiCreditButtonClicked({
          source: 'agent_paywall',
        })
      }
      void openAccountPrecondition('credits', { source: 'agent_paywall' })
      return
    }
    useTelemetry()?.trackSubscription('subscribe_clicked', {
      current_tier: subscriptionTier.value?.toLowerCase(),
      reason: 'agent_paywall',
    })
    void openAccountPrecondition('subscription', { source: 'agent_paywall' })
  }

  watch(
    () =>
      // Gated on the read having *settled*, which includes settling as
      // unavailable. `snapshotAuthoritative` is narrower — it excludes that
      // outage state — and gating on it stranded those sessions: the paywall
      // still renders, an owner still gets the fallback Add credits CTA, and
      // its click is still reported, so the funnel saw CTAs with no impression.
      capabilityReadSettled.value
        ? [
            ...conversationMessages.value
              .filter((message) => message.parts.some(isCreditsStopPart))
              .map((message) => ({
                id: message.id,
                surface: message.parts.some((part) => part.type === 'paywall')
                  ? ('refused_send' as const)
                  : ('credits_exhausted' as const),
              })),
            ...conversationEntries.value.flatMap((entry) =>
              entry.role === 'user' &&
              entry.pending?.status === 'failed' &&
              entry.pending.failure?.kind === 'paywall' &&
              !entry.pending.paywallResolved
                ? [{ id: entry.id, surface: 'refused_send' as const }]
                : [],
            ),
          ]
        : [],
    (creditsStops) => {
      const telemetry = useTelemetry()
      if (!telemetry) return
      for (const { id, surface } of creditsStops) {
        if (!conversationStore.claimPaywallImpression(id)) continue
        telemetry.trackAgentPaywallShown({
          reason: impressionReason(),
          surface,
        })
      }
    },
    { immediate: true },
  )

  const agentHasFunds = computed(() => subscription.value?.agentHasFunds)
  const agentScopedHasFunds = computed(
    () => subscription.value?.agentScopedHasFunds,
  )

  const unresolvedPaywallPending = computed(() =>
    conversationEntries.value.some(
      (entry) =>
        (entry.role === 'assistant' &&
          entry.parts.some((part) => part.type === 'paywall')) ||
        (entry.role === 'user' &&
          entry.pending?.status === 'failed' &&
          entry.pending.failure?.kind === 'paywall' &&
          !entry.pending.paywallResolved),
    ),
  )

  /**
   * Suppressed while the latest transcript entry is an unresolved inline card:
   * the two render the same copy. An older card may be scrolled away and must
   * not hide the standing recovery path after a later server-side refusal.
   */
  const latestEntryHasPaywall = computed(() => {
    const latestEntry = conversationEntries.value.at(-1)
    if (!latestEntry) return false
    if (latestEntry.role === 'assistant')
      return latestEntry.parts.some(isCreditsStopPart)
    return (
      latestEntry.pending?.status === 'failed' &&
      latestEntry.pending.failure?.kind === 'paywall' &&
      !latestEntry.pending.paywallResolved
    )
  })
  const threadHasUserMessage = computed(() =>
    conversationEntries.value.some((entry) => entry.role === 'user'),
  )

  const showStandingPaywall = computed(() => {
    if (!creditsExhausted.value || !threadHasUserMessage.value) return false
    if (agentPanelStore.hasPendingFundsRecheck(billingIdentity.value))
      return false
    return !latestEntryHasPaywall.value
  })

  const showCreditTransitionNotice = computed(
    () =>
      isCreditTransitionNoticeShown(
        agentPanelStore.creditTransitionNotice,
        billingIdentity.value,
      ) &&
      consentAccepted() &&
      billingType.value === 'workspace' &&
      capabilityReadSettled.value &&
      canAccessSubscriptionFeatures.value &&
      agentScopedHasFunds.value === false &&
      agentHasFunds.value === true,
  )

  const showAgentCostNotice = computed(
    () =>
      isInitialNoGrant(
        agentPanelStore.creditTransitionNotice,
        billingIdentity.value,
      ) &&
      consentAccepted() &&
      capabilityReadSettled.value &&
      subscription.value?.agentScopedHasFundsAuthoritative === true &&
      agentScopedHasFunds.value === false &&
      agentHasFunds.value !== undefined &&
      !unresolvedPaywallPending.value &&
      !showStandingPaywall.value,
  )

  function onDismissCreditTransitionNotice(): void {
    if (!agentPanelStore.dismissCreditTransitionNotice(billingIdentity.value))
      return
    useTelemetry()?.trackAgentCreditTransitionNotice({ action: 'dismissed' })
  }

  function onCreditTransitionNoticeShown(): void {
    const telemetry = useTelemetry()
    if (!telemetry) return
    if (
      !agentPanelStore.claimCreditTransitionNoticeImpression(
        billingIdentity.value,
      )
    )
      return
    telemetry.trackAgentCreditTransitionNotice({ action: 'shown' })
  }

  function onStandingPaywallShown(): void {
    if (
      !showStandingPaywall.value ||
      agentPanelStore.reportedExhaustionIdentity === billingIdentity.value
    )
      return
    const telemetry = useTelemetry()
    if (!telemetry) return
    agentPanelStore.reportedExhaustionIdentity = billingIdentity.value
    telemetry.trackAgentPaywallShown({
      reason: impressionReason(),
      surface: 'credits_exhausted',
    })
  }

  const { variant: freeUseVariant, reportNotice: onFreeUseNotice } =
    useFreeUsePlacement(isCloud)

  const freeUseGrantActive = computed(
    () =>
      subscription.value?.agentScopedHasFundsAuthoritative === true &&
      subscription.value.agentScopedHasFunds === true,
  )

  /**
   * The free Agent allowance is still drawable but below one typical turn, and
   * no shared credits back it, so the next request may be refused partway.
   */
  const agentAllowanceLow = computed(
    () =>
      consentAccepted() &&
      billingType.value === 'workspace' &&
      capabilityReadSettled.value &&
      freeUseGrantActive.value &&
      subscription.value?.hasFunds === false &&
      isAgentAllowanceLow(billingBalance.value?.agentScopedBalanceCents),
  )
  const showLowAllowanceNotice = computed(
    () =>
      agentAllowanceLow.value &&
      !agentPanelStore.dismissedLowAllowanceIdentities.has(
        billingIdentity.value,
      ) &&
      !unresolvedPaywallPending.value &&
      !showStandingPaywall.value,
  )
  watch(
    [billingIdentity, () => billingBalance.value?.agentScopedBalanceCents],
    ([identity, cents]) => {
      if (cents === undefined || cents < AGENT_LOW_ALLOWANCE_CENTS) return
      agentPanelStore.dismissedLowAllowanceIdentities.delete(identity)
      agentPanelStore.reportedLowAllowanceIdentities.delete(identity)
    },
    { immediate: true },
  )
  const lowAllowanceRemediation = computed(() =>
    toAgentPaywallRemediation(paywallPresentation.value),
  )
  function onDismissLowAllowanceNotice(): void {
    agentPanelStore.dismissedLowAllowanceIdentities.add(billingIdentity.value)
  }
  function onLowAllowanceNoticeShown(): void {
    if (
      agentPanelStore.reportedLowAllowanceIdentities.has(billingIdentity.value)
    )
      return
    const telemetry = useTelemetry()
    if (!telemetry) return
    agentPanelStore.reportedLowAllowanceIdentities.add(billingIdentity.value)
    telemetry.trackAgentPaywallShown({
      reason: impressionReason(),
      surface: 'low_allowance',
    })
  }

  const freeUsePlacement = computed(() =>
    !freeUseGrantActive.value ||
    unresolvedPaywallPending.value ||
    agentAllowanceLow.value
      ? 'control'
      : freeUseVariant.value,
  )

  return {
    freeUseGrantActive,
    showStandingPaywall,
    showCreditTransitionNotice,
    showAgentCostNotice,
    showLowAllowanceNotice,
    lowAllowanceRemediation,
    freeUsePlacement,
    onPaywallAction,
    onStandingPaywallShown,
    onCreditTransitionNoticeShown,
    onDismissCreditTransitionNotice,
    onLowAllowanceNoticeShown,
    onDismissLowAllowanceNotice,
    onFreeUseNotice,
  }
}
