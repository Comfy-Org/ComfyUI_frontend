<template>
  <div
    v-if="visible"
    class="@container"
    data-testid="billing-projects-owner-notice"
  >
    <div
      role="status"
      class="flex flex-col gap-3 rounded-xl border border-border bg-background p-4 @2xl:flex-row @2xl:items-center @2xl:gap-2"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <div class="flex items-center gap-2">
          <i
            class="icon-[lucide--info] text-muted-foreground"
            aria-hidden="true"
          />
          <span class="text-sm text-foreground">
            {{ $t('workspacePanel.billingTab.projectsOwnerNotice.title') }}
          </span>
        </div>
        <p class="m-0 pl-6 text-sm text-muted-foreground">
          {{ $t('workspacePanel.billingTab.projectsOwnerNotice.body') }}
        </p>
      </div>
      <div class="flex shrink-0 flex-wrap items-center gap-2 pl-6 @2xl:pl-0">
        <Button variant="textonly" size="lg" @click="dismiss">
          {{ $t('workspacePanel.billingTab.projectsOwnerNotice.dismiss') }}
        </Button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, watch } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { projectsOwnerNoticeDismissedKey } from '@/platform/billing/composables/projectsOwnerNoticeDismissal'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { narrowServerFact } from '@/platform/serverFacts/serverFact'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { useWorkspaceIdentity } from '@/platform/workspace/ports/workspaceIdentity'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackOwnerNoticeViewed } from '@/platform/workspace/projects/projectsTelemetry'

const authStore = useAuthStore()
const apiKeyAuthStore = useApiKeyAuthStore()
const workspaceStore = useWorkspaceIdentity()
const projectsStore = useProjectsStore()
const capabilities = useBillingCapabilities()

const actorId = computed(
  () => authStore.userId ?? apiKeyAuthStore.currentUser?.id
)

const dismissed = useSafeLocalStorage(
  () =>
    projectsOwnerNoticeDismissedKey(
      workspaceStore.activeWorkspaceId,
      actorId.value
    ),
  false,
  { writeDefaults: false }
)

const visible = computed(() =>
  narrowServerFact(
    capabilities.canViewProjectsOwnerNotice.value,
    !dismissed.value
  )
)

const trackedVisible = computed(() => visible.value && projectsStore.available)

watch(
  trackedVisible,
  (shown, wasShown) => {
    if (shown && !wasShown) trackOwnerNoticeViewed()
  },
  { immediate: true }
)

function dismiss(): void {
  dismissed.value = true
}
</script>
