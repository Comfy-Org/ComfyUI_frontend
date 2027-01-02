<script setup lang="ts">
import Notice from '@comfyorg/design-system/notice/Notice'
import { computed } from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { agentStorageScope } from '@/workbench/extensions/agent/utils/agentStorageScope'

import RunNoticeAction from './RunNoticeAction.vue'

const {
  expanded = false,
  workflowName,
  genericNoticeReady = false,
  hideIntro = false,
  context,
} = defineProps<{
  expanded?: boolean
  workflowName?: string
  genericNoticeReady?: boolean
  hideIntro?: boolean
  context?: 'mismatch' | 'unavailable' | 'emptyCanvas'
}>()

const emit = defineEmits<{ showTarget: []; newChat: [] }>()
const dismissed = useSafeLocalStorage(
  () => StorageKeys.agentRunNoticeDismissed(agentStorageScope()),
  false,
  { writeDefaults: false, listenToStorageChanges: false, flush: 'sync' },
)
const contextMessages = {
  mismatch: 'agent.viewingDifferentWorkflow',
  unavailable: 'agent.targetWorkflowUnavailable',
  emptyCanvas: 'agent.canvasIsEmptyAfterTurn',
} as const satisfies Record<NonNullable<typeof context>, string>
const defaultNotice = computed(() =>
  expanded ? 'agent.runNoticeExpanded' : 'agent.runNotice',
)
const canShowGenericNotice = computed(
  () => !context && !hideIntro && genericNoticeReady,
)

const visible = computed(
  () => Boolean(context) || (canShowGenericNotice.value && !dismissed.value),
)
const liveness = computed(() => (context ? 'polite' : undefined))
const contextAction = computed(() => {
  switch (context) {
    case 'mismatch':
      return {
        label: 'agent.showTarget',
        name: 'agent.showTargetWorkflow',
        workflowName,
        run: () => emit('showTarget'),
      }
    case 'unavailable':
      return {
        label: 'agent.newChat',
        name: 'agent.startNewChat',
        run: () => emit('newChat'),
      }
    default:
      return undefined
  }
})
</script>

<template>
  <Notice
    v-if="visible"
    band="muted"
    :dismissible="!context"
    :dismiss-label="$t('agent.dismiss')"
    :data-testid="context ? `agent-run-notice-${context}` : undefined"
    :aria-live="liveness"
    @dismiss="dismissed = true"
  >
    {{ context ? $t(contextMessages[context]) : $t(defaultNotice) }}
    <template v-if="contextAction" #actions>
      <RunNoticeAction v-bind="contextAction" @run="contextAction.run" />
    </template>
  </Notice>
</template>
