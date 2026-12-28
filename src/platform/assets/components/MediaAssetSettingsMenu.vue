<template>
  <div class="flex flex-col">
    <MediaAssetViewSettingsControls
      v-if="viewSettings"
      v-model="viewSettings"
    />
    <template v-else>
      <Button
        variant="textonly"
        class="w-full"
        @click="handleViewModeChange(MEDIA_ASSET_VIEW_MODE.list)"
      >
        <span class="flex items-center gap-2">
          <i class="icon-[lucide--table-of-contents]" />
          <span>{{ $t('sideToolbar.queueProgressOverlay.viewList') }}</span>
        </span>
        <i
          class="ml-auto icon-[lucide--check]"
          :class="viewMode !== MEDIA_ASSET_VIEW_MODE.list && 'opacity-0'"
        />
      </Button>

      <Button
        variant="textonly"
        class="w-full"
        @click="handleViewModeChange(MEDIA_ASSET_VIEW_MODE.gridSmall)"
      >
        <span class="flex items-center gap-2">
          <i class="icon-[lucide--grid-3x3]" />
          <span>{{ $t('sideToolbar.mediaAssets.viewGridSmall') }}</span>
        </span>
        <i
          class="ml-auto icon-[lucide--check]"
          :class="viewMode !== MEDIA_ASSET_VIEW_MODE.gridSmall && 'opacity-0'"
        />
      </Button>

      <Button
        variant="textonly"
        class="w-full"
        @click="handleViewModeChange(MEDIA_ASSET_VIEW_MODE.grid)"
      >
        <span class="flex items-center gap-2">
          <i class="icon-[lucide--layout-grid]" />
          <span>{{ $t('sideToolbar.mediaAssets.viewGridLarge') }}</span>
        </span>
        <i
          class="ml-auto icon-[lucide--check]"
          :class="viewMode !== MEDIA_ASSET_VIEW_MODE.grid && 'opacity-0'"
        />
      </Button>
    </template>

    <template v-if="showSortOptions">
      <div class="my-1 w-full border-b border-border/50" />

      <Button
        variant="textonly"
        class="w-full"
        @click="handleSortChange('newest')"
      >
        <span>{{ $t('sideToolbar.mediaAssets.sortNewestFirst') }}</span>
        <i
          class="ml-auto icon-[lucide--check]"
          :class="sortBy !== 'newest' && 'opacity-0'"
        />
      </Button>

      <Button
        variant="textonly"
        class="w-full"
        @click="handleSortChange('oldest')"
      >
        <span>{{ $t('sideToolbar.mediaAssets.sortOldestFirst') }}</span>
        <i
          class="ml-auto icon-[lucide--check]"
          :class="sortBy !== 'oldest' && 'opacity-0'"
        />
      </Button>

      <Button variant="textonly" class="w-full" @click="handleSortChange('az')">
        <span>{{ $t('sideToolbar.mediaAssets.sortAToZ') }}</span>
        <i
          class="ml-auto icon-[lucide--check]"
          :class="sortBy !== 'az' && 'opacity-0'"
        />
      </Button>

      <Button variant="textonly" class="w-full" @click="handleSortChange('za')">
        <span>{{ $t('sideToolbar.mediaAssets.sortZToA') }}</span>
        <i
          class="ml-auto icon-[lucide--check]"
          :class="sortBy !== 'za' && 'opacity-0'"
        />
      </Button>

      <template v-if="showGenerationTimeSort">
        <Button
          variant="textonly"
          class="w-full"
          @click="handleSortChange('longest')"
        >
          <span>{{ $t('sideToolbar.mediaAssets.sortLongestFirst') }}</span>
          <i
            class="ml-auto icon-[lucide--check]"
            :class="sortBy !== 'longest' && 'opacity-0'"
          />
        </Button>

        <Button
          variant="textonly"
          class="w-full"
          @click="handleSortChange('fastest')"
        >
          <span>{{ $t('sideToolbar.mediaAssets.sortFastestFirst') }}</span>
          <i
            class="ml-auto icon-[lucide--check]"
            :class="sortBy !== 'fastest' && 'opacity-0'"
          />
        </Button>
      </template>
    </template>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import { MEDIA_ASSET_VIEW_MODE } from './mediaAssetViewOptions'
import type {
  MediaAssetViewMode,
  MediaAssetViewSettings,
} from './mediaAssetViewOptions'
import MediaAssetViewSettingsControls from './MediaAssetViewSettingsControls.vue'

export type SortBy = 'newest' | 'oldest' | 'az' | 'za' | 'longest' | 'fastest'

const { showSortOptions = false, showGenerationTimeSort = false } =
  defineProps<{
    showSortOptions?: boolean
    showGenerationTimeSort?: boolean
  }>()

const viewMode = defineModel<MediaAssetViewMode>('viewMode', { required: true })
const viewSettings = defineModel<MediaAssetViewSettings>('viewSettings')
const sortBy = defineModel<SortBy>('sortBy', { required: true })

function handleViewModeChange(value: MediaAssetViewMode) {
  viewMode.value = value
}

function handleSortChange(value: SortBy) {
  sortBy.value = value
}
</script>
