<script setup lang="ts">
import { cn } from '@comfyorg/tailwind-utils'

import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import WorkflowTemplateFailedDownloadsMenu from '@/platform/workflow/templates/components/WorkflowTemplateFailedDownloadsMenu.vue'
import WorkflowTemplateModelStatus from '@/platform/workflow/templates/components/WorkflowTemplateModelStatus.vue'
import Badge from '@comfyorg/design-system/badge/Badge'
import type { TemplateDetailGroup } from '@/platform/workflow/templates/types/templateDetail'

const { group, titleId } = defineProps<{
  group: TemplateDetailGroup
  titleId: string
}>()
const emit = defineEmits<{ 'download-model': [rowId: string] }>()
const { t } = useI18n()

const failedRows = computed(() =>
  group.rows.flatMap((row) =>
    row.status?.kind === 'downloadable' &&
    row.status.downloadState?.status === 'failed'
      ? [
          {
            id: row.id,
            name: row.name,
            reason: row.status.downloadState.reason,
          },
        ]
      : [],
  ),
)
const erroredRows = computed(() =>
  failedRows.value.filter(({ reason }) => reason === 'error'),
)
const failureAnnouncement = computed(() => {
  const [first, ...rest] = failedRows.value
  if (!first) return ''
  if (rest.length > 0) {
    const count = erroredRows.value.length
    return count
      ? t('templateWorkflows.detail.downloadsFailed', { count }, count)
      : ''
  }
  return t(
    first.reason === 'cancelled'
      ? 'templateWorkflows.detail.downloadCancelledNamed'
      : 'templateWorkflows.detail.downloadFailedNamed',
    { model: first.name },
    { escapeParameter: false },
  )
})

const failures = computed(() =>
  erroredRows.value.map(({ id, name, reason }) => ({ id, name, reason })),
)

function retryAll() {
  for (const { id } of erroredRows.value) emit('download-model', id)
}
</script>

<template>
  <section
    :aria-labelledby="titleId"
    class="border-t border-border/30 pb-2 first:border-t-0"
  >
    <div
      class="sticky top-0 z-10 flex h-10 items-center gap-2 bg-background px-2"
    >
      <h3 :id="titleId" class="m-0 text-sm font-medium">{{ group.label }}</h3>
      <Badge severity="secondary" variant="badge">
        {{ group.rows.length }}
      </Badge>
      <span class="ml-auto flex items-center gap-2">
        <WorkflowTemplateFailedDownloadsMenu
          v-if="failures.length"
          :failures
          @retry-all="retryAll"
        />
        <span v-if="group.total" class="text-sm text-muted-foreground">
          {{ group.total }}
        </span>
      </span>
    </div>
    <span
      aria-live="polite"
      data-testid="download-failure-announcer"
      class="sr-only"
    >
      {{ failureAnnouncement }}
    </span>
    <ul role="list" class="m-0 list-none p-0">
      <li
        v-for="row in group.rows"
        :key="row.id"
        :class="
          cn(
            'grid min-h-14 grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-md p-2',
            row.status?.kind === 'installed' && 'opacity-60',
          )
        "
      >
        <span
          class="col-start-1 row-start-1 flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-md bg-secondary text-muted-foreground"
        >
          <img
            v-if="row.kind === 'input' && row.preview?.mediaType === 'image'"
            :src="row.preview.src"
            alt=""
            loading="lazy"
            class="size-full object-cover"
          />
          <video
            v-else-if="
              row.kind === 'input' && row.preview?.mediaType === 'video'
            "
            :src="row.preview.src"
            aria-hidden="true"
            muted
            playsinline
            preload="metadata"
            class="size-full object-cover"
          />
          <i
            v-else
            aria-hidden="true"
            :class="
              row.kind === 'input'
                ? 'icon-[lucide--file-input]'
                : 'icon-[comfy--ai-model]'
            "
          />
        </span>
        <span class="col-start-2 row-start-1 flex min-w-0 flex-col gap-0.5">
          <span class="truncate text-sm" :title="row.name">{{ row.name }}</span>
          <span
            class="truncate text-xs text-muted-foreground"
            :title="row.description"
          >
            {{ row.description }}
          </span>
        </span>
        <WorkflowTemplateModelStatus
          :row
          @download="emit('download-model', row.id)"
        />
      </li>
    </ul>
  </section>
</template>
