<template>
  <div class="relative mx-2">
    <div
      data-testid="assets-selection-bar"
      class="absolute bottom-6 left-1/2 z-40 flex w-full max-w-78 -translate-x-1/2 items-center gap-2 rounded-lg bg-foreground p-2 text-background shadow-md"
    >
      <Button
        :tooltip="$t('mediaAsset.selection.deselectAll')"
        variant="inverted"
        size="icon-lg"
        type="button"
        data-testid="assets-deselect-selected"
        :aria-label="$t('mediaAsset.selection.deselectAll')"
        class="hover:bg-background/10"
        @click="emit('deselect')"
      >
        <i class="icon-[lucide--x]" />
      </Button>
      <span class="text-sm font-bold wrap-anywhere tabular-nums">
        {{ $t('mediaAsset.selection.selectedCount', { count }) }}
      </span>
      <div class="ml-auto flex shrink-0 items-center gap-1">
        <Button
          :tooltip="$t('mediaAsset.selection.downloadSelected')"
          variant="inverted"
          size="icon-lg"
          type="button"
          data-testid="assets-download-selected"
          :aria-label="$t('mediaAsset.selection.downloadSelected')"
          class="hover:bg-background/10"
          @click="emit('download')"
        >
          <i class="icon-[lucide--download]" />
        </Button>
        <Button
          v-if="showExportHistory"
          :tooltip="$t('assetLineage.export.title')"
          variant="inverted"
          size="icon-lg"
          type="button"
          data-testid="assets-export-history-selected"
          :aria-label="$t('assetLineage.export.title')"
          class="hover:bg-background/10"
          @click="emit('exportHistory')"
        >
          <i class="icon-[lucide--archive]" />
        </Button>
        <template v-if="showDelete">
          <span class="h-6 w-px bg-background/20" aria-hidden="true" />
          <Button
            :tooltip="$t('mediaAsset.selection.deleteSelected')"
            variant="inverted"
            size="icon-lg"
            type="button"
            data-testid="assets-delete-selected"
            :aria-label="$t('mediaAsset.selection.deleteSelected')"
            class="hover:bg-background/10"
            @click="emit('delete')"
          >
            <i class="icon-[lucide--trash-2]" />
          </Button>
        </template>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

const {
  count,
  showDelete = true,
  showExportHistory = false,
} = defineProps<{
  count: number
  showDelete?: boolean
  showExportHistory?: boolean
}>()

const emit = defineEmits<{
  deselect: []
  download: []
  exportHistory: []
  delete: []
}>()
</script>
