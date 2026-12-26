<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { usePopoverViewportDismiss } from '@comfyorg/design-system/lib/popover/usePopoverViewportDismiss'
import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import ToastPanel from '@comfyorg/design-system/toast/ToastPanel'
import { cn } from '@comfyorg/tailwind-utils'
import { reportError } from '@comfyorg/telemetry/reportError'
import { unrefElement, useEventListener, whenever } from '@vueuse/core'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, effectScope, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Loader from '@/components/loader/Loader.vue'
import { useErrorHandling } from '@/composables/useErrorHandling'
import ProgressToastItem from '@/platform/assets/components/ModelImportProgressItem.vue'
import {
  isDownloadCanceled,
  useAssetDownloadStore,
} from '@/platform/assets/stores/assetDownloadStore'
import type { TaskId } from '@/platform/tasks/services/taskService'

const { t } = useI18n()
const assetDownloadStore = useAssetDownloadStore()
const { toastErrorHandler } = useErrorHandling()

const visible = computed(() => assetDownloadStore.hasDownloads)

const isExpanded = ref(false)
const activeFilter = ref<'all' | 'completed' | 'failed'>('all')
const expandButtonRef = useTemplateRef('expandButtonRef')
const jobList = useTemplateRef('jobList')
const cancelFocusScope = effectScope()
const isFilterOpen = ref(false)
const filterAnchor = useTemplateRef<InstanceType<typeof Button>>('filterAnchor')

usePopoverViewportDismiss(isFilterOpen, () => unrefElement(filterAnchor))

whenever(
  () => !isExpanded.value,
  () => {
    isFilterOpen.value = false
  },
)

const filterOptions = [
  { value: 'all', label: 'all' },
  { value: 'completed', label: 'completed' },
  { value: 'failed', label: 'failed' },
] as const

function setFilter(filter: typeof activeFilter.value) {
  activeFilter.value = filter
  isFilterOpen.value = false
}

const downloadJobs = computed(() => assetDownloadStore.downloadList)
const completedJobs = computed(() =>
  assetDownloadStore.finishedDownloads.filter((d) => d.status === 'completed'),
)
const failedJobs = computed(() =>
  assetDownloadStore.finishedDownloads.filter((d) => d.status === 'failed'),
)
const canceledJobs = computed(() =>
  assetDownloadStore.downloadList.filter((download) =>
    isDownloadCanceled(download.status),
  ),
)

const isInProgress = computed(() => assetDownloadStore.hasActiveDownloads)
const currentJobName = computed(() => {
  const activeJob = downloadJobs.value.find((job) => job.status === 'running')
  return activeJob?.assetName || t('progressToast.downloadingModel')
})

const outcomeLabel = computed(() => {
  if (failedJobs.value.length > 0)
    return t('progressToast.downloadsFailed', {
      count: failedJobs.value.length,
    })
  if (canceledJobs.value.length > 0) return t('electronFileDownload.cancelled')
  if (downloadJobs.value.every((job) => job.source === 'build'))
    return t(
      'progressToast.modelsInBuild',
      {
        name: downloadJobs.value[0]?.assetName,
        count: downloadJobs.value.length,
      },
      downloadJobs.value.length,
    )
  if (downloadJobs.value.every((job) => job.source === 'upload'))
    return t(
      'progressToast.uploadsInLibrary',
      {
        name: downloadJobs.value[0]?.assetName,
        count: downloadJobs.value.length,
      },
      downloadJobs.value.length,
    )
  return t('progressToast.allDownloadsCompleted')
})

const announcement = computed(() =>
  isInProgress.value ? t('progressToast.importingModels') : outcomeLabel.value,
)

const completedCount = computed(
  () =>
    completedJobs.value.length +
    failedJobs.value.length +
    canceledJobs.value.length,
)
const totalCount = computed(() => downloadJobs.value.length)

const filteredJobs = computed(() => {
  switch (activeFilter.value) {
    case 'completed':
      return completedJobs.value
    case 'failed':
      return failedJobs.value
    default:
      return downloadJobs.value
  }
})

const activeFilterLabel = computed(() => {
  const option = filterOptions.find((f) => f.value === activeFilter.value)
  return option
    ? t(`progressToast.filter.${option.label}`)
    : t('progressToast.filter.all')
})

function closeDialog() {
  assetDownloadStore.clearDismissibleDownloads()
  isExpanded.value = false
}

async function restoreFocusAfterCancel() {
  await nextTick()
  if (document.activeElement === document.body)
    unrefElement(expandButtonRef)?.focus()
}

async function cancelDownload(taskId: TaskId) {
  const focusedControl = document.activeElement
  const focusWasInJobList = jobList.value?.contains(focusedControl)
  let focusMoved = false
  let outsidePress: MouseEvent | undefined
  const stopTrackingFocus = cancelFocusScope.run(() =>
    useEventListener(
      document,
      ['focusin', 'mousedown'],
      (event) => {
        if (event instanceof FocusEvent) {
          focusMoved = event.target !== focusedControl
          outsidePress = undefined
        } else if (
          event.button === 0 &&
          focusedControl &&
          document.activeElement === focusedControl &&
          !event.composedPath().includes(focusedControl)
        ) {
          outsidePress = event
        }
      },
      true,
    ),
  )
  const result = await assetDownloadStore
    .cancelDownload(taskId)
    .finally(stopTrackingFocus)
  if (!result.ok) {
    reportError(result.error, {
      surface: 'assets',
      errorType: 'asset_download_cancellation_failure',
      logToConsole: false,
    })
    toastErrorHandler(result.error)
  }
  if (outsidePress && !outsidePress.defaultPrevented) return
  if (focusWasInJobList && !focusMoved) await restoreFocusAfterCancel()
}
</script>

<template>
  <ToastPanel v-model:expanded="isExpanded" :visible :announcement>
    <template #default>
      <div class="flex h-12 items-center justify-between border-b px-4">
        <h3 class="text-sm font-bold">
          {{ t('progressToast.importingModels') }}
        </h3>
        <div class="flex items-center gap-2">
          <PopoverRoot v-model:open="isFilterOpen">
            <PopoverTrigger as-child>
              <Button
                ref="filterAnchor"
                variant="secondary"
                size="md"
                class="gap-1.5 px-2"
              >
                <i class="icon-[lucide--list-filter]" />
                <span>{{ activeFilterLabel }}</span>
                <i class="icon-[lucide--chevron-down] size-3" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              class="w-auto rounded-lg border-none bg-transparent p-0 pt-2 shadow-lg data-[state=closed]:animate-none data-[state=open]:animate-none"
            >
              <div
                class="flex min-w-30 flex-col rounded-lg border bg-background px-2 py-3"
              >
                <Button
                  v-for="option in filterOptions"
                  :key="option.value"
                  variant="textonly"
                  size="sm"
                  :class="
                    cn(
                      'w-full justify-start',
                      activeFilter === option.value && 'bg-muted',
                    )
                  "
                  @click="setFilter(option.value)"
                >
                  {{ t(`progressToast.filter.${option.label}`) }}
                </Button>
              </div>
            </PopoverContent>
          </PopoverRoot>
        </div>
      </div>

      <div class="relative max-h-75 overflow-y-auto p-4">
        <div
          v-if="filteredJobs.length > 3"
          class="absolute top-4 right-1 h-12 w-1 rounded-full bg-muted-foreground"
        />

        <div ref="jobList" class="flex flex-col gap-2">
          <ProgressToastItem
            v-for="job in filteredJobs"
            :key="job.taskId"
            :job="job"
            :is-canceling="assetDownloadStore.cancellingTaskIds.has(job.taskId)"
            @cancel="cancelDownload"
          />
        </div>

        <div
          v-if="filteredJobs.length === 0"
          class="flex flex-col items-center justify-center py-6 text-center"
        >
          <span class="text-sm text-muted-foreground">
            {{
              t('progressToast.noImportsInQueue', {
                filter: activeFilterLabel,
              })
            }}
          </span>
        </div>
      </div>
    </template>

    <template #footer="{ toggle }">
      <div class="flex h-12 items-center justify-between gap-2 border-t px-4">
        <div class="flex min-w-0 flex-1 items-center gap-2 text-sm">
          <template v-if="isInProgress">
            <Loader size="sm" class="shrink-0 text-muted-foreground" />
            <span class="min-w-0 flex-1 truncate font-bold">
              {{ currentJobName }}
            </span>
          </template>
          <template v-else-if="failedJobs.length > 0">
            <i class="icon-[lucide--circle-alert] text-destructive" />
            <span class="min-w-0 truncate font-bold">
              {{ outcomeLabel }}
            </span>
          </template>
          <template v-else-if="canceledJobs.length > 0">
            <i class="icon-[lucide--circle-x] text-muted-foreground" />
            <span class="min-w-0 truncate font-bold">
              {{ outcomeLabel }}
            </span>
          </template>
          <template v-else>
            <i class="icon-[lucide--check-circle] text-success" />
            <span class="min-w-0 truncate font-bold">
              {{ outcomeLabel }}
            </span>
          </template>
        </div>

        <div class="flex shrink-0 items-center gap-2">
          <span
            v-if="isInProgress"
            class="text-sm whitespace-nowrap text-muted-foreground"
          >
            {{
              t('progressToast.progressCount', {
                completed: completedCount,
                total: totalCount,
              })
            }}
          </span>

          <div class="flex items-center">
            <Button
              ref="expandButtonRef"
              variant="muted-textonly"
              size="icon"
              :aria-label="
                isExpanded ? t('contextMenu.Collapse') : t('contextMenu.Expand')
              "
              @click.stop="toggle"
            >
              <i
                :class="
                  isExpanded
                    ? 'icon-[lucide--chevron-down]'
                    : 'icon-[lucide--chevron-up]'
                "
              />
            </Button>

            <Button
              v-if="!isInProgress"
              variant="muted-textonly"
              size="icon"
              :aria-label="t('g.close')"
              @click.stop="closeDialog"
            >
              <i class="icon-[lucide--x]" />
            </Button>
          </div>
        </div>
      </div>
    </template>
  </ToastPanel>
</template>
