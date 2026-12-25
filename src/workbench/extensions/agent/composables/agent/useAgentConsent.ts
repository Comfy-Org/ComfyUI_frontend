import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  AgentConsentDecision,
  AgentConsentOfferExit,
  AgentConsentTrigger,
} from '@comfyorg/telemetry/types'
import { until } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { defineAsyncComponent, watch } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { useAuthDialogs } from '@/platform/auth/composables/useAuthDialogs'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { rateLimitedReadReporting } from '@/platform/settings/globalSettingsApi'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import { useDialogStore } from '@/stores/dialogStore'
import { AGENT_DOCS_URL } from '@/workbench/extensions/agent/agentDocs'
import { endAutomaticActivationVisits } from '@/workbench/extensions/agent/services/agent/automaticPanelOpens'
import {
  clearPendingSignInAccept,
  writePendingSignInAccept,
} from '@/workbench/extensions/agent/services/agent/pendingSignInAccept'
import type { PendingSignInAccept } from '@/workbench/extensions/agent/services/agent/pendingSignInAccept'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConsentIntroductionStore } from '@/workbench/extensions/agent/stores/agent/agentConsentIntroductionStore'
import { useAgentConsentMiniStore } from '@/workbench/extensions/agent/stores/agent/agentConsentMiniStore'
import {
  agentConsentFailureReport,
  useAgentConsentStore,
} from '@/workbench/extensions/agent/stores/agent/agentConsentStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { ConsentCardError } from '@/workbench/extensions/agent/types/consentCardError'
import { entryPointPanelSource } from '@/workbench/extensions/agent/utils/agentEntryPoints'

export const CONSENT_DIALOG_KEY = 'agent-consent'
const ERROR_WORKFLOW_RESTORE_TIMEOUT_MS = 10_000
const SIGNED_IN_USER_TIMEOUT_MS = 10_000
const CONSENT_MEDIA_BASE = 'https://media.comfy.org/website/comfy-agent'
export const CONSENT_VIDEO_SOURCES = [
  {
    src: `${CONSENT_MEDIA_BASE}/agent-consent-v2-1280.webm`,
    type: 'video/webm',
  },
  {
    src: `${CONSENT_MEDIA_BASE}/agent-consent-v2-1280.mp4`,
    type: 'video/mp4',
  },
]
export const CONSENT_POSTER_SRC = `${CONSENT_MEDIA_BASE}/agent-consent-v2-poster.jpg`

const AgentConsentCard = defineAsyncComponent(
  () =>
    import('@/workbench/extensions/agent/components/agent/AgentConsentCard.vue'),
)

export interface ConsentOfferHooks {
  /** Asked right before the card mounts, after every await that precedes it. */
  canShow?: () => boolean
  /** Told when the user turns the card down rather than accepting it. */
  onExit?: (exit: 'declined' | 'dismissed') => void
  /** Kept with a signed-out Agree so the chip comes back after a sign-in reload. */
  errorContext?: AgentErrorContext
  /**
   * Prototype: 'mini' shows the card in the canvas corner instead of the
   * modal dialog. No scrim, and nothing opens until the user accepts.
   */
  presentation?: 'dialog' | 'mini'
}

const CARD_ERROR_TYPE = {
  save: 'agent_consent_setting_write_failure',
  load: 'agent_consent_setting_load_failure',
  signIn: 'agent_consent_sign_in_failure',
} as const satisfies Record<ConsentCardError, string>

export function useAgentConsent() {
  const dialogStore = useDialogStore()
  const miniStore = useAgentConsentMiniStore()
  const { showSignInDialog } = useAuthDialogs()
  const consentStore = useAgentConsentStore()
  const introductionStore = useAgentConsentIntroductionStore()
  const composerStore = useAgentComposerStore()
  const conversationStore = useAgentConversationStore()
  const toast = useToast()
  const { isLoggedIn, resolvedUserInfo } = useCurrentUser()
  const { accepted, identity, isChecking } = storeToRefs(consentStore)
  const { t } = i18n.global

  function reportRequestExit(
    exit: AgentConsentOfferExit,
    trigger: AgentConsentTrigger,
  ): void {
    useTelemetry()?.trackAgentConsentOfferExited({
      exit,
      stage: 'request',
      retry_armed: false,
      trigger,
    })
  }

  function showConsentDialog(
    trigger: AgentConsentTrigger,
    persistOnAccept = true,
    expectedIdentity?: string,
    { canShow, onExit, presentation = 'dialog' }: ConsentOfferHooks = {},
    initialError: ConsentCardError | '' = '',
  ): Promise<boolean> {
    if (
      (canShow && !canShow()) ||
      dialogStore.isDialogOpen(CONSENT_DIALOG_KEY) ||
      miniStore.isOpen
    )
      return Promise.resolve(false)
    const mini = presentation === 'mini'
    const closeCard = (): void => {
      if (mini) miniStore.close()
      else dialogStore.closeDialog({ key: CONSENT_DIALOG_KEY })
    }
    const updateCard = (
      contentProps: { accepting: boolean; error: ConsentCardError | '' },
      closable: boolean,
    ): void => {
      if (mini) {
        miniStore.update(contentProps, closable)
        return
      }
      dialogStore.updateDialog({
        key: CONSENT_DIALOG_KEY,
        contentProps,
        dialogComponentProps: {
          closable,
          dismissOnPointerDownOutside: closable,
        },
      })
    }
    return new Promise<boolean>((resolve) => {
      let settled = false
      let saving = false
      let shown = false
      let saveErrorShown = false
      let cardError: ConsentCardError | '' = initialError

      const reportOutcome = (decision: AgentConsentDecision): void => {
        useTelemetry()?.trackAgentConsentResolved({
          decision,
          save_error_shown: saveErrorShown,
        })
      }

      let scopeChanged = false
      const stopScopeWatch = watch(
        [identity, isLoggedIn],
        () => {
          scopeChanged = true
          closeCard()
        },
        { flush: 'sync' },
      )

      const closeWith = (result: boolean): void => {
        if (settled) return
        settled = true
        clearPendingSignInAccept()
        stopScopeWatch()
        closeCard()
        resolve(result)
      }

      function markIntroductionResponded(): void {
        if (shown) introductionStore.markResponded()
      }

      function showCardError(kind: ConsentCardError, error: unknown): void {
        if (settled) return
        saving = false
        cardError = kind
        if (kind === 'save') saveErrorShown = true
        reportError(error, {
          surface: 'agent',
          errorType: CARD_ERROR_TYPE[kind],
          ...agentConsentFailureReport(error, CARD_ERROR_TYPE[kind]),
          ...(kind === 'load' && rateLimitedReadReporting(error)),
        })
        updateCard({ accepting: false, error: kind }, true)
      }

      function finishAcceptance(saved: boolean): void {
        if (settled) return
        if (!persistOnAccept) reportOutcome('accepted_pending_sign_in')
        else reportOutcome(saved ? 'accepted' : 'accept_not_persisted')
        closeWith(saved)
      }

      function unlockCard(): void {
        if (settled) return
        saving = false
        updateCard({ accepting: false, error: '' }, true)
      }

      async function retryFailedLoad(): Promise<void> {
        await consentStore.load()
        if (expectedIdentity && identity.value !== expectedIdentity) {
          closeWith(false)
          return
        }
        if (accepted.value) {
          closeWith(true)
          return
        }
        unlockCard()
      }

      const accept = async (): Promise<void> => {
        if (saving || settled) return
        const retrying = cardError
        if (retrying !== 'load') markIntroductionResponded()
        saving = true
        cardError = ''
        updateCard({ accepting: true, error: '' }, false)

        try {
          if (retrying === 'load') {
            await retryFailedLoad()
            return
          }
          const saved = persistOnAccept
            ? await consentStore.accept(expectedIdentity)
            : true
          finishAcceptance(saved)
        } catch (error) {
          showCardError(retrying === 'load' ? 'load' : 'save', error)
        }
      }

      const cardProps = {
        title: t('agent.consent.title'),
        paragraphs: [
          t('agent.consent.body1'),
          t(
            persistOnAccept
              ? 'agent.consent.body2'
              : 'agent.consent.body2BeforeSignIn',
          ),
        ],
        videoSources: CONSENT_VIDEO_SOURCES,
        posterSrc: CONSENT_POSTER_SRC,
        docsUrl: AGENT_DOCS_URL,
        requiresSignIn: !persistOnAccept,
        accepting: false,
        error: initialError,
      }
      const onShown = (): void => {
        shown = true
        useTelemetry()?.trackAgentConsentShown({ trigger })
      }
      const onReject = (): void => {
        if (settled) return
        markIntroductionResponded()
        endAutomaticActivationVisits()
        reportOutcome('rejected')
        onExit?.('declined')
        closeWith(false)
      }
      const onClose = (): void => {
        if (settled) return
        settled = true
        stopScopeWatch()
        if (shown) {
          clearPendingSignInAccept()
          reportOutcome('dismissed')
          if (!scopeChanged) onExit?.('dismissed')
        } else reportRequestExit('card_closed_before_mount', trigger)
        resolve(false)
      }

      if (mini) {
        miniStore.show({
          props: cardProps,
          closable: true,
          onShown,
          onAccept: () => void accept(),
          onReject,
          onClose,
        })
        return
      }

      dialogStore.showDialog({
        key: CONSENT_DIALOG_KEY,
        component: AgentConsentCard,
        props: {
          ...cardProps,
          onVnodeMounted: onShown,
          onAccept: () => void accept(),
          onReject,
        },
        dialogComponentProps: {
          dismissOnPointerDownOutside: true,
          headless: true,
          onClose,
        },
      })
    })
  }

  async function saveAcceptanceAfterSignIn(): Promise<string | null> {
    try {
      if (!resolvedUserInfo.value)
        await until(resolvedUserInfo).toBeTruthy({
          timeout: SIGNED_IN_USER_TIMEOUT_MS,
        })
      const decisionIdentity = await consentStore.ensureScope()
      if (!decisionIdentity || !(await consentStore.accept(decisionIdentity))) {
        useTelemetry()?.trackAgentConsentResolved({
          decision: 'accept_not_persisted',
          save_error_shown: false,
        })
        return null
      }
      useTelemetry()?.trackAgentConsentResolved({
        decision: 'accepted',
        save_error_shown: false,
      })
      return decisionIdentity
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_consent_setting_write_failure',
        ...agentConsentFailureReport(
          error,
          'agent_consent_setting_write_failure',
        ),
      })
      toast.error(t('g.error'), {
        description: t('agent.consent.saveError'),
      })
      return null
    }
  }

  function heldDraftText(): string {
    const heldId = composerStore.gateHold?.clientMessageId
    if (heldId === undefined) return ''
    return conversationStore.getPendingSend(heldId)?.text.trim() ?? ''
  }

  async function acceptAfterSignIn(
    trigger: AgentConsentTrigger,
    hooks: ConsentOfferHooks,
  ): Promise<string | null> {
    let cardError: ConsentCardError | '' = ''
    for (;;) {
      if (
        !(await showConsentDialog(trigger, false, undefined, hooks, cardError))
      )
        return null
      introductionStore.isContinuingSignIn = true
      try {
        writePendingSignInAccept({
          draft: heldDraftText(),
          errorContext: hooks.errorContext,
        })
        let signedIn: boolean
        try {
          signedIn = await showSignInDialog()
        } catch (error) {
          clearPendingSignInAccept()
          reportError(error, {
            surface: 'agent',
            errorType: 'agent_consent_sign_in_failure',
            ...agentConsentFailureReport(
              error,
              'agent_consent_sign_in_failure',
            ),
          })
          cardError = 'signIn'
          continue
        }
        if (!signedIn) return null
        clearPendingSignInAccept()
        return await saveAcceptanceAfterSignIn()
      } finally {
        introductionStore.isContinuingSignIn = false
      }
    }
  }

  async function errorWorkflowRestored(
    errorContext: AgentErrorContext,
    savedIdentity: string,
  ): Promise<boolean> {
    const { workflowPath } = errorContext
    if (workflowPath) {
      const workflowStore = useWorkflowStore()
      await until(() => workflowStore.activeWorkflow?.path === workflowPath)
        .toBe(true, { timeout: ERROR_WORKFLOW_RESTORE_TIMEOUT_MS })
        .catch(() => {})
    }
    return (
      isLoggedIn.value && accepted.value && identity.value === savedIdentity
    )
  }

  async function resumeAcceptAfterReload({
    draft,
    errorContext,
  }: PendingSignInAccept): Promise<void> {
    introductionStore.isContinuingSignIn = true
    let saved: string | null
    try {
      saved = await saveAcceptanceAfterSignIn()
    } finally {
      introductionStore.isContinuingSignIn = false
    }
    if (
      errorContext &&
      saved &&
      (await errorWorkflowRestored(errorContext, saved))
    ) {
      const panelStore = useAgentPanelStore()
      panelStore.view = { screen: 'chat' }
      panelStore.open(entryPointPanelSource(errorContext.entryPoint))
      panelStore.pendingErrorContext = errorContext
    }
    if (errorContext && saved && identity.value !== saved) return
    if (
      draft &&
      !composerStore.draft &&
      composerStore.prompt.references.length === 0 &&
      composerStore.attachments.length === 0 &&
      !composerStore.gateHold
    )
      composerStore.restorePrompt({ text: draft, references: [] }, [])
  }

  async function requestConsentForCurrentUser(
    trigger: AgentConsentTrigger,
    hooks: ConsentOfferHooks,
  ): Promise<string | null> {
    let decisionIdentity: string | null = null
    let reading = false
    try {
      decisionIdentity = await consentStore.ensureScope()
      if (!decisionIdentity) {
        reportRequestExit('scope_changed_before_read', trigger)
        return null
      }
      reading = true
      await consentStore.load()
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_consent_setting_load_failure',
        ...agentConsentFailureReport(
          error,
          'agent_consent_setting_load_failure',
        ),
        ...rateLimitedReadReporting(error),
      })
      if (!reading || !decisionIdentity) {
        reportRequestExit('scope_probe_failed', trigger)
        toast.error(t('g.error'), {
          description: t('agent.consent.loadError'),
        })
        return null
      }
      if (
        !(await showConsentDialog(
          trigger,
          true,
          decisionIdentity,
          hooks,
          'load',
        ))
      )
        return null
      return decisionIdentity
    }

    if (identity.value !== decisionIdentity) {
      reportRequestExit('scope_changed_after_read', trigger)
      return null
    }
    if (
      !accepted.value &&
      !(await showConsentDialog(trigger, true, decisionIdentity, hooks))
    )
      return null
    return decisionIdentity
  }

  async function withConsent(
    trigger: AgentConsentTrigger,
    onAccept: () => void,
    hooks: ConsentOfferHooks = {},
  ): Promise<void> {
    if (introductionStore.isContinuingSignIn)
      await until(() => introductionStore.isContinuingSignIn).toBe(false)
    const decisionIdentity = isLoggedIn.value
      ? await requestConsentForCurrentUser(trigger, hooks)
      : await acceptAfterSignIn(trigger, hooks)
    if (
      !decisionIdentity ||
      identity.value !== decisionIdentity ||
      !accepted.value
    )
      return
    onAccept()
  }

  return { accepted, isChecking, withConsent, resumeAcceptAfterReload }
}
