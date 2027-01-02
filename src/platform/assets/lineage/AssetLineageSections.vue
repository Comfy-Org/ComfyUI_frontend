<template>
  <LineageOrigin
    v-if="lineage && !editedAsset"
    class="px-5 py-3.5"
    :asset="lineage.asset"
    :file-name
    @open-file="emit('open', { kind: 'file', asset: $event })"
  />
  <slot :edited-asset />
  <AssetDetailsSection
    v-if="hasGenerationDetails"
    :title="t('assetLineage.generationDetails')"
    :aria-busy="state.phase === 'loading'"
  >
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
  </AssetDetailsSection>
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
import { whenever } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import AssetDetailsSection from '@/platform/assets/components/details/AssetDetailsSection.vue'
import LineageLoadFailure from '@/platform/assets/lineage/LineageLoadFailure.vue'
import LineageOrigin from '@/platform/assets/lineage/LineageOrigin.vue'
import LineageRunFacts from '@/platform/assets/lineage/LineageRunFacts.vue'
import { describeSources } from '@/platform/assets/lineage/lineageSources'
import LineageSourcesCard from '@/platform/assets/lineage/LineageSourcesCard.vue'
import {
  trackLineageInputsViewed,
  trackLineagePanelOpened,
  trackLineagePinViewed,
} from '@/platform/assets/lineage/lineageTelemetry'
import type { LineageStep } from '@/platform/assets/lineage/lineageTrail'
import { useAssetLineage } from '@/platform/assets/lineage/useAssetLineage'

const { assetId, fileName, isUpload, isHidden } = defineProps<{
  /** The asset's cloud id; without one nothing is requested or shown. */
  assetId?: string
  /** The name shown for the file. */
  fileName: string
  isUpload: boolean
  /** The file is behind its list of copies, so nothing counts as viewed. */
  isHidden?: boolean
}>()

const emit = defineEmits<{ open: [step: LineageStep] }>()

const { t } = useI18n()
const { state, reload } = useAssetLineage(() => assetId)

const lineage = computed(() =>
  state.value.phase === 'ready' ? state.value.lineage : undefined,
)

const editedAsset = computed(() =>
  lineage.value?.asset.edit ? lineage.value.asset : undefined,
)

const run = computed(() =>
  lineage.value?.job || lineage.value?.capture ? lineage.value : undefined,
)

const sources = computed(() =>
  lineage.value ? describeSources(lineage.value) : undefined,
)

whenever(
  () => !isHidden && assetId,
  () => trackLineagePanelOpened(isUpload),
  { immediate: true, once: true },
)

whenever(
  () => !isHidden && lineage.value,
  (loaded) => {
    if (sources.value) trackLineageInputsViewed(loaded)
    if (loaded.capture) trackLineagePinViewed(loaded.capture)
  },
  { once: true },
)

function openCopies(input: LineageInput) {
  if (assetId) emit('open', { kind: 'copies', assetId, input })
}

const hasGenerationDetails = computed(() => {
  if (state.value.phase === 'hidden') return false
  return !lineage.value || !!run.value || isUpload
})
</script>
