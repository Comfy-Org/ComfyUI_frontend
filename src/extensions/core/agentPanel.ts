import { tryOnScopeDispose, useEventListener, whenever } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'

import { useCurrentUser } from '@/composables/auth/useCurrentUser'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import { safeLocalStorage } from '@/base/storage/safeStorage'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import type {
  AgentConsentNotOfferedReason,
  AgentConsentOfferExit,
  AgentConsentOfferStage
} from '@comfyorg/telemetry/types'
import { useFirstRunEntry } from '@/renderer/extensions/firstRunTour/gettingStarted/firstRunEntry'
import { isCloud } from '@/platform/distribution/types'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  CONSENT_DIALOG_KEY,
  useAgentConsent
} from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { registerWorkflowTabActivityTracker } from '@/workbench/extensions/agent/services/agent/workflowTabActivityTracker'
import {
  automaticActivationVisitsComplete,
  claimAutomaticActivationVisit,
  isAutomaticPanelOpensEndedEvent,
  onAutomaticPanelOpensEnded
} from '@/workbench/extensions/agent/services/agent/automaticPanelOpens'
import {
  agentConsentErrorTags,
  useAgentConsentStore
} from '@/workbench/extensions/agent/stores/agent/agentConsentStore'
import { useAgentConsentIntroductionStore } from '@/workbench/extensions/agent/stores/agent/agentConsentIntroductionStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { hostAllowsAgentAutoOpen } from '@/workbench/extensions/agent/services/agent/hostAgentAutoOpen'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useExtensionService } from '@/platform/extensions/services/extensionService'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  clearPendingSignInAccept,
  hasPendingSignInAccept,
  takePendingSignInAccept
} from '@/workbench/extensions/agent/services/agent/pendingSignInAccept'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { selectedNodeKey } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import { useDialogStore } from '@/stores/dialogStore'
import { getNodeByLocatorId } from '@/utils/graphTraversalUtil'

let registered = false

export function registerAgentPanelExtension(): void {
  if (registered) return

  useExtensionService().registerExtension({
    name: 'Comfy.AgentPanel',
    beforeLoadGraph() {
      useCanvasStore().stopNodePicking()
    },
    afterLoadGraph(app) {
      const composer = useAgentComposerStore()
      if (composer.nodeScope !== useWorkflowStore().activeWorkflow?.instanceId)
        return
      const rootGraph = app.rootGraphOrUndefined
      if (!rootGraph) return
      composer.setNodes(
        composer.nodes.flatMap((reference) => {
          const node = getNodeByLocatorId(rootGraph, selectedNodeKey(reference))
          return node ? [{ ...reference, title: node.title }] : []
        })
      )
    },
    setup() {
      const agentPanelStore = useAgentPanelStore()
      const consentStore = useAgentConsentStore()
      const introductionStore = useAgentConsentIntroductionStore()
      const { enabled } = storeToRefs(agentPanelStore)
      const workspaceStore = useTeamWorkspaceStore()
      const { resolvedUserInfo, isLoggedIn, isAuthInitialized } =
        useCurrentUser()
      const { withConsent, resumeAcceptAfterReload } = useAgentConsent()
      const {
        firstRunHoldsScreen,
        isStartupDecided,
        isLocalFirstRun,
        whenStartupDecided
      } = useFirstRunEntry()
      const onboardingTourStore = useOnboardingTourStore()
      const dialogStore = useDialogStore()
      const firstSessionDeferralScope = localFirstSessionDeferralScope(
        resolvedUserInfo.value?.id
      )
      registerWorkflowTabActivityTracker(enabled)

      watch(
        () => consentStore.accepted,
        (value) => {
          agentPanelStore.consentAccepted = value
        },
        { immediate: true, flush: 'sync' }
      )

      const screenBusyReason = (): 'tour_active' | 'dialog_open' | null =>
        onboardingTourStore.activeTour !== null
          ? 'tour_active'
          : dialogStore.dialogStack.length > 0
            ? 'dialog_open'
            : null
      const screenHolder = (): AgentConsentNotOfferedReason | null =>
        firstRunHoldsScreen.value ? 'first_run_screen' : screenBusyReason()
      const screenIsClear = computed(() => screenHolder() === null)

      const reportedWithheld = new Set<string>()
      const withholdOffer = (reason: AgentConsentNotOfferedReason): void => {
        if (!introductionOwed()) return
        const key = `${introductionStore.scope}:${reason}`
        if (reportedWithheld.has(key)) return
        reportedWithheld.add(key)
        useTelemetry()?.trackAgentConsentNotOffered({ reason })
      }

      const offerHeld = ref(false)
      const holdOffer = (reason: AgentConsentNotOfferedReason): void => {
        withholdOffer(reason)
        offerHeld.value = true
      }

      const dropHold = (): void => {
        offerHeld.value = false
      }

      const reportedExits = new Set<string>()
      const reportOfferExit = (
        exit: AgentConsentOfferExit,
        stage: AgentConsentOfferStage
      ): void => {
        const retryArmed = offerHeld.value
        const key = `${stage}:${exit}:${retryArmed}`
        if (reportedExits.has(key)) return
        reportedExits.add(key)
        useTelemetry()?.trackAgentConsentOfferExited({
          exit,
          stage,
          retry_armed: retryArmed
        })
      }

      let firstSessionDeferred: boolean | undefined
      const deferringFirstSession = (): boolean => {
        firstSessionDeferred ??=
          !isCloud &&
          isLocalFirstRun.value &&
          claimFirstSessionDeferral(firstSessionDeferralScope)
        return firstSessionDeferred
      }
      holdRestoredOpenUntilStartupDecided()
      useEventListener(window, 'storage', (event) => {
        if (
          !event.isTrusted ||
          event.key !== 'Comfy.AgentPanel.open' ||
          event.newValue !== 'true' ||
          isCloud ||
          isStartupDecided.value ||
          agentPanelStore.isOpen ||
          !isLocalFirstRun.value
        )
          return
        queueMicrotask(agentPanelStore.holdRestoredOpen)
      })

      function holdRestoredOpenUntilStartupDecided(): void {
        if (isCloud || !agentPanelStore.isOpen) return
        if (useSettingStore().get('Comfy.TutorialCompleted')) return
        if (firstSessionDeferralClaimed(firstSessionDeferralScope)) return
        agentPanelStore.holdRestoredOpen()
        whenStartupDecided()
          .then((decided) => {
            if (!decided || deferringFirstSession()) return
            agentPanelStore.releaseRestoredOpen()
          })
          .catch((error: unknown) => {
            agentPanelStore.releaseRestoredOpen()
            reportError(error, {
              surface: 'agent',
              errorType: 'failure_holding_restored_agent_panel'
            })
          })
      }

      const consentCardSeenIn = new Set<string>()
      const launchInActivationWindow = !automaticActivationVisitsComplete()
      // A close or Skip on this page answers the startup offer for the scope
      // it happened in, so a held or late offer for that scope stays closed.
      // Another account or workspace signing in still gets its own offer.
      // An answer given while the scope is still resolving belongs to the
      // scope that resolves next, not to every later scope. Before auth
      // initializes, `signed-out` is a placeholder rather than a real scope;
      // while a signed-in account's workspace resolves, the answer belongs to
      // that account, so a sign-out drops it instead of handing it on.
      const scopesEndedThisPage = new Set<string>()
      let endedBeforeScopeResolved: 'any' | 'signed-in' | null = null
      const resolvedScope = (): string | null =>
        isAuthInitialized.value ? introductionStore.scope : null
      const endStartupOfferForThisScope = (): void => {
        const scope = resolvedScope()
        if (scope !== null) scopesEndedThisPage.add(scope)
        else
          endedBeforeScopeResolved = isAuthInitialized.value
            ? 'signed-in'
            : 'any'
      }
      tryOnScopeDispose(onAutomaticPanelOpensEnded(endStartupOfferForThisScope))
      // Another tab saving the answer is the same user answering here too.
      useEventListener(window, 'storage', (event) => {
        if (isAutomaticPanelOpensEndedEvent(event))
          endStartupOfferForThisScope()
      })
      watch(
        resolvedScope,
        (scope) => {
          if (endedBeforeScopeResolved === null) return
          if (scope === null) {
            if (isAuthInitialized.value) endedBeforeScopeResolved = 'signed-in'
            return
          }
          const pending = endedBeforeScopeResolved
          endedBeforeScopeResolved = null
          if (pending === 'signed-in' && scope === 'signed-out') return
          scopesEndedThisPage.add(scope)
        },
        { flush: 'sync' }
      )
      const startupOfferAnswered = (): boolean => {
        const scope = resolvedScope()
        return scope === null
          ? endedBeforeScopeResolved !== null
          : scopesEndedThisPage.has(scope)
      }
      whenever(
        () => dialogStore.isDialogOpen(CONSENT_DIALOG_KEY),
        () => {
          const { scope } = introductionStore
          if (scope) consentCardSeenIn.add(scope)
        }
      )

      let signedInThisPage = false
      watch(
        isLoggedIn,
        (loggedIn) => {
          if (loggedIn) signedInThisPage = true
        },
        { immediate: true, flush: 'sync' }
      )

      const sessionEnded = (): boolean => signedInThisPage && !isLoggedIn.value

      function introductionOwed(): boolean {
        const { scope } = introductionStore
        return scope !== null && !introductionStore.hasResponded(scope)
      }
      const offerEligible = (): boolean =>
        agentPanelStore.enabled &&
        isAuthInitialized.value &&
        !sessionEnded() &&
        !introductionStore.isContinuingSignIn &&
        introductionOwed() &&
        !consentStore.isChecking &&
        !consentStore.accepted
      const offerIneligibility = (): AgentConsentOfferExit | null =>
        consentStore.isChecking
          ? 'consent_unresolved'
          : consentStore.accepted
            ? 'consent_already_accepted'
            : null

      let autoShowInFlight = false

      function finishAutomaticOffer(offeredIdentity: string | null): void {
        autoShowInFlight = false
        if (consentStore.identity !== offeredIdentity) loadConsentIfEligible()
        else if (offerHeld.value && screenIsClear.value) loadConsentIfEligible()
      }

      const offerConsentUnprompted = (): void => {
        if (autoShowInFlight) {
          reportOfferExit('offer_in_flight', 'offer')
          return
        }
        if (!offerEligible()) {
          const ineligible = offerIneligibility()
          if (ineligible) reportOfferExit(ineligible, 'offer')
          if (consentStore.accepted) dropHold()
          return
        }
        const { scope } = introductionStore
        if (scope && consentCardSeenIn.has(scope)) {
          reportOfferExit('card_already_seen', 'offer')
          dropHold()
          return
        }
        const held = screenHolder()
        if (held) {
          holdOffer(held)
          return
        }

        const offeredIdentity = consentStore.identity
        autoShowInFlight = true
        dropHold()
        agentPanelStore.suppressRestoredOpen()
        let shownOverClosedPanel = false
        let cardShown = false
        void withConsent(
          'first_load',
          () => {
            if (!agentPanelStore.enabled || agentPanelStore.isOpen) return
            if (automaticActivationVisitsComplete() && !shownOverClosedPanel)
              return
            agentPanelStore.open('automatic_consent')
          },
          {
            canShow: () => {
              // The panel can be closed while this offer waits on consent.
              // Later passes are retries of a card the user already saw.
              if (!cardShown && startupOfferAnswered()) {
                reportOfferExit('activation_window_complete', 'offer')
                return false
              }
              const held = screenHolder()
              if (held) holdOffer(held)
              const showing =
                held === null && agentPanelStore.enabled && !sessionEnded()
              if (showing) {
                cardShown = true
                shownOverClosedPanel = !agentPanelStore.isOpen
              }
              return showing
            }
          }
        ).finally(() => finishAutomaticOffer(offeredIdentity))
      }

      function hostDeclinedStartup(): boolean {
        if (hostAllowsAgentAutoOpen()) return false
        reportOfferExit('host_declined', 'startup')
        dropHold()
        return true
      }

      function prepareStartupPanel(): boolean {
        if (!introductionOwed()) {
          dropHold()
          return false
        }
        if (!launchInActivationWindow || startupOfferAnswered()) {
          reportOfferExit('activation_window_complete', 'startup')
          dropHold()
          return false
        }
        if (!introductionStore.canRecordResponse()) {
          withholdOffer('storage_unavailable')
          dropHold()
          return false
        }
        if (deferringFirstSession()) {
          withholdOffer('first_session_deferred')
          dropHold()
          return false
        }
        return true
      }

      const offerWhenStartupDecided = (): void => {
        whenStartupDecided()
          .then((decided) => {
            if (!decided) {
              if (offerEligible()) withholdOffer('boot_undecided')
              else {
                const ineligible = offerIneligibility()
                if (ineligible) reportOfferExit(ineligible, 'startup')
              }
              return
            }
            if (hostDeclinedStartup() || !prepareStartupPanel()) return
            offerConsentUnprompted()
          })
          .catch((error: unknown) => {
            reportOfferExit('startup_probe_failed', 'startup')
            reportError(error, {
              surface: 'agent',
              errorType: 'agent_consent_auto_offer_failure'
            })
          })
      }

      let activationPending = false
      let activationOffered = false
      const openWhenStartupDecided = (): void => {
        if (!agentPanelStore.enabled || activationPending || activationOffered)
          return
        activationPending = true
        whenStartupDecided()
          .then((decided) => {
            if (decided && agentPanelStore.enabled) {
              activationOffered = true
              if (deferringFirstSession()) return
              if (!hostAllowsAgentAutoOpen()) return
              if (claimAutomaticActivationVisit() && !agentPanelStore.isOpen)
                agentPanelStore.open('activation')
            }
          })
          .catch((error: unknown) => {
            reportError(error, {
              surface: 'agent',
              errorType: 'agent_panel_activation_failure'
            })
          })
          .finally(() => {
            activationPending = false
          })
      }

      let resumingAccept = false
      let pendingAcceptChecked = false
      let pendingAcceptAccount: string | undefined
      function resumePendingAccept(): boolean {
        if (pendingAcceptChecked) return false
        if (!isLoggedIn.value) {
          pendingAcceptChecked = true
          clearPendingSignInAccept()
          return false
        }
        const accountId = resolvedUserInfo.value?.id
        pendingAcceptAccount ??= accountId
        if (!accountId || workspaceStore.isSwitching)
          return hasPendingSignInAccept()
        pendingAcceptChecked = true
        const pending = takePendingSignInAccept()
        if (pending === null || accountId !== pendingAcceptAccount) return false
        resumingAccept = true
        void resumeAcceptAfterReload(pending).finally(() => {
          resumingAccept = false
          loadConsentIfEligible()
        })
        return true
      }

      const loadConsentIfEligible = (): void => {
        if (!isAuthInitialized.value) return
        if (resumingAccept || resumePendingAccept()) return
        if (!agentPanelStore.enabled) return
        if (!isLoggedIn.value) {
          if (!sessionEnded()) offerWhenStartupDecided()
          return
        }
        if (!resolvedUserInfo.value) return
        const identity = consentStore.identity
        void consentStore
          .load()
          .then((isAccepted) => {
            if (identity !== consentStore.identity) return
            if (isAccepted) {
              reportOfferExit('consent_already_accepted', 'load')
              dropHold()
            } else offerWhenStartupDecided()
          })
          .catch((error: unknown) => {
            reportOfferExit('consent_read_failed', 'load')
            reportError(error, {
              surface: 'agent',
              errorType: 'agent_consent_setting_load_failure',
              tags: agentConsentErrorTags(error)
            })
          })
      }
      watch(
        [
          () => resolvedUserInfo.value?.id,
          () => consentStore.identity,
          () => isAuthInitialized.value
        ],
        loadConsentIfEligible
      )

      whenever(
        () => offerHeld.value && screenIsClear.value,
        () => {
          loadConsentIfEligible()
        }
      )
      setupFlagGate(loadConsentIfEligible, openWhenStartupDecided)
    }
  })
  registered = true
}

function setupFlagGate(
  loadConsentIfEligible: () => void,
  openWhenStartupDecided: () => void
): void {
  const agentPanelStore = useAgentPanelStore()
  const devForcedOn =
    import.meta.env.MODE === 'development' &&
    import.meta.env.VITE_AGENT_STANDALONE === 'true'

  watch(
    () =>
      [
        devForcedOn || agentPanelStore.comfyAgent?.state === 'ready',
        agentPanelStore.comfyAgent
      ] as const,
    ([enabled]) => {
      agentPanelStore.enabled = enabled
      loadConsentIfEligible()
      openWhenStartupDecided()
      if (!enabled) useCanvasStore().stopNodePicking()
    },
    { immediate: true }
  )
  watch(
    () => devForcedOn || agentPanelStore.flagsSettled,
    (settled) => {
      agentPanelStore.gateSettled = settled
    },
    { immediate: true }
  )
}

const FIRST_SESSION_DEFERRED_STORAGE_KEY =
  'Comfy.AgentPanel.firstSessionDeferred'

function localFirstSessionDeferralScope(accountId?: string): string {
  if (safeLocalStorage.backend !== 'localStorage') return accountId ?? 'default'
  return safeLocalStorage.getItem('Comfy.userId') ?? accountId ?? 'default'
}

function firstSessionDeferralKey(scope: string): string {
  return `${FIRST_SESSION_DEFERRED_STORAGE_KEY}.${scope}`
}

function claimFirstSessionDeferral(scope: string): boolean {
  if (firstSessionDeferralClaimed(scope)) return false
  return (
    safeLocalStorage.setItem(firstSessionDeferralKey(scope), 'true') === 'ok'
  )
}

function firstSessionDeferralClaimed(scope: string): boolean {
  if (safeLocalStorage.backend !== 'localStorage') return true
  const stored = safeLocalStorage.read(firstSessionDeferralKey(scope))
  return !stored.ok || stored.value !== null
}
