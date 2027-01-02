<template>
  <div data-part="queue-overlay-active" class="flex flex-col gap-3 p-2">
    <div class="flex flex-col gap-1">
      <div
        class="relative h-2 w-full overflow-hidden rounded-full border bg-background"
      >
        <ProgressFill
          :progress="totalPercent / 100"
          class="absolute inset-0 h-full rounded-full bg-primary"
        />
        <ProgressFill
          :progress="currentNodePercent / 100"
          data-testid="queue-progress-node-fill"
          class="absolute inset-0 h-full rounded-full bg-primary/30"
        />
      </div>
      <div class="flex items-start justify-end gap-4 text-[12px] leading-none">
        <div class="flex items-center gap-1 opacity-90">
          <i18n-t keypath="sideToolbar.queueProgressOverlay.total">
            <template #percent>
              <span class="font-bold tabular-nums">{{
                totalPercentFormatted
              }}</span>
            </template>
          </i18n-t>
        </div>
        <div class="flex items-center gap-1 text-muted-foreground">
          <span>{{ t('sideToolbar.queueProgressOverlay.currentNode') }}</span>
          <span class="inline-block max-w-40 truncate">{{
            currentNodeName
          }}</span>
          <span class="flex items-center gap-1 tabular-nums">
            <span>{{ currentNodePercentFormatted }}</span>
          </span>
        </div>
      </div>
    </div>

    <div :class="bottomRowClass">
      <div class="flex items-center gap-4 text-[12px] text-foreground">
        <div class="flex items-center gap-2">
          <span class="opacity-90">
            <span class="font-bold">{{ runningCount }}</span>
            <span class="ml-1">{{
              t('sideToolbar.queueProgressOverlay.running')
            }}</span>
          </span>
          <Button
            v-if="showInterruptAll"
            :tooltip="t('sideToolbar.queueProgressOverlay.cancelJobTooltip')"
            variant="destructive"
            size="icon"
            :aria-label="t('sideToolbar.queueProgressOverlay.interruptAll')"
            @click="$emit('interruptAll')"
          >
            <i class="icon-[lucide--x] block leading-none text-foreground" />
          </Button>
        </div>

        <div class="flex items-center gap-2">
          <span class="opacity-90">
            <span class="font-bold">{{ queuedCount }}</span>
            <span class="ml-1">{{
              t('sideToolbar.queueProgressOverlay.queuedSuffix')
            }}</span>
          </span>
          <Button
            v-if="queuedCount > 0 && canCancelQueue()"
            :tooltip="t('sideToolbar.queueProgressOverlay.clearQueueTooltip')"
            variant="destructive"
            size="icon"
            :aria-label="t('sideToolbar.queueProgressOverlay.clearQueued')"
            @click="$emit('clearQueued')"
          >
            <i
              class="icon-[lucide--list-x] block leading-none text-foreground"
            />
          </Button>
        </div>
      </div>

      <Button
        class="min-w-30 flex-1 px-2 py-0"
        variant="secondary"
        size="md"
        @click="$emit('viewAllJobs')"
      >
        {{ t('sideToolbar.queueProgressOverlay.viewAllJobs') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ProgressFill from '@/components/common/ProgressFill.vue'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

const {
  totalPercent,
  currentNodePercent,
  runningCount,
  canInterruptAll = undefined,
} = defineProps<{
  totalPercent: number
  currentNodePercent: number
  totalPercentFormatted: string
  currentNodePercentFormatted: string
  currentNodeName: string
  runningCount: number
  queuedCount: number
  canInterruptAll?: boolean
  bottomRowClass: string
}>()

defineEmits<{
  (e: 'interruptAll'): void
  (e: 'clearQueued'): void
  (e: 'viewAllJobs'): void
}>()

const { t } = useI18n()
const { canCancelQueue } = useProjectPermissions()
const showInterruptAll = computed(() =>
  typeof canInterruptAll === 'boolean'
    ? canInterruptAll
    : runningCount > 0 && canCancelQueue(),
)
</script>
