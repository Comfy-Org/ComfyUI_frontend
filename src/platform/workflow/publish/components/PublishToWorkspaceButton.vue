<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child>
      <Button
        :variant="settings.variant === 'white' ? 'inverted' : 'secondary'"
        :size="settings.variant === 'icon' ? 'icon' : 'md'"
        :tooltip="settings.variant === 'icon' ? label : undefined"
        tooltip-side="bottom"
        :aria-label="label"
        :class="
          cn(
            'relative shrink-0 overflow-hidden',
            settings.variant !== 'icon' && 'px-2.5'
          )
        "
        data-testid="publish-to-workspace"
        :data-phase="phase"
        @click="onClick"
      >
        <span
          v-if="settings.variant === 'avatar' && phase !== 'ready'"
          class="grid size-5 place-items-center rounded-sm bg-primary text-[11px] font-semibold text-foreground uppercase"
          aria-hidden="true"
        >
          {{ workspaceInitial }}
        </span>
        <span
          v-else-if="settings.variant === 'avatar'"
          class="flex -space-x-1.5"
          aria-hidden="true"
        >
          <span
            v-for="initial in teammateInitials"
            :key="initial"
            class="grid size-5 place-items-center rounded-full border border-secondary bg-muted text-[10px] uppercase"
          >
            {{ initial }}
          </span>
        </span>
        <PublishButtonIcon
          v-else
          :phase
          :progress-style="settings.progress"
          :progress="store.view.progress"
          :icon-class="ICON_CLASS[settings.icon]"
        />
        <span v-if="settings.variant !== 'icon'">{{ label }}</span>
        <span
          v-if="phase === 'building' && settings.progress === 'bar'"
          class="absolute inset-x-0 bottom-0 h-0.5 bg-current/20"
          aria-hidden="true"
        >
          <span
            class="block h-full bg-current transition-[width] duration-300"
            :style="{ width: `${Math.round(store.view.progress * 100)}%` }"
          />
        </span>
      </Button>
    </PopoverTrigger>
    <PopoverContent
      v-if="panel !== 'none'"
      align="end"
      :side-offset="8"
      class="w-auto rounded-xl p-0 shadow-2xl"
    >
      <PublishReviewPanel
        v-if="panel === 'review'"
        :workspace="settings.workspaceName"
        :publish-label="labels.publish"
        @publish="startPublish"
        @cancel="open = false"
      />
      <PublishProgressPanel
        v-else-if="panel === 'progress'"
        :view="store.view"
        :style="settings.popover"
        :workspace="settings.workspaceName"
        :failed="phase === 'failed'"
        :invite-label="labels.invite"
        @invite="showInviteWhileBuilding = true"
        @retry="startPublish(store.run.shareLocally)"
      />
      <PublishInvitePanel
        v-else
        :workspace="settings.workspaceName"
        :building="phase === 'building'"
        :free-workspace="settings.freeWorkspace"
        :invites="store.run.invites"
        @send="store.sendInvites"
        @remove="store.removeInvite"
      />
    </PopoverContent>
  </PopoverRoot>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import { cn } from '@comfyorg/tailwind-utils'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { openDeployToComfyApiDialog } from '@/platform/workflow/deploy/composables/lazyDeployToComfyApiDialog'
import PublishButtonIcon from '@/platform/workflow/publish/components/PublishButtonIcon.vue'
import PublishInvitePanel from '@/platform/workflow/publish/components/PublishInvitePanel.vue'
import PublishProgressPanel from '@/platform/workflow/publish/components/PublishProgressPanel.vue'
import PublishReviewPanel from '@/platform/workflow/publish/components/PublishReviewPanel.vue'
import { ICON_CLASS } from '@/platform/workflow/publish/publishPrototype'
import { usePublishPrototypeStore } from '@/platform/workflow/publish/stores/publishPrototypeStore'

type Panel = 'none' | 'review' | 'progress' | 'invite'

const store = usePublishPrototypeStore()
const { t } = useI18n()
const { toastErrorHandler } = useErrorHandling()

const settings = computed(() => store.settings)
const phase = computed(() => store.phase)
const open = ref(false)
const showInviteWhileBuilding = ref(false)

watch(open, (isOpen) => {
  if (!isOpen) showInviteWhileBuilding.value = false
})

const labels = computed(() => ({
  publish: settings.value.idleLabel || t('publishPrototype.publish'),
  busy: settings.value.busyLabel || t('publishPrototype.gettingReady'),
  invite: settings.value.readyLabel || t('publishPrototype.inviteTeammates')
}))

const label = computed(() => {
  switch (phase.value) {
    case 'building':
      return settings.value.progress === 'percent' && !settings.value.busyLabel
        ? t('publishPrototype.gettingReadyPercent', {
            percent: Math.round(store.view.progress * 100)
          })
        : labels.value.busy
    case 'ready':
      return labels.value.invite
    case 'failed':
      return t('publishPrototype.failed')
    default:
      return labels.value.publish
  }
})

const panel = computed<Panel>(() => {
  if (phase.value === 'ready') return 'invite'
  if (phase.value === 'building' && showInviteWhileBuilding.value)
    return 'invite'
  if (phase.value === 'building' || phase.value === 'failed') return 'progress'
  return settings.value.handoff === 'review' ? 'review' : 'none'
})

const workspaceInitial = computed(
  () => settings.value.workspaceName.trim().charAt(0) || '?'
)

const teammateInitials = computed(() => {
  const fromInvites = store.run.invites.map((invite) => invite.email.charAt(0))
  return [workspaceInitial.value, ...fromInvites].slice(0, 3)
})

function startPublish(shareLocally: boolean) {
  showInviteWhileBuilding.value = false
  store.publish(shareLocally)
  open.value = settings.value.handoff !== 'platform'
}

function onClick() {
  if (phase.value !== 'idle') return
  if (settings.value.handoff === 'oneClick') {
    startPublish(false)
    return
  }
  if (settings.value.handoff === 'platform') {
    open.value = false
    openDeployToComfyApiDialog({ deploysInstallation: true }).catch(
      toastErrorHandler
    )
  }
}
</script>
