<template>
  <ExportHistoryConfirm
    open
    :exporting="request !== undefined"
    :file-count="fileCount"
    @confirm="start"
    @close="close"
  />
</template>

<script setup lang="ts">
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { computed, onMounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { MAX_HISTORY_EXPORT_FILES } from '@/platform/assets/lineage/exportHistory'
import ExportHistoryConfirm from '@/platform/assets/lineage/ExportHistoryConfirm.vue'
import { useHistoryExportStore } from '@/platform/assets/lineage/historyExportStore'
import { resolveSelectedFileIds } from '@/platform/assets/lineage/selectedFileIds'
import { getTotalAssetOutputCount } from '@/platform/assets/utils/outputAssetCountUtil'

const { assets } = defineProps<{ assets: AssetItem[] }>()

const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const historyExports = useHistoryExportStore()

const selectedCount = getTotalAssetOutputCount(assets)
const isOverLimit = selectedCount > MAX_HISTORY_EXPORT_FILES
const assetIds = shallowRef<string[]>()
const request = shallowRef<AbortController>()
let isClosed = false

const fileCount = computed(() =>
  isOverLimit ? selectedCount : assetIds.value?.length,
)

async function findFiles() {
  const ids = await resolveSelectedFileIds(assets).catch((error: unknown) => {
    reportError(error, {
      errorType: 'failure_resolving_history_export_files',
      surface: 'assets',
    })
    return undefined
  })
  if (isClosed) return
  if (ids?.length) {
    assetIds.value = ids
    return
  }
  useToast().error(t('assetLineage.export.failed'))
  emit('close')
}

async function start() {
  if (!assetIds.value) return
  const controller = new AbortController()
  request.value = controller
  const isStarted = await historyExports.start(
    assetIds.value,
    controller.signal,
  )
  request.value = undefined
  if (isStarted) emit('close')
}

function close() {
  isClosed = true
  request.value?.abort()
  emit('close')
}

onMounted(() => {
  historyExports.makeRoomForDialog()
  if (!isOverLimit) void findFiles()
})
</script>
