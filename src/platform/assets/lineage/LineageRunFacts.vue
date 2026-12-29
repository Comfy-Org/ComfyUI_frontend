<template>
  <dl class="m-0 flex flex-col gap-1.5 text-xs">
    <div v-if="ranOn" class="flex items-baseline justify-between gap-4">
      <dt class="shrink-0 text-white/70">{{ t('assetLineage.ranOn') }}</dt>
      <dd class="m-0 min-w-0 truncate tabular-nums">{{ ranOn }}</dd>
    </div>
    <div v-if="runBy" class="flex items-baseline justify-between gap-4">
      <dt class="shrink-0 text-white/70">{{ t('assetLineage.runBy') }}</dt>
      <dd class="m-0 min-w-0 truncate" :title="runBy">{{ runBy }}</dd>
    </div>
    <div v-if="workflow" class="flex items-center justify-between gap-4">
      <dt class="shrink-0 text-white/70">{{ t('assetLineage.workflow') }}</dt>
      <dd class="m-0 flex min-w-0 items-center gap-2">
        <span v-if="workflow.name" class="truncate" :title="workflow.name">
          {{ workflow.name }}
        </span>
        <LineageWorkflowBadge :badge="workflow.badge" />
      </dd>
    </div>
  </dl>
</template>

<script setup lang="ts">
import type { AssetLineageResponse } from '@comfyorg/ingest-types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import LineageWorkflowBadge from '@/platform/assets/lineage/LineageWorkflowBadge.vue'
import { ranWorkflow } from '@/platform/assets/lineage/ranWorkflow'

const { lineage } = defineProps<{
  lineage: Pick<AssetLineageResponse, 'job' | 'capture'>
}>()

const { t, locale } = useI18n()

const ranOn = computed(() => {
  const time = Date.parse(lineage.job?.create_time ?? '')
  if (Number.isNaN(time)) return undefined
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(time)
})

const runBy = computed(() => lineage.job?.run_by?.name || undefined)

const workflow = computed(() =>
  lineage.capture ? ranWorkflow(lineage.capture) : undefined,
)
</script>
