<script setup lang="ts">
import WorkflowTemplateDownloadStatus from '@/platform/workflow/templates/components/WorkflowTemplateDownloadStatus.vue'
import Badge from '@comfyorg/design-system/badge/Badge'
import type { TemplateDetailRow } from '@/platform/workflow/templates/types/templateDetail'

const { row } = defineProps<{ row: TemplateDetailRow }>()
const emit = defineEmits<{ download: [] }>()
</script>

<template>
  <a
    v-if="row.status?.kind === 'manual'"
    :href="row.status.href"
    target="_blank"
    rel="noopener noreferrer"
    class="col-start-3 row-start-1 shrink-0 text-xs text-foreground no-underline hover:underline focus-visible:rounded-sm focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
  >
    {{ row.status.label }}
    <span aria-hidden="true">↗</span>
  </a>
  <WorkflowTemplateDownloadStatus
    v-else-if="row.status?.kind === 'downloadable'"
    :status="row.status"
    :row-id="row.id"
    :row-name="row.name"
    @download="emit('download')"
  />
  <span
    v-else-if="row.status?.kind === 'installed'"
    role="img"
    :aria-label="row.status.label"
    :title="row.status.label"
    class="col-start-3 row-start-1 flex size-8 shrink-0 items-center justify-center"
  >
    <i aria-hidden="true" class="icon-[lucide--circle-check] text-success" />
  </span>
  <template v-else-if="row.status?.kind === 'replaced'">
    <span
      aria-hidden="true"
      class="col-start-3 row-start-1 flex size-8 shrink-0 items-center justify-center"
    >
      <i class="icon-[lucide--circle-check] text-success" />
    </span>
    <span
      :title="row.status.label"
      class="col-[2/-1] row-start-2 min-w-0 truncate text-xs text-muted-foreground"
    >
      {{ row.status.label }}
    </span>
  </template>
  <span
    v-else-if="row.status"
    class="col-start-3 row-start-1 flex shrink-0 items-center gap-2"
  >
    <Badge severity="secondary" variant="compact" class="text-muted-foreground">
      {{ row.status.label }}
    </Badge>
  </span>
</template>
