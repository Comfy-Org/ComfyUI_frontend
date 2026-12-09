import { useEventListener } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { useTelemetry } from '@comfyorg/telemetry'
import { isCloud } from '@/platform/distribution/types'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import {
  requiresHostProactiveGreetingAdmission,
  supportsHostProactiveGreeting
} from '@/platform/telemetry/hostProactiveGreeting'
import { enrollHostProactiveGreeting } from '@/platform/telemetry/providers/host/HostTelemetrySink'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useDialogStore } from '@/stores/dialogStore'

import type OnboardingCoach from '@/workbench/extensions/agent/components/agent/OnboardingCoach.vue'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { AgentGreetingAssignment } from '@/workbench/extensions/agent/types/proactiveGreeting'
import { resolveProactiveGreetingCopyLocale } from '@/workbench/extensions/agent/utils/proactiveGreetingCopy'

import {
  adoptSharedOnboardingFlag,
  hasSeenCoach,
  resetCoach,
  scopedOnboardingKey,
  trackCoachDeferral
} from './useOnboarding'
import type { CoachStep } from './useOnboarding'
import { useProactiveGreeting } from './useProactiveGreeting'

type ProactiveGreetingOptions = Parameters<typeof useProactiveGreeting>[0]

interface AgentOnboardingPresentationOptions {
  consentAccepted: () => boolean
  userId: () => string | undefined
  /** App Mode hides the panel chrome the coach points at, so it defers. */
  linearMode: () => boolean
  /** The mounted coach, when the view currently renders one. */
  coach: () => InstanceType<typeof OnboardingCoach> | null | undefined
  proactiveAssignment: () => AgentGreetingAssignment | undefined
  getUsageStatus: ProactiveGreetingOptions['getUsageStatus']
}

/**
 * Owns the Agent panel's first-use presentation: the scoped onboarding coach
 * (its key, deferral, steps and restart) and the proactive greeting with the
 * canvas observation it is chosen from. Consent, auth and funds sequencing
 * stay with submission; this module only reports whether the coach is
 * deferred and exposes the greeting's existing outcomes.
 */
export function useAgentOnboardingPresentation({
  consentAccepted,
  userId,
  linearMode,
  coach,
  proactiveAssignment,
  getUsageStatus
}: AgentOnboardingPresentationOptions) {
  const { t, locale, te } = useI18n()
  const workspaceStore = useTeamWorkspaceStore()
  const dialogStore = useDialogStore()
  const agentPanelStore = useAgentPanelStore()
  const workflowStore = useWorkflowStore()
  const { activeTour } = storeToRefs(useOnboardingTourStore())

  const onboardingKey = computed(() =>
    scopedOnboardingKey(userId(), workspaceStore.activeWorkspaceId)
  )
  watch(
    onboardingKey,
    (key) => {
      // Only carry the pre-consent, device-wide flag into a scope that had
      // already accepted consent when it loaded. A newly consenting scope has
      // not seen this scoped tour yet and should receive it once.
      if (key && consentAccepted()) adoptSharedOnboardingFlag(key)
    },
    { immediate: true }
  )
  const coachDeferredBy = computed(() =>
    linearMode()
      ? 'app_mode'
      : activeTour.value !== null
        ? 'tour_active'
        : dialogStore.dialogStack.length > 0
          ? 'dialog_open'
          : null
  )
  watch(
    [consentAccepted, onboardingKey, coachDeferredBy],
    ([accepted, key, reason]) => {
      if (accepted && key && !hasSeenCoach(key)) trackCoachDeferral(key, reason)
    },
    { immediate: true }
  )

  function restartCoach(): void {
    // Take-the-tour stays clickable while the coach is deferred by App Mode, and
    // there is no instance to hand the transition to. Clearing the persisted flag
    // makes the replay wait for the mount instead of being dropped.
    const mounted = coach()
    if (mounted) mounted.restart()
    else if (onboardingKey.value) resetCoach(onboardingKey.value)
  }

  const coachSteps = computed<CoachStep[]>(() => [
    {
      card: 'intro',
      target: '#agent-panel-root',
      placement: 'left-center',
      title: t('agent.coachTitle'),
      body: t('agent.coachBody')
    },
    {
      card: 'workflow',
      target: '#agent-composer',
      placement: 'left-end',
      title: t('agent.coachWorkflowTitle'),
      body: t('agent.coachWorkflowBody')
    },
    {
      card: 'history',
      target: '#agent-chat-history',
      placement: 'left-start',
      tooltip: t('agent.showChatHistory'),
      title: t('agent.coachHistoryTitle'),
      body: t('agent.coachHistoryBody')
    }
  ])

  // The active state can be absent while a tab loads; keep the read defensive.
  function hasNodes(
    state: { nodes?: readonly unknown[] } | null | undefined
  ): boolean {
    return (state?.nodes?.length ?? 0) > 0
  }
  const greetingCanvasHasNodes = ref(false)
  function refreshGreetingCanvas(): void {
    greetingCanvasHasNodes.value = hasNodes(
      workflowStore.activeWorkflow?.activeState
    )
  }
  watch(() => workflowStore.activeWorkflow, refreshGreetingCanvas, {
    immediate: true
  })
  useEventListener(
    api,
    'graphChanged',
    (event: CustomEvent<ComfyWorkflowJSON>) => {
      greetingCanvasHasNodes.value = hasNodes(event.detail)
    }
  )
  const proactive = useProactiveGreeting({
    assignment: () =>
      !requiresHostProactiveGreetingAdmission() ||
      supportsHostProactiveGreeting()
        ? proactiveAssignment()
        : undefined,
    identity: () => ({
      userId: userId() ?? null,
      workspaceId: workspaceStore.activeWorkspaceId ?? null
    }),
    requireLocalInstallation: !isCloud,
    active: () =>
      agentPanelStore.isOpen && agentPanelStore.view.screen === 'chat',
    canvas: () => (greetingCanvasHasNodes.value ? 'workflow' : 'empty'),
    copyLocale: (greeting) =>
      resolveProactiveGreetingCopyLocale(greeting.variant, locale.value, te),
    getUsageStatus,
    onEnrolled: (metadata, signal) =>
      requiresHostProactiveGreetingAdmission()
        ? enrollHostProactiveGreeting(metadata, signal)
        : (useTelemetry()?.trackProactiveGreetingEnrolled(metadata, signal) ??
          false)
  })

  return {
    onboardingKey,
    coachDeferredBy,
    coachSteps,
    restartCoach,
    proactive
  }
}
