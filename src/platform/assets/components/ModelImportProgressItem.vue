<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Loader from '@/components/loader/Loader.vue'
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import type { TaskId } from '@/platform/tasks/services/taskService'
import type { AssetDownload } from '@/platform/assets/stores/assetDownloadStore'
import { isDownloadCancelled } from '@/platform/assets/stores/assetDownloadStore'
import { cn } from '@comfyorg/tailwind-utils'

const { job, isCancelling = false } = defineProps<{
  job: AssetDownload
  isCancelling?: boolean
}>()
const emit = defineEmits<{ cancel: [taskId: TaskId] }>()

const { t } = useI18n()

const progressPercent = computed(() => Math.round(job.progress * 100))
const isCompleted = computed(() => job.status === 'completed')
const isFailed = computed(() => job.status === 'failed')
const isRunning = computed(() => job.status === 'running')
const isPending = computed(() => job.status === 'created')
const isCancelled = computed(() => isDownloadCancelled(job.status))
const isBuildModel = computed(() => job.source === 'build')
const runningLabel = computed(() => {
  const step = job.buildStep
  if (!step) return `${progressPercent.value}%`
  if (step.kind === 'deploying') return t('progressToast.deploying')
  if (step.step === undefined || step.of === undefined)
    return t('progressToast.building')
  return t('progressToast.buildingStep', { step: step.step, of: step.of })
})
</script>

<template>
  <div
    class="flex items-center justify-between rounded-lg bg-secondary px-4 py-3"
  >
    <div :class="cn('min-w-0 flex-1', isCompleted && 'opacity-50')">
      <span class="block truncate text-sm">{{ job.assetName }}</span>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <template v-if="isFailed">
        <i class="icon-[lucide--circle-alert] text-destructive" />
        <Badge variant="label" severity="danger">
          {{ t('progressToast.failed') }}
        </Badge>
      </template>

      <template v-else-if="isCompleted">
        <Badge variant="label" severity="contrast">
          {{
            isBuildModel
              ? t('progressToast.ready')
              : t('progressToast.finished')
          }}
        </Badge>
      </template>

      <template v-else-if="isCancelled">
        <Badge variant="label" severity="secondary">
          {{ t('electronFileDownload.cancelled') }}
        </Badge>
      </template>

      <template v-else-if="isRunning">
        <Loader size="sm" class="text-foreground" />
        <span class="text-xs">{{ runningLabel }}</span>
      </template>

      <template v-else-if="isPending">
        <span class="text-xs text-muted-foreground">
          {{ t('progressToast.pending') }}
        </span>
      </template>

      <Button
        v-if="(isRunning || isPending) && !isBuildModel"
        variant="muted-textonly"
        size="sm"
        :aria-disabled="isCancelling || undefined"
        class="aria-disabled:cursor-not-allowed aria-disabled:opacity-50 aria-disabled:hover:bg-transparent"
        @click="!isCancelling && emit('cancel', job.taskId)"
      >
        {{ t('electronFileDownload.cancel') }}
      </Button>
    </div>
  </div>
</template>
