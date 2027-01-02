<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Notice from '@comfyorg/design-system/notice/Notice'
import type { AgentFreeUseNoticeMetadata } from '@comfyorg/telemetry/types'
import { computed, watch } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { AGENT_COST_DOCS_URL } from '@/workbench/extensions/agent/agentDocs'
import { agentStorageScope } from '@/workbench/extensions/agent/utils/agentStorageScope'

const emit = defineEmits<{ notice: [metadata: AgentFreeUseNoticeMetadata] }>()
const placement = 'near-composer' as const

const { isAuthInitialized } = useCurrentUser()
const dismissed = useSafeLocalStorage(
  () => StorageKeys.agentFreeUseNoticeDismissed(agentStorageScope()),
  false,
  { writeDefaults: false, listenToStorageChanges: false, flush: 'sync' },
)

const visible = computed(() => isAuthInitialized.value && !dismissed.value)

watch(
  visible,
  (onScreen) => {
    if (onScreen) emit('notice', { action: 'shown', placement })
  },
  { immediate: true },
)

function onDismiss(): void {
  dismissed.value = true
  emit('notice', { action: 'dismissed', placement })
}
</script>

<template>
  <Notice
    v-if="visible"
    band="info"
    dismissible
    :dismiss-label="$t('agent.dismiss')"
    :aria-label="$t('agent.freeUseNoticeLabel')"
    :data-placement="placement"
    @dismiss="onDismiss"
  >
    {{ $t('agent.firstChatFreeNotice') }}
    <template #link>
      <Button
        variant="link"
        size="unset"
        as="a"
        :href="AGENT_COST_DOCS_URL"
        target="_blank"
        rel="noopener noreferrer"
        class="inline p-0 text-sm/5 font-normal text-foreground underline underline-offset-4"
        @click="emit('notice', { action: 'learn_more_clicked', placement })"
      >
        {{ $t('g.learnMore') }}
      </Button>
    </template>
  </Notice>
</template>
