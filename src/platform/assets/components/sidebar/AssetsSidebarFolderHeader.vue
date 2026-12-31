<template>
  <div class="flex w-full items-center justify-between gap-2">
    <div class="flex min-w-0 flex-1 items-center gap-2">
      <Button
        :tooltip="$t('sideToolbar.backToAssets')"
        tooltip-side="bottom"
        variant="textonly"
        size="icon"
        type="button"
        class="shrink-0"
        :aria-label="$t('sideToolbar.backToAssets')"
        @click="emit('back')"
      >
        <i class="icon-[lucide--arrow-left]" />
      </Button>
      <span class="shrink-0 font-bold"> {{ $t('assetBrowser.jobId') }}: </span>
      <span class="min-w-0 truncate text-sm">{{ jobId }}</span>
      <Button
        :tooltip="$t('g.copyJobId')"
        tooltip-side="bottom"
        variant="textonly"
        size="icon"
        type="button"
        class="shrink-0"
        :aria-label="$t('g.copyJobId')"
        @click="copyJobId"
      >
        <i class="icon-[lucide--copy]" />
      </Button>
    </div>
    <div class="shrink-0">
      <span>{{ formattedExecutionTime }}</span>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { formatDuration } from '@comfyorg/shared-frontend-utils/formatUtil'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'

const { jobId, executionTimeInSeconds } = defineProps<{
  jobId: string
  executionTimeInSeconds?: number
}>()

const emit = defineEmits<{
  back: []
}>()

const { t } = useI18n()
const toast = useToast()

const formattedExecutionTime = computed(() =>
  executionTimeInSeconds ? formatDuration(executionTimeInSeconds * 1000) : '',
)

async function copyJobId() {
  try {
    await navigator.clipboard.writeText(jobId)
    toast.success(t('mediaAsset.jobIdToast.copied'), {
      description: t('mediaAsset.jobIdToast.jobIdCopied'),
      duration: 2000,
    })
  } catch {
    toast.error(t('mediaAsset.jobIdToast.error'), {
      description: t('mediaAsset.jobIdToast.jobIdCopyFailed'),
    })
  }
}
</script>
