<template>
  <section
    v-if="hasGenerationDetails"
    class="flex flex-col gap-2.5 px-5 py-3.5"
    :aria-label="t('assetLineage.generationDetails')"
    :aria-busy="state.phase === 'loading'"
  >
    <h3 class="m-0 text-xs font-medium tracking-wider text-white/70 uppercase">
      {{ t('assetLineage.generationDetails') }}
    </h3>

    <Skeleton v-if="state.phase === 'loading'" class="h-4 w-full" />
    <LineageLoadFailure
      v-else-if="state.phase === 'limited' || state.phase === 'failed'"
      :retry-at="state.phase === 'limited' ? state.retryAt : undefined"
      @retry="reload"
    />
    <p v-else-if="!run" class="m-0 text-xs text-white/70">
      {{ t('assetLineage.uploaded') }}
    </p>
    <LineageRunFacts v-else :lineage="run.lineage" :workflow="run.workflow" />
  </section>
</template>

<script setup lang="ts">
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import LineageLoadFailure from '@/platform/assets/lineage/LineageLoadFailure.vue'
import LineageRunFacts from '@/platform/assets/lineage/LineageRunFacts.vue'
import { useAssetLineage } from '@/platform/assets/lineage/useAssetLineage'

const { assetId, isUpload } = defineProps<{
  /** The asset's cloud id; without one nothing is requested or shown. */
  assetId?: string
  isUpload: boolean
}>()

const { t } = useI18n()
const { state, reload } = useAssetLineage(() => assetId)

const run = computed(() => {
  if (state.value.phase !== 'ready') return undefined
  const { job, capture } = state.value.lineage
  return job || capture ? state.value : undefined
})

const hasGenerationDetails = computed(() => {
  if (state.value.phase === 'hidden') return false
  return state.value.phase !== 'ready' || !!run.value || isUpload
})
</script>
