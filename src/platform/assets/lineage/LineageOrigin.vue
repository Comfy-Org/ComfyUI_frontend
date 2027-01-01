<template>
  <div
    v-if="source.phase === 'ready' && isEdit"
    class="flex flex-col gap-2.5 text-xs"
  >
    <i18n-t keypath="assetLineage.editedFrom" tag="p" class="m-0 text-white/70">
      <template #file>
        <button
          type="button"
          :class="FILE_BUTTON"
          @click="emit('openFile', source.asset)"
        >
          {{ getAssetDisplayName(source.asset) }}
        </button>
        <template v-if="hasMore">{{
          ` ${t('assetLineage.andMore')}`
        }}</template>
      </template>
    </i18n-t>
    <LineageNote v-if="editNote">{{ editNote }}</LineageNote>
  </div>
  <div v-else-if="source.phase === 'ready'">
    <LineageNote>
      <i18n-t :keypath="identicalKey" tag="span" class="block">
        <template #file>
          <button
            type="button"
            :class="cn(FILE_BUTTON, !hasMore && 'font-bold')"
            @click="emit('openFile', source.asset)"
          >
            {{ getAssetDisplayName(source.asset) }}
          </button>
          <template v-if="hasMore">{{
            ` ${t('assetLineage.andMore')}`
          }}</template>
        </template>
      </i18n-t>
      <span class="block">{{
        hasMore
          ? t('assetLineage.help.identical')
          : t('assetLineage.help.identicalToOne')
      }}</span>
    </LineageNote>
  </div>
  <LineageLoadFailure v-else-if="source.phase === 'failed'" @retry="reload" />
</template>

<script setup lang="ts">
import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import type { AssetLineageResponse } from '@comfyorg/ingest-types'
import { cn } from '@comfyorg/tailwind-utils'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import LineageLoadFailure from '@/platform/assets/lineage/LineageLoadFailure.vue'
import LineageNote from '@/platform/assets/lineage/LineageNote.vue'
import { useLineageOrigin } from '@/platform/assets/lineage/useLineageOrigin'

const FILE_BUTTON =
  'cursor-pointer appearance-none border-none bg-transparent p-0 text-xs font-medium text-white hover:underline focus-visible:underline'

const { asset, fileName } = defineProps<{
  asset: AssetLineageResponse['asset']
  /** The name shown for the file `asset` describes. */
  fileName: string
}>()

const emit = defineEmits<{ openFile: [asset: AssetItem] }>()

const { t } = useI18n()
const { source, reload, isEdit, hasMore, editNote } = useLineageOrigin(
  () => asset,
)

const identicalKey = computed(() => {
  if (hasMore.value) return 'assetLineage.sameContentAs'
  return source.value.phase === 'ready' &&
    getAssetDisplayName(source.value.asset) === fileName
    ? 'assetLineage.identicalToSameName'
    : 'assetLineage.identicalTo'
})
</script>
