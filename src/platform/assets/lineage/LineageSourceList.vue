<template>
  <ul class="m-0 flex list-none flex-col gap-1 p-0">
    <li v-for="row in rows.slice(0, shownCount)" :key="row.key">
      <LineageFileRow
        v-if="row.kind === 'file'"
        :asset-id="row.assetId"
        :group="row.group"
        @open="emit('openFile', $event)"
      />
      <Button
        v-else-if="row.kind === 'copies'"
        variant="muted-textonly"
        size="unset"
        class="w-full justify-start gap-3 rounded-lg p-1 text-left text-xs text-white hover:bg-white/8"
        @click="emit('openCopies', row.input)"
      >
        <span
          class="flex size-9 shrink-0 items-center justify-center rounded-md bg-white/6 text-white/70"
        >
          <i class="icon-[lucide--copy]" aria-hidden="true" />
        </span>
        <span class="min-w-0 flex-1 truncate">{{
          sameContentLabel(countRecords(row.input.groups), row.input.truncated)
        }}</span>
        <i class="icon-[lucide--chevron-right]" aria-hidden="true" />
      </Button>
      <template v-else>
        <LineageMissingRow :label="t(MISSING_LABELS[row.why])" />
        <LineageNote v-if="row.why === 'deleted'" class="mt-1">
          {{ t('assetLineage.help.deleted') }}
        </LineageNote>
      </template>
    </li>
  </ul>
  <Button
    v-if="rows.length > shownCount"
    variant="secondary"
    size="sm"
    class="self-end bg-white/7 text-white hover:bg-white/11"
    @click="shownCount += PAGE_SIZE"
  >
    {{ t('assetLineage.showMore') }}
  </Button>
</template>

<script setup lang="ts">
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import type { LineageInput } from '@comfyorg/ingest-types'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import LineageFileRow from '@/platform/assets/lineage/LineageFileRow.vue'
import LineageMissingRow from '@/platform/assets/lineage/LineageMissingRow.vue'
import LineageNote from '@/platform/assets/lineage/LineageNote.vue'
import type { SourceRow } from '@/platform/assets/lineage/lineageSources'
import { countRecords } from '@/platform/assets/lineage/lineageSources'
import { useSameContentLabel } from '@/platform/assets/lineage/useSameContentLabel'

const PAGE_SIZE = 10

const MISSING_LABELS = {
  deleted: 'assetLineage.deleted',
  cantMatch: 'assetLineage.cantMatch',
  unavailable: 'assetLineage.unavailable',
} as const

const { rows } = defineProps<{ rows: SourceRow[] }>()

const emit = defineEmits<{
  openFile: [asset: AssetItem]
  openCopies: [input: LineageInput]
}>()

const { t } = useI18n()
const sameContentLabel = useSameContentLabel()
const shownCount = ref(PAGE_SIZE)
</script>
