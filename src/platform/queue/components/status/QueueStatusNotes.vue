<template>
  <QueueStatusNote
    v-if="recovery?.kind === 'restored'"
    class="mb-2 shrink-0"
    icon-class="icon-[lucide--rotate-ccw] text-muted-foreground"
    :title="t('queueStatus.restoredTitle')"
    :body="
      t('queueStatus.restoredBody', { count: recovery.count }, recovery.count)
    "
  >
    <template v-if="!added" #actions>
      <Button
        variant="secondary"
        size="sm"
        class="gap-1.5"
        data-testid="queue-status-resume"
        @click="emit('resume')"
      >
        <i class="icon-[lucide--play] size-3.5" aria-hidden />
        {{ t('queueStatus.resumeQueue') }}
      </Button>
    </template>
  </QueueStatusNote>
  <QueueStatusNote
    v-else-if="recovery?.kind === 'offered'"
    class="mb-2 shrink-0"
    icon-class="icon-[lucide--rotate-ccw] text-muted-foreground"
    :title="
      t('queueStatus.offerTitle', { count: recovery.count }, recovery.count)
    "
    :body="t('queueStatus.offerBody', recovery.count)"
  >
    <template #actions>
      <Button
        variant="inverted"
        size="sm"
        data-testid="queue-status-recover"
        @click="emit('recover')"
      >
        {{ t('queueStatus.recoverQueue') }}
      </Button>
      <Button
        variant="muted-textonly"
        size="sm"
        class="hover:text-foreground"
        data-testid="queue-status-discard"
        @click="emit('discard')"
      >
        {{ t('queueStatus.discardQueue') }}
      </Button>
    </template>
  </QueueStatusNote>
  <QueueStatusNote
    v-for="run in notPutBack"
    :key="run.id"
    class="mb-2 shrink-0"
    icon-class="icon-[lucide--triangle-alert] text-warning"
    :title="t('queueStatus.notPutBackTitle', { title: run.title })"
    :body="t('queueStatus.notPutBackBody')"
    :dismiss-label="t('queueStatus.dismissRun', { title: run.title })"
    @dismiss="emit('dismiss', run.id)"
  >
    <template #actions>
      <Button
        variant="secondary"
        size="sm"
        @click="emit('openWorkflow', run.id)"
      >
        {{ t('queueStatus.openWorkflowTooltip') }}
      </Button>
    </template>
  </QueueStatusNote>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

import QueueStatusNote from './QueueStatusNote.vue'
import type { QueueManagement, RunRow } from './queueStatusTypes'

const { recovery, notPutBack, added } = defineProps<{
  recovery?: QueueManagement['recovery']
  notPutBack: RunRow[]
  /** The queue bar offers Resume queue instead, next to the run just added. */
  added: boolean
}>()

const emit = defineEmits<{
  resume: []
  recover: []
  discard: []
  openWorkflow: [id: string]
  dismiss: [id: string]
}>()

const { t } = useI18n()
</script>
