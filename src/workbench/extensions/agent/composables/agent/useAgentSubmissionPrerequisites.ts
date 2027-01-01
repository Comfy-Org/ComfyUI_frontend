import { reportError } from '@comfyorg/telemetry/reportError'
import { storeToRefs } from 'pinia'
import { ref, watch } from 'vue'

import { ensureSignedIn, hasAgentCredential } from '@/platform/auth/agentAuth'
import { transientReadReporting } from '@/platform/billing/composables/transientReadReporting'
import type { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import type { useAgentSendGates } from '@/workbench/extensions/agent/composables/agent/useAgentSendGates'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConsentStore } from '@/workbench/extensions/agent/stores/agent/agentConsentStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

type HeldSubmission = NonNullable<
  ReturnType<ReturnType<typeof useAgentComposerStore>['cancelGateHold']>
>

export interface AgentSubmissionPrerequisitesOptions {
  sendGates: Pick<ReturnType<typeof useAgentSendGates>, 'hold' | 'end'>
  withConsent: ReturnType<typeof useAgentConsent>['withConsent']
  /** True while the onboarding coach is deferred by App Mode. */
  coachDeferred: () => boolean
  panelVisible: () => boolean
  funds: {
    workspaceBilling: () => boolean
    agentHasFunds: () => boolean | undefined
    identity: () => string
    subscription: () => unknown
    refresh: () => Promise<unknown>
  }
}

/**
 * Owns the consent, sign-in and funds-recheck prerequisites a send passes
 * before its turn POST, and the post-await checks that withdraw a submission
 * whose hold, consent or identity changed while it waited.
 */
export function useAgentSubmissionPrerequisites({
  sendGates,
  withConsent,
  coachDeferred,
  panelVisible,
  funds,
}: AgentSubmissionPrerequisitesOptions) {
  const composerStore = useAgentComposerStore()
  const agentPanelStore = useAgentPanelStore()
  const { accepted: consentAccepted, identity: consentIdentity } = storeToRefs(
    useAgentConsentStore(),
  )

  const consentSkipped = ref(false)
  const queuedConsentSkipped = ref(false)
  const declinedConsent = new Set<string>()
  watch(
    () => composerStore.hasDraft,
    (hasDraft) => {
      if (!hasDraft) consentSkipped.value = false
    },
  )
  watch([consentIdentity, consentAccepted], () => {
    queuedConsentSkipped.value = false
    consentSkipped.value = false
  })

  let consentHeldSubmissionId: number | undefined

  async function holdSendForConsent(
    submissionId: number | undefined,
    clientMessageId: string,
    isCurrent: () => boolean,
    onAccept: () => void,
  ): Promise<void> {
    const offer: { accepted: boolean; exit?: 'declined' | 'dismissed' } = {
      accepted: false,
    }
    sendGates.hold('consent', clientMessageId)
    try {
      await withConsent(
        'first_message',
        () => {
          offer.accepted = true
          onAccept()
        },
        {
          onExit: (consentExit) => {
            offer.exit = consentExit
            if (submissionId === undefined) declinedConsent.add(clientMessageId)
            if (!isCurrent()) return
            if (submissionId === undefined) queuedConsentSkipped.value = true
            else if (composerStore.gateHold?.id === submissionId)
              consentSkipped.value = true
          },
        },
      )
    } finally {
      sendGates.end(
        offer.accepted
          ? { gate: 'consent', outcome: 'released', reason: 'accepted' }
          : {
              gate: 'consent',
              outcome: 'dropped',
              reason: offer.exit ?? 'not_completed',
            },
        clientMessageId,
      )
    }
  }

  async function consentAllowsSubmission(
    submissionId: number | undefined,
    clientMessageId: string,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const decision: { accepted: boolean; identity: string | null } = {
      accepted: false,
      identity: null,
    }
    consentHeldSubmissionId = submissionId
    try {
      await holdSendForConsent(submissionId, clientMessageId, isCurrent, () => {
        decision.accepted = true
        decision.identity = consentIdentity.value
      })
    } finally {
      if (consentHeldSubmissionId === submissionId)
        consentHeldSubmissionId = undefined
    }
    return (
      composerStore.gateHold?.id === submissionId &&
      decision.accepted &&
      consentAccepted.value &&
      consentIdentity.value === decision.identity
    )
  }

  async function signedInForSend(
    submissionId: number | undefined,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    const identityBeforeSignIn = consentIdentity.value
    if (!(await ensureSignedIn())) return false
    return (
      isCurrent() &&
      composerStore.gateHold?.id === submissionId &&
      consentAccepted.value &&
      consentIdentity.value === identityBeforeSignIn
    )
  }

  async function ensureSendAllowed(
    submissionId: number | undefined,
    clientMessageId: string,
    isCurrent: () => boolean,
  ): Promise<boolean> {
    queuedConsentSkipped.value = false
    if (submissionId !== undefined) consentSkipped.value = false
    if (
      !consentAccepted.value &&
      !(await consentAllowsSubmission(submissionId, clientMessageId, isCurrent))
    )
      return false
    if (!isCurrent()) return false
    return hasAgentCredential() || signedInForSend(submissionId, isCurrent)
  }

  /** True once, when the user explicitly skipped consent for this send. */
  function takeConsentDeclined(clientMessageId: string): boolean {
    return declinedConsent.delete(clientMessageId)
  }

  async function ensureRetryAllowed(): Promise<boolean> {
    return hasAgentCredential() || ensureSignedIn()
  }

  async function sendWithFundsRecheck(
    send: (onAccepted: () => void) => Promise<boolean>,
  ): Promise<boolean> {
    if (!funds.workspaceBilling() || funds.agentHasFunds() !== false)
      return send(() => undefined)
    const recheck: {
      admitted: boolean
      id?: number
      stopAdoptionWatch?: () => void
    } = { admitted: false }
    const settle = () => {
      if (recheck.id !== undefined)
        agentPanelStore.finishFundsRecheck(recheck.id)
    }
    let sent: boolean
    try {
      sent = await send(() => {
        recheck.admitted = true
        recheck.id = agentPanelStore.beginFundsRecheck(funds.identity(), () =>
          recheck.stopAdoptionWatch?.(),
        )
        recheck.stopAdoptionWatch = watch(
          [funds.subscription, funds.identity],
          settle,
          {
            flush: 'sync',
          },
        )
      })
    } finally {
      if (!recheck.admitted) settle()
    }
    if (!recheck.admitted) return sent
    void funds.refresh().catch((error: unknown) => {
      reportError(error, {
        surface: 'agent',
        errorType: 'error_refreshing_agent_billing_status',
        ...transientReadReporting(error),
      })
    })
    return sent
  }

  /**
   * On panel close, drops a submission still waiting on consent unless App
   * Mode deferred the coach while the panel stays visible.
   */
  function dropConsentHoldOnPanelClose(
    withdraw: (held: HeldSubmission) => void,
  ): void {
    if (
      (!coachDeferred() || !panelVisible()) &&
      composerStore.gateHold?.id === consentHeldSubmissionId
    ) {
      sendGates.end({
        gate: 'consent',
        outcome: 'dropped',
        reason: 'panel_closed',
      })
      const canceled = composerStore.cancelGateHold()
      if (canceled !== null) withdraw(canceled)
    }
  }

  return {
    consentSkipped,
    queuedConsentSkipped,
    ensureSendAllowed,
    ensureRetryAllowed,
    takeConsentDeclined,
    sendWithFundsRecheck,
    dropConsentHoldOnPanelClose,
  }
}
