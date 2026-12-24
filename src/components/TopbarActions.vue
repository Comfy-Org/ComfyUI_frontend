<template>
  <div
    v-if="isIntegratedTabBar"
    data-testid="integrated-tab-bar-actions"
    :data-agent-gate-settled="agentPanelStore.gateSettled || undefined"
    :data-agent-flags-settled="agentPanelStore.flagsSettled || undefined"
    class="ml-auto flex shrink-0 items-center gap-2 px-2"
  >
    <TopbarBadges />
    <TopbarSubscribeButton />
    <div
      v-if="topbarBadgeStore.badges.length"
      data-testid="environment-badge-separator"
      class="h-5 w-px shrink-0 bg-border/50"
    />
    <Button
      v-if="isCloud || isNightly"
      :tooltip="$t('actionbar.feedbackTooltip')"
      variant="muted-textonly"
      size="icon"
      class="size-6 shrink-0 rounded-sm p-0"
      :aria-label="$t('actionbar.feedback')"
      @click="openFeedback"
    >
      <i class="icon-[lucide--megaphone]" />
    </Button>
    <CurrentUserButton v-if="showCurrentUser" compact class="shrink-0 p-1" />
    <LoginButton v-else-if="showLoginButton" class="p-1" />
    <OutsideAssistantButton v-if="isPrototype" />
    <template v-if="showAgentEntry">
      <div
        data-testid="agent-entry-separator"
        class="h-5 w-px shrink-0 bg-border/50"
      />
      <AgentEntryButton
        :active="agentPanelStore.isVisible"
        :inviting="!isPrototype && !agentPanelStore.hasEverOpened"
        :comfy-agent="comfyAgentNotReady"
        @click="onAgentEntryClick"
      />
    </template>
  </div>
  <div v-else class="ml-auto flex h-full shrink-0 items-center">
    <TopbarBadges />
    <TopbarSubscribeButton />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useTelemetry } from '@comfyorg/telemetry'
import { computed, defineAsyncComponent, ref } from 'vue'

import AgentEntryButton from '@/components/topbar/AgentEntryButton.vue'
import TopbarBadges from '@/components/topbar/TopbarBadges.vue'
import { useAppMode } from '@/composables/useAppMode'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import CurrentUserButton from '@/platform/account/components/CurrentUserButton.vue'
import LoginButton from '@/platform/auth/components/LoginButton.vue'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import TopbarSubscribeButton from '@/platform/billing/components/TopbarSubscribeButton.vue'
import { isCloud, isNightly } from '@/platform/distribution/types'
import { useSettingStore } from '@/platform/settings/settingStore'
import { openFeedbackDialog } from '@/platform/support/feedbackDialog'
import { isPrototypeFrame } from '@/prototypes/des1417/protoMode'
import { api } from '@/scripts/api'
import { useTopbarBadgeStore } from '@/stores/topbarBadgeStore'
import { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

const isPrototype = isPrototypeFrame()
const OutsideAssistantButton = defineAsyncComponent(
  () => import('@/prototypes/des1417/frame/OutsideAssistantButton.vue'),
)

const settingStore = useSettingStore()
const agentPanelStore = useAgentPanelStore()
const topbarBadgeStore = useTopbarBadgeStore()
const { withConsent, isChecking } = useAgentConsent()
const isOpeningAgent = ref(false)
const { isLoggedIn } = useCurrentUser()
const { flags } = useFeatureFlags()
const { isBuilderMode } = useAppMode()

const isIntegratedTabBar = computed(
  () => settingStore.get('Comfy.UI.TabBarLayout') !== 'Legacy',
)
const isSignedIn = computed(() => isCloud || isLoggedIn.value)
const isProfileInTopbar = computed(
  () => !isPrototype && (!flags.billingNewUxEnabled || isBuilderMode.value),
)
const showCurrentUser = computed(
  () => isSignedIn.value && isProfileInTopbar.value,
)
const showLoginButton = computed(
  () =>
    !isSignedIn.value &&
    isProfileInTopbar.value &&
    api.serverFeatureFlagsSettled.value,
)
const comfyAgentNotReady = computed(() =>
  agentPanelStore.enabled ||
  agentPanelStore.onCustomDeployment ||
  agentPanelStore.comfyAgent?.state === 'ready'
    ? undefined
    : agentPanelStore.comfyAgent,
)
const showAgentEntry = computed(
  () =>
    (isPrototype ||
      agentPanelStore.enabled ||
      comfyAgentNotReady.value !== undefined) &&
    !(agentPanelStore.isVisible && isChecking.value),
)

function openFeedback() {
  openFeedbackDialog('topbar')
}

async function onAgentEntryClick(): Promise<void> {
  if (isPrototype) return
  if (isOpeningAgent.value || comfyAgentNotReady.value) return
  isOpeningAgent.value = true

  try {
    if (agentPanelStore.isVisible) {
      useTelemetry()?.trackAgentEntryButtonClicked({
        resulting_state: 'closed',
      })
      agentPanelStore.toggle()
      return
    }

    await withConsent('button_click', () => {
      if (!agentPanelStore.enabled) return
      useTelemetry()?.trackAgentEntryButtonClicked({
        resulting_state: 'opened',
      })
      agentPanelStore.open()
    })
  } finally {
    isOpeningAgent.value = false
  }
}
</script>
