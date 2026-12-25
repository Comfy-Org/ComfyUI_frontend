<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Notice from '@comfyorg/design-system/notice/Notice'
import { watch } from 'vue'

import type { AgentPaywallRemediation } from '@/workbench/extensions/agent/services/agent/agentPaywallPresentation'

const { visible = false, remediation } = defineProps<{
  visible?: boolean
  remediation?: AgentPaywallRemediation
}>()

const emit = defineEmits<{
  action: [action: AgentPaywallRemediation]
  dismiss: []
  shown: []
}>()

watch(
  () => visible,
  (isVisible) => {
    if (isVisible) emit('shown')
  },
  { immediate: true },
)
</script>

<template>
  <Notice
    v-if="visible"
    band="warning"
    dismissible
    :dismiss-label="$t('agent.dismiss')"
    role="status"
    aria-live="polite"
    :aria-label="$t('agent.lowAllowanceNoticeLabel')"
    @dismiss="emit('dismiss')"
  >
    {{
      remediation === 'addCredits'
        ? $t('agent.lowAllowanceNotice')
        : $t('agent.lowAllowanceNoticeMember')
    }}
    <template v-if="remediation" #actions>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        @click="emit('action', remediation)"
      >
        {{
          $t(
            remediation === 'subscribe'
              ? 'agent.paywall.subscribe'
              : 'agent.paywall.addCredits',
          )
        }}
      </Button>
    </template>
  </Notice>
</template>
