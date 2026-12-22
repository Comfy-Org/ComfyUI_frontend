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
    <LineageRunFacts v-else-if="run" :lineage="run" />
    <p v-else-if="isUpload" class="m-0 text-xs text-white/70">
      {{ t('assetLineage.uploaded') }}
    </p>
    <p v-if="origin" class="m-0 text-xs text-white/70">{{ origin }}</p>
    <LineageNote v-if="editNote">{{ editNote }}</LineageNote>
  </section>
  <LineageSourcesCard
    v-if="sources"
    :sources
    @open-file="emit('open', { kind: 'file', asset: $event })"
    @open-copies="openCopies"
  />
</template>

<script setup lang="ts">
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import type { LineageInput } from '@comfyorg/ingest-types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import LineageLoadFailure from '@/platform/assets/lineage/LineageLoadFailure.vue'
import LineageNote from '@/platform/assets/lineage/LineageNote.vue'
import LineageRunFacts from '@/platform/assets/lineage/LineageRunFacts.vue'
import { describeSources } from '@/platform/assets/lineage/lineageSources'
import LineageSourcesCard from '@/platform/assets/lineage/LineageSourcesCard.vue'
import type { LineageStep } from '@/platform/assets/lineage/lineageTrail'
import { useAssetLineage } from '@/platform/assets/lineage/useAssetLineage'
import { useLineageOrigin } from '@/platform/assets/lineage/useLineageOrigin'

const { assetId, isUpload } = defineProps<{
  /** The asset's cloud id; without one nothing is requested or shown. */
  assetId?: string
  isUpload: boolean
}>()

const emit = defineEmits<{ open: [step: LineageStep] }>()

const { t } = useI18n()
const { state, reload } = useAssetLineage(() => assetId)

const lineage = computed(() =>
  state.value.phase === 'ready' ? state.value.lineage : undefined,
)

const run = computed(() =>
  lineage.value?.job || lineage.value?.capture ? lineage.value : undefined,
)

const { line: origin, editNote } = useLineageOrigin(() => lineage.value?.asset)

const sources = computed(() =>
  lineage.value ? describeSources(lineage.value) : undefined,
)

function openCopies(input: LineageInput) {
  if (assetId) emit('open', { kind: 'copies', assetId, input })
}

const hasGenerationDetails = computed(() => {
  if (state.value.phase === 'hidden') return false
  if (!lineage.value) return true
  const { edit, sources: origins } = lineage.value.asset
  return !!run.value || isUpload || !!edit || !!origins?.length
})
</script>
