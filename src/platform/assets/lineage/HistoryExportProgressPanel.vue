<template>
  <ToastPanel
    v-model:expanded="isExpanded"
    :visible="historyExports.running.length > 0"
    :announcement="label"
  >
    <template #default>
      <div :inert="!isExpanded">
        <div class="flex h-12 items-center border-b px-4">
          <h3 class="text-sm font-bold">
            {{ t('assetLineage.export.exportingHistory') }}
          </h3>
        </div>
        <div class="flex max-h-75 flex-col gap-2 overflow-y-auto p-4">
          <div
            v-for="{ taskId, fileCount } in shownExports"
            :key="taskId"
            class="flex flex-col gap-2 rounded-lg bg-secondary px-4 py-3 text-sm"
          >
            <div class="flex items-center justify-between gap-2">
              <span class="truncate">
                {{
                  t(
                    'assetLineage.export.historyOf',
                    { count: fileCount },
                    fileCount,
                  )
                }}
              </span>
              <Loader size="sm" />
            </div>
            <p class="m-0 text-muted-foreground">
              {{ t('assetLineage.export.keepWorking') }}
            </p>
            <Button
              variant="textonly"
              class="self-end"
              @click="historyExports.cancel(taskId)"
            >
              {{ t('assetLineage.export.cancelExport') }}
            </Button>
          </div>
        </div>
      </div>
    </template>
    <template #footer="{ toggle }">
      <div
        class="flex h-12 items-center justify-between gap-2 border-t px-4 text-sm font-bold"
      >
        <div class="flex min-w-0 items-center gap-2">
          <Loader size="sm" class="shrink-0 text-muted-foreground" />
          <span class="truncate">{{ label }}</span>
        </div>
        <Button
          variant="muted-textonly"
          size="icon"
          :aria-expanded="isExpanded"
          :aria-label="
            isExpanded ? t('contextMenu.Collapse') : t('contextMenu.Expand')
          "
          @click="toggle"
        >
          <i
            :class="
              isExpanded
                ? 'icon-[lucide--chevron-down]'
                : 'icon-[lucide--chevron-up]'
            "
          />
        </Button>
      </div>
    </template>
  </ToastPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import ToastPanel from '@comfyorg/design-system/toast/ToastPanel'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Loader from '@/components/loader/Loader.vue'
import { useHistoryExportStore } from '@/platform/assets/lineage/historyExportStore'

type RunningExports = ReturnType<typeof useHistoryExportStore>['running']

const { t } = useI18n()
const historyExports = useHistoryExportStore()
const { isPanelExpanded: isExpanded } = storeToRefs(historyExports)

const shownExports = computed<RunningExports>((lastShown) =>
  historyExports.running.length > 0
    ? historyExports.running
    : (lastShown ?? []),
)

const label = computed(() => {
  const zipCount = shownExports.value.length
  if (zipCount > 1) {
    return t(
      'assetLineage.export.preparingSeveral',
      { count: zipCount },
      zipCount,
    )
  }
  const count = shownExports.value[0]?.fileCount ?? 0
  return t('assetLineage.export.preparing', { count }, count)
})
</script>
