<template>
  <div class="flex shrink-0 items-center gap-1">
    <TextTooltip :text="t('queueStatus.openWorkflowTooltip')" side="top">
      <Button
        variant="muted-textonly"
        size="icon"
        class="hover:bg-background/80 hover:text-foreground"
        :aria-label="t('queueStatus.openWorkflow', { name })"
        data-testid="queue-status-row-open-workflow"
        @click="emit('openWorkflow')"
      >
        <i class="icon-[lucide--arrow-up-right]" aria-hidden />
      </Button>
    </TextTooltip>
    <TextTooltip :text="t('queue.held.dismiss')" side="left">
      <Button
        variant="muted-textonly"
        size="icon"
        class="hover:bg-background/80 hover:text-foreground"
        :aria-label="t('queueStatus.dismissRun', { title: name })"
        data-testid="queue-status-row-dismiss"
        @click="emit('dismiss')"
      >
        <i class="icon-[lucide--x]" aria-hidden />
      </Button>
    </TextTooltip>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { useI18n } from 'vue-i18n'

const { name } = defineProps<{ name: string }>()

const emit = defineEmits<{ openWorkflow: []; dismiss: [] }>()

const { t } = useI18n()
</script>
