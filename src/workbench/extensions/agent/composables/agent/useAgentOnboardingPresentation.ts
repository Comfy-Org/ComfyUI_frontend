import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { useTelemetry } from '@comfyorg/telemetry'
import { useEventListener } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { isCloud } from '@/platform/distribution/types'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import {
  requiresHostProactiveGreetingAdmission,
  supportsHostProactiveGreeting,
} from '@/platform/telemetry/hostProactiveGreeting'
import { enrollHostProactiveGreeting } from '@/platform/telemetry/providers/host/HostTelemetrySink'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  adoptUserScopedAgentFlags,
  legacyUserScopedOnboardedKey,
} from '@/platform/workflow/persistence/base/storageIO'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useDialogStore } from '@/stores/dialogStore'
import type OnboardingCoach from '@/workbench/extensions/agent/components/agent/OnboardingCoach.vue'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type { AgentGreetingAssignment } from '@/workbench/extensions/agent/types/proactiveGreeting'
import { agentStorageScope } from '@/workbench/extensions/agent/utils/agentStorageScope'
import { resolveProactiveGreetingCopyLocale } from '@/workbench/extensions/agent/utils/proactiveGreetingCopy'

import {
  adoptLegacyOnboardedScope,
  hasSeenCoach,
  resetCoach,
  scopedOnboardingKey,
  trackCoachDeferral,
} from './useOnboarding'
import type { CoachStep } from './useOnboarding'
import { useProactiveGreeting } from './useProactiveGreeting'

type ProactiveGreetingOptions = Parameters<typeof useProactiveGreeting>[0]

interface AgentOnboardingPresentationOptions {
  consentAccepted: () => boolean
  userId: () => string | undefined
  linearMode: () => boolean
  coach: () => InstanceType<typeof OnboardingCoach> | null | undefined
  proactiveAssignment: () => AgentGreetingAssignment | undefined
  greetingVisible: () => boolean
  getUsageStatus: ProactiveGreetingOptions['getUsageStatus']
}

/** Owns the Agent panel onboarding coach and proactive greeting. */
export function useAgentOnboardingPresentation({
  consentAccepted,
  userId,
  linearMode,
  coach,
  proactiveAssignment,
  greetingVisible,
  getUsageStatus,
}: AgentOnboardingPresentationOptions) {
  const { t, locale, te } = useI18n()
  const workspaceStore = useTeamWorkspaceStore()
  const dialogStore = useDialogStore()
  const agentPanelStore = useAgentPanelStore()
  const workflowStore = useWorkflowStore()
  const { activeTour } = storeToRefs(useOnboardingTourStore())

  const onboardingKey = computed(() =>
    scopedOnboardingKey(userId(), workspaceStore.activeWorkspaceId),
  )
  watch(
    onboardingKey,
    (key) => {
      const user = userId()
      const workspaceId = workspaceStore.activeWorkspaceId
      if (!key || !user || !workspaceId) return
      adoptUserScopedAgentFlags(user, workspaceId, agentStorageScope())
      adoptLegacyOnboardedScope(
        legacyUserScopedOnboardedKey(user, workspaceId),
        key,
      )
    },
    { immediate: true },
  )
  const coachDeferredBy = computed(() =>
    linearMode()
      ? 'app_mode'
      : activeTour.value !== null
        ? 'tour_active'
        : dialogStore.dialogStack.length > 0
          ? 'dialog_open'
          : null,
  )
  watch(
    [consentAccepted, onboardingKey, coachDeferredBy],
    ([accepted, key, reason]) => {
      if (accepted && key && !hasSeenCoach(key)) trackCoachDeferral(key, reason)
    },
    { immediate: true },
  )

  function restartCoach(): void {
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
      body: t('agent.coachBody'),
    },
    {
      card: 'workflow',
      target: '#agent-composer',
      placement: 'left-end',
      title: t('agent.coachWorkflowTitle'),
      body: t('agent.coachWorkflowBody'),
    },
    {
      card: 'history',
      target: '#agent-chat-history',
      placement: 'left-start',
      tooltip: t('agent.showChatHistory'),
      title: t('agent.coachHistoryTitle'),
      body: t('agent.coachHistoryBody'),
    },
  ])

  function hasNodes(
    state: { nodes?: readonly unknown[] } | null | undefined,
  ): boolean {
    return (state?.nodes?.length ?? 0) > 0
  }
  const greetingCanvasHasNodes = ref(false)
  function refreshGreetingCanvas(): void {
    greetingCanvasHasNodes.value = hasNodes(
      workflowStore.activeWorkflow?.activeState,
    )
  }
  watch(() => workflowStore.activeWorkflow, refreshGreetingCanvas, {
    immediate: true,
  })
  useEventListener(
    api,
    'graphChanged',
    (event: CustomEvent<ComfyWorkflowJSON>) => {
      greetingCanvasHasNodes.value = hasNodes(event.detail)
    },
  )
  const proactive = useProactiveGreeting({
    assignment: () =>
      !requiresHostProactiveGreetingAdmission() ||
      supportsHostProactiveGreeting()
        ? proactiveAssignment()
        : undefined,
    identity: () => ({
      userId: userId() ?? null,
      workspaceId: workspaceStore.activeWorkspaceId ?? null,
    }),
    requireLocalInstallation: !isCloud,
    active: () =>
      agentPanelStore.isOpen && agentPanelStore.view.screen === 'chat',
    visible: greetingVisible,
    canvas: () => (greetingCanvasHasNodes.value ? 'workflow' : 'empty'),
    copyLocale: (greeting) =>
      resolveProactiveGreetingCopyLocale(greeting.variant, locale.value, te),
    getUsageStatus,
    onEnrolled: (metadata, signal) =>
      requiresHostProactiveGreetingAdmission()
        ? enrollHostProactiveGreeting(metadata, signal)
        : (useTelemetry()?.trackProactiveGreetingEnrolled(metadata, signal) ??
          false),
  })

  return {
    onboardingKey,
    coachDeferredBy,
    coachSteps,
    restartCoach,
    proactive,
  }
}
