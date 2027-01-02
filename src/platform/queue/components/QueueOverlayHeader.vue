<template>
  <div
    data-part="queue-overlay-header"
    class="flex h-12 items-center gap-2 border-b px-2"
  >
    <div class="min-w-0 flex-1 px-2 text-[14px] font-normal">
      <span>{{ headerTitle }}</span>
    </div>
    <div
      v-if="canCancelQueue()"
      class="inline-flex h-6 items-center gap-2 text-[12px] leading-none"
    >
      <span :class="{ 'opacity-50': queuedCount === 0 }">{{
        t('sideToolbar.queueProgressOverlay.clearQueueTooltip')
      }}</span>
      <Button
        :tooltip="t('sideToolbar.queueProgressOverlay.clearAllJobsTooltip')"
        variant="destructive"
        size="icon"
        :aria-label="t('sideToolbar.queueProgressOverlay.clearQueued')"
        :disabled="queuedCount === 0"
        @click="$emit('clearQueued')"
      >
        <i class="icon-[lucide--list-x]" />
      </Button>
    </div>
    <JobHistoryActionsMenu @clear-history="$emit('clearHistory')" />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useI18n } from 'vue-i18n'

import JobHistoryActionsMenu from '@/platform/queue/components/JobHistoryActionsMenu.vue'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

defineProps<{
  headerTitle: string
  queuedCount: number
}>()

defineEmits<{
  (e: 'clearHistory'): void
  (e: 'clearQueued'): void
}>()

const { t } = useI18n()
const { canCancelQueue } = useProjectPermissions()
</script>
