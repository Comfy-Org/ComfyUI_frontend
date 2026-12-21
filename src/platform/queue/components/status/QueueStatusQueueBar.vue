<template>
  <div
    class="sticky top-0 z-1 flex h-8 items-center justify-between gap-2 bg-background pr-1 pl-3"
    data-testid="queue-status-queue-bar"
  >
    <span class="truncate text-xs/4 text-muted-foreground tabular-nums">
      {{
        t(paused ? 'queueStatus.pausedBadge' : 'queueStatus.waitingBadge', {
          count,
        })
      }}
    </span>
    <Button
      v-if="paused"
      variant="secondary"
      size="sm"
      class="gap-1.5"
      data-testid="queue-status-resume"
      @click="emit('resume')"
    >
      <i class="icon-[lucide--play] size-3.5" aria-hidden />
      {{ t('queueStatus.resumeQueue') }}
    </Button>
    <Button
      v-else
      :tooltip="t('queueStatus.pauseQueueTooltip')"
      variant="muted-textonly"
      size="sm"
      class="gap-1.5 hover:text-foreground"
      data-testid="queue-status-pause"
      @click="emit('pause')"
    >
      <i class="icon-[lucide--pause] size-3.5" aria-hidden />
      {{ t('queueStatus.pauseQueue') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

const { count, paused } = defineProps<{ count: number; paused: boolean }>()

const emit = defineEmits<{ pause: []; resume: [] }>()

const { t } = useI18n()
</script>
