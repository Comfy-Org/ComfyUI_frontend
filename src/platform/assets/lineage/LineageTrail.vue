<template>
  <LineageBreadcrumb v-if="trail.length > 0" v-model:trail="trail" :root />
  <LineageCopiesList
    v-if="copiesStep"
    :key="trail.length"
    :step="copiesStep"
    @open-file="trail = [...trail, { kind: 'file', asset: $event }]"
  />
  <div v-show="!copiesStep" class="flex flex-col gap-1">
    <slot />
  </div>
</template>

<script setup lang="ts">
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { computed } from 'vue'

import LineageBreadcrumb from '@/platform/assets/lineage/LineageBreadcrumb.vue'
import LineageCopiesList from '@/platform/assets/lineage/LineageCopiesList.vue'
import type { LineageStep } from '@/platform/assets/lineage/lineageTrail'

const { root } = defineProps<{
  /** The asset the dialog was opened with, where the breadcrumb starts. */
  root: AssetItem
}>()

const trail = defineModel<LineageStep[]>('trail', { required: true })

const copiesStep = computed(() => {
  const step = trail.value.at(-1)
  return step?.kind === 'copies' ? step : undefined
})
</script>
