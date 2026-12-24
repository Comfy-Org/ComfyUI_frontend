<template>
  <AssetDetailsSection :title :aria-busy="more.phase === 'loading'">
    <LineageNote>{{ t('assetLineage.help.copies') }}</LineageNote>
    <ul class="m-0 flex list-none flex-col gap-1 p-0">
      <li v-for="copy in copies" :key="copy.assetId">
        <LineageFileRow
          :asset-id="copy.assetId"
          :group="copy.group"
          @open="emit('openFile', $event)"
        />
      </li>
    </ul>
    <LineageLoadFailure
      v-if="more.phase === 'failed' || more.phase === 'limited'"
      :message="
        more.phase === 'failed' ? t('assetLineage.cannotLoadMore') : undefined
      "
      :retry-at="more.phase === 'limited' ? more.retryAt : undefined"
      @retry="loadMore"
    />
    <Skeleton v-else-if="isLoadingFirst" class="h-9 w-full" />
    <LineageMissingRow
      v-else-if="copies.length === 0 && !hasMore"
      :label="t('assetLineage.unavailable')"
    />
    <div v-else class="flex items-center justify-between gap-3 text-xs">
      <span role="status" class="text-white/70 tabular-nums">
        {{
          t('assetLineage.showing', {
            shown: copies.length,
            total: isCut ? `${total}+` : total,
          })
        }}
      </span>
      <Button
        v-if="hasMore"
        variant="secondary"
        size="sm"
        class="bg-white/7 text-white hover:bg-white/11"
        :loading="more.phase === 'loading'"
        @click="loadMore"
      >
        {{ t('assetLineage.showMore') }}
      </Button>
    </div>
  </AssetDetailsSection>
</template>

<script setup lang="ts">
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import AssetDetailsSection from '@/platform/assets/components/details/AssetDetailsSection.vue'
import LineageFileRow from '@/platform/assets/lineage/LineageFileRow.vue'
import LineageLoadFailure from '@/platform/assets/lineage/LineageLoadFailure.vue'
import LineageMissingRow from '@/platform/assets/lineage/LineageMissingRow.vue'
import LineageNote from '@/platform/assets/lineage/LineageNote.vue'
import type { LineageCopiesStep } from '@/platform/assets/lineage/lineageTrail'
import { useLineageCopies } from '@/platform/assets/lineage/useLineageCopies'
import { useSameContentLabel } from '@/platform/assets/lineage/useSameContentLabel'

const { step } = defineProps<{ step: LineageCopiesStep }>()

const emit = defineEmits<{ openFile: [asset: AssetItem] }>()

const { t } = useI18n()
const sameContentLabel = useSameContentLabel()
const { copies, total, hasMore, isCut, more, loadMore } = useLineageCopies(
  step.assetId,
  step.input,
)

const isLoadingFirst = computed(
  () => copies.value.length === 0 && more.value.phase === 'loading',
)
const title = computed(() => sameContentLabel(total.value, isCut.value))
</script>
