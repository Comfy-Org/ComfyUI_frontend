<template>
  <Button
    variant="secondary"
    class="h-9 bg-white/7 text-sm text-white hover:bg-white/11"
    @click="phase = 'asking'"
  >
    <i class="icon-[lucide--download]" />
    {{ t('assetLineage.export.title') }}
  </Button>
  <ExportHistoryConfirm
    :open="phase !== 'closed'"
    :exporting="phase === 'exporting'"
    :file-count="1"
    @confirm="start"
    @close="close"
  />
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { onScopeDispose, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  exportFailureText,
  exportHistory,
} from '@/platform/assets/lineage/exportHistory'
import ExportHistoryConfirm from '@/platform/assets/lineage/ExportHistoryConfirm.vue'
import { trackLineageExportEnded } from '@/platform/assets/lineage/lineageTelemetry'
import { createToastId } from '@/types/toastId'

const { assetId } = defineProps<{ assetId: string }>()

const { t } = useI18n()
const toast = useToast()
const toastId = createToastId()

const phase = ref<'closed' | 'asking' | 'exporting'>('closed')
let request = new AbortController()

function close() {
  request.abort()
  phase.value = 'closed'
}

async function start() {
  request = new AbortController()
  const { signal } = request
  phase.value = 'exporting'
  const outcome = await exportHistory([assetId], signal)
  if (signal.aborted) return
  if (outcome.status === 'canceled') {
    phase.value = 'closed'
    return
  }
  trackLineageExportEnded(outcome.status)
  if (outcome.status === 'failed' || outcome.status === 'limited') {
    phase.value = 'asking'
    toast.error(exportFailureText(outcome), { id: toastId })
    return
  }
  phase.value = 'closed'
  toast.success(t('assetLineage.export.downloaded'), {
    id: toastId,
    duration: 3000,
  })
}

onScopeDispose(() => request.abort())
</script>
