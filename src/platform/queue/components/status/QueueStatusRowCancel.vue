<template>
  <TextTooltip :text="actionTooltip" side="left">
    <Button
      variant="muted-textonly"
      size="icon"
      class="shrink-0 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 hover:bg-background/80 hover:text-foreground focus-visible:opacity-100 pointer-coarse:opacity-100"
      :aria-label="actionLabel"
      :data-action="running ? 'stop' : 'remove'"
      data-testid="queue-status-row-cancel"
      @click="emit('cancel')"
    >
      <i v-if="running" class="icon-[lucide--square] size-3.5" aria-hidden />
      <i v-else class="icon-[lucide--x]" aria-hidden />
    </Button>
  </TextTooltip>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const { name, running } = defineProps<{ name: string; running: boolean }>()

const emit = defineEmits<{ cancel: [] }>()

const { t } = useI18n()

const actionTooltip = computed(() =>
  running
    ? t('queueStatus.stopRunTooltip')
    : t('queueStatus.removeFromQueueTooltip'),
)
const actionLabel = computed(() =>
  running
    ? t('queueStatus.stopRun', { title: name })
    : t('queueStatus.removeFromQueue', { title: name }),
)
</script>
