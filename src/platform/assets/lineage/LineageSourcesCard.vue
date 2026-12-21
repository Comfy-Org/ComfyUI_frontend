<template>
  <section
    class="flex flex-col gap-2.5 px-5 py-3.5"
    :aria-label="t('assetLineage.sources')"
  >
    <div class="flex items-center justify-between gap-2">
      <h3
        class="m-0 text-xs font-medium tracking-wider text-white/70 uppercase"
      >
        {{ t('assetLineage.sources') }}
      </h3>
      <Badge
        v-if="!sources.recorded"
        variant="compact"
        severity="secondary"
        class="bg-white/8"
      >
        {{ t('assetLineage.notCaptured') }}
      </Badge>
    </div>
    <LineageNote v-if="!sources.recorded">
      {{ t('assetLineage.help.notCaptured') }}
    </LineageNote>
    <LineageNote v-else-if="sources.partial">
      {{ t('assetLineage.help.partial') }}
    </LineageNote>
    <p v-else-if="isEmpty" class="m-0 text-xs text-white/70">
      {{ t('assetLineage.noInputs') }}
    </p>

    <LineageSourceList
      v-if="sources.rows.length > 0"
      :rows="sources.rows"
      @open-file="emit('openFile', $event)"
      @open-copies="emit('openCopies', $event)"
    />

    <div
      v-if="sources.batch.length > 0"
      role="group"
      :aria-labelledby="batchLabelId"
      class="flex flex-col gap-2 border-l border-white/12 pl-3"
    >
      <p :id="batchLabelId" class="m-0 text-xs">
        {{
          t(
            'assetLineage.matchesOneOf',
            { count: sources.batch.length },
            sources.batch.length,
          )
        }}
      </p>
      <LineageNote>{{ t('assetLineage.help.batch') }}</LineageNote>
      <LineageSourceList
        :rows="sources.batch"
        @open-file="emit('openFile', $event)"
        @open-copies="emit('openCopies', $event)"
      />
    </div>

    <template v-if="sources.uncheckedCount > 0">
      <LineageMissingRow
        :label="t('assetLineage.unavailable')"
        :detail="
          t(
            'assetLineage.filesCount',
            { count: sources.uncheckedCount },
            sources.uncheckedCount,
          )
        "
      />
      <LineageNote>{{ t('assetLineage.help.tooMany') }}</LineageNote>
    </template>
  </section>
</template>

<script setup lang="ts">
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Badge from '@comfyorg/design-system/badge/Badge'
import type { LineageInput } from '@comfyorg/ingest-types'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import LineageMissingRow from '@/platform/assets/lineage/LineageMissingRow.vue'
import LineageNote from '@/platform/assets/lineage/LineageNote.vue'
import LineageSourceList from '@/platform/assets/lineage/LineageSourceList.vue'
import type { LineageSources } from '@/platform/assets/lineage/lineageSources'

const { sources } = defineProps<{ sources: LineageSources }>()

const emit = defineEmits<{
  openFile: [asset: AssetItem]
  openCopies: [input: LineageInput]
}>()

const { t } = useI18n()
const batchLabelId = useId()

const isEmpty = computed(
  () =>
    sources.rows.length + sources.batch.length + sources.uncheckedCount === 0,
)
</script>
