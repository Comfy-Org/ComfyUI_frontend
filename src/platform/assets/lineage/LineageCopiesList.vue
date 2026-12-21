<template>
  <section
    class="flex flex-col gap-2.5 px-5 py-3.5"
    :aria-label="title"
    :aria-busy="more.phase === 'loading'"
  >
    <h3 class="m-0 text-sm font-medium">{{ title }}</h3>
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
    <div v-else class="flex items-center justify-between gap-3 text-xs">
      <Skeleton v-if="copies.length === 0" class="h-9 w-full" />
      <span v-else role="status" class="text-white/70 tabular-nums">
        {{
          t('assetLineage.showing', {
            shown: copies.length,
            total: isCut ? `${total}+` : total,
          })
        }}
      </span>
      <Button
        v-if="hasMore && copies.length > 0"
        variant="secondary"
        size="sm"
        :loading="more.phase === 'loading'"
        @click="loadMore"
      >
        {{ t('assetLineage.showMore') }}
      </Button>
    </div>
  </section>
</template>

<script setup lang="ts">
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import LineageFileRow from '@/platform/assets/lineage/LineageFileRow.vue'
import LineageLoadFailure from '@/platform/assets/lineage/LineageLoadFailure.vue'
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

const title = computed(() => sameContentLabel(total.value, isCut.value))
</script>
