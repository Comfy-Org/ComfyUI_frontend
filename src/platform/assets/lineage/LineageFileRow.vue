<template>
  <div class="flex flex-col gap-2">
    <Skeleton v-if="file.phase === 'loading'" class="h-9 w-full" />
    <LineageMissingRow
      v-else-if="file.phase === 'unavailable'"
      :label="t('assetLineage.unavailable')"
    />
    <div v-else-if="file.phase === 'failed'">
      <Button
        variant="secondary"
        size="sm"
        class="bg-white/7 text-white hover:bg-white/11"
        @click="reload"
      >
        {{ t('assetLineage.tryAgain') }}
      </Button>
    </div>
    <Button
      v-else
      variant="muted-textonly"
      size="unset"
      class="w-full justify-start gap-3 rounded-lg p-1 text-left text-xs text-white hover:bg-white/8"
      @click="emit('open', file.asset)"
    >
      <span class="relative size-9 shrink-0 overflow-hidden rounded-md">
        <img
          v-if="thumbnail && !thumbnailFailed"
          :src="thumbnail"
          alt=""
          loading="lazy"
          class="size-full object-cover"
          @error="thumbnailFailed = true"
        />
        <AssetFileTile
          v-else
          :name="file.asset.name"
          size="sm"
          class="absolute inset-0"
        />
      </span>
      <span class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="truncate" :title="getAssetDisplayName(file.asset)">
          {{ getAssetDisplayName(file.asset) }}
        </span>
        <span v-if="origin" class="truncate font-normal text-white/70">
          {{ origin }}
        </span>
      </span>
      <span
        v-if="createdOn"
        class="shrink-0 font-normal text-white/70 tabular-nums"
      >
        {{ createdOn }}
      </span>
    </Button>
    <LineageNote v-if="editNote">{{ editNote }}</LineageNote>
  </div>
</template>

<script setup lang="ts">
import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { parseAssetTimestamp } from '@comfyorg/assets-core/timestamp'
import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import type { LineageGroup } from '@comfyorg/ingest-types'
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AssetFileTile from '@/platform/assets/components/AssetFileTile.vue'
import LineageMissingRow from '@/platform/assets/lineage/LineageMissingRow.vue'
import LineageNote from '@/platform/assets/lineage/LineageNote.vue'
import { useLineageFile } from '@/platform/assets/lineage/useLineageFile'
import { useLineageOrigin } from '@/platform/assets/lineage/useLineageOrigin'
import { resolveMediaSrc } from '@/platform/assets/utils/assetUrlUtil'
import { resolveAssetViewer } from '@/platform/assets/utils/assetViewer'

const { assetId, group } = defineProps<{
  assetId: string
  group?: LineageGroup
}>()

const emit = defineEmits<{ open: [asset: AssetItem] }>()

const { t, d } = useI18n()
const { file, reload } = useLineageFile(() => assetId)

const thumbnailFailed = ref(false)
const thumbnail = computed(() => {
  if (file.value.phase !== 'ready') return undefined
  const { asset } = file.value
  const isImage = resolveAssetViewer(asset) === 'image'
  return resolveMediaSrc(
    asset.thumbnail_url || (isImage ? asset.preview_url : undefined),
  )
})

const createdOn = computed(() => {
  if (file.value.phase !== 'ready') return undefined
  const created = new Date(parseAssetTimestamp(file.value.asset.created_at))
  if (Number.isNaN(created.getTime())) return undefined
  return d(created, { month: 'short', day: 'numeric' })
})

const { line: origin, editNote } = useLineageOrigin(() => group)
</script>
