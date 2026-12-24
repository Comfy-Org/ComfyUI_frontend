<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Notice from '@comfyorg/design-system/notice/Notice'
import { computed } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { AGENT_COST_DOCS_URL } from '@/workbench/extensions/agent/agentDocs'

import { agentCostNoticeDismissedKey } from './agentCostNoticeDismissal'

const { isAuthInitialized, resolvedUserInfo } = useCurrentUser()
const dismissed = useSafeLocalStorage(
  () => agentCostNoticeDismissedKey(resolvedUserInfo.value?.id),
  false,
  { writeDefaults: false },
)

const visible = computed(() => isAuthInitialized.value && !dismissed.value)
</script>

<template>
  <Notice
    v-if="visible"
    band="info"
    dismissible
    :dismiss-label="$t('agent.dismiss')"
    :aria-label="$t('agent.agentCostNoticeLabel')"
    @dismiss="dismissed = true"
  >
    {{ $t('agent.agentCostNotice') }}
    <template #link>
      <Button
        variant="link"
        size="unset"
        as="a"
        :href="AGENT_COST_DOCS_URL"
        target="_blank"
        rel="noopener noreferrer"
        class="inline p-0 text-sm/5 font-normal text-foreground underline underline-offset-4"
      >
        {{ $t('g.learnMore') }}
      </Button>
    </template>
  </Notice>
</template>
