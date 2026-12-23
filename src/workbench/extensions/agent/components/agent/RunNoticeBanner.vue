<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'

import { useSafeLocalStorage } from '@/platform/storage/useSafeStorage'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'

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
  () => StorageKeys.agentRunNoticeDismissed(getAccountStorageScope()),
  false,
  { writeDefaults: false, listenToStorageChanges: false },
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
        icon: 'icon-[lucide--arrow-up-right]',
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
  <div
    v-if="visible"
    role="note"
    :data-testid="context ? `agent-run-notice-${context}` : undefined"
    :aria-live="liveness"
    class="relative flex items-start gap-2 overflow-hidden rounded-lg bg-background p-4 ring-1 ring-border/50 before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-muted"
  >
    <i
      aria-hidden="true"
      class="icon-[heroicons--information-circle-20-solid] size-5 text-muted-foreground"
    />
    <p class="my-0 min-w-0 flex-1 text-sm">
      <template v-if="context">
        {{ $t(contextMessages[context]) }}
        <RunNoticeAction
          v-if="contextAction"
          v-bind="contextAction"
          @run="contextAction.run"
        />
      </template>
      <template v-else>
        {{ $t(defaultNotice) }}
      </template>
    </p>
    <Button
      v-if="!context"
      type="button"
      variant="muted-textonly"
      size="icon-sm"
      :aria-label="$t('agent.dismiss')"
      class="shrink-0"
      @click="dismissed = true"
    >
      <i aria-hidden="true" class="icon-[lucide--x] size-5" />
    </Button>
  </div>
</template>
