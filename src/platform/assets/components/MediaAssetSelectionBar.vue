<template>
  <div class="relative mx-2">
    <div
      class="pointer-events-none absolute inset-x-0 bottom-6 z-40 flex flex-col items-center gap-2 *:pointer-events-auto"
    >
      <div
        v-if="isOverExportLimit"
        :id="limitId"
        data-testid="assets-export-limit"
        class="w-full max-w-96 rounded-lg bg-background shadow-lg"
      >
        <Message severity="warning" class="items-center text-pretty">
          <template #icon>
            <i class="icon-[lucide--triangle-alert] block text-warning" />
          </template>
          {{
            $t('assetLineage.export.tooMany', {
              max: MAX_HISTORY_EXPORT_FILES,
              count: count - MAX_HISTORY_EXPORT_FILES,
            })
          }}
        </Message>
      </div>
      <div
        data-testid="assets-selection-bar"
        :class="
          cn(
            'flex w-full max-w-78 items-center gap-2 rounded-lg bg-foreground p-2 text-background shadow-md',
            showExportHistory && 'flex-wrap',
          )
        "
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
          <Menu
            v-if="showExportHistory"
            align="end"
            side="top"
            :side-offset="10"
            :modal="false"
            :aria-describedby="limitDescription"
            class="border-background/20 bg-foreground text-background"
          >
            <template #trigger>
              <Button
                :ref="trackMenuButton"
                :tooltip="$t('mediaAsset.actions.moreOptions')"
                variant="inverted"
                size="icon-lg"
                type="button"
                :aria-label="$t('mediaAsset.actions.moreOptions')"
                class="hover:bg-background/10"
              >
                <i class="icon-[lucide--ellipsis]" />
              </Button>
            </template>
            <MenuItem
              as-child
              class="aria-disabled:text-background/75 data-highlighted:bg-background/10"
              @select="exportHistory"
            >
              <div
                :aria-disabled="isOverExportLimit || undefined"
                :aria-describedby="limitDescription"
              >
                <i class="icon-[lucide--archive]" aria-hidden="true" />
                {{ $t('assetLineage.export.title') }}
              </div>
            </MenuItem>
          </Menu>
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
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import Message from '@comfyorg/design-system/message/Message'
import { cn } from '@comfyorg/tailwind-utils'
import { useForwardExpose } from 'reka-ui'
import { computed, useId } from 'vue'

import { MAX_HISTORY_EXPORT_FILES } from '@/platform/assets/lineage/exportHistory'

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

const limitId = useId()
const isOverExportLimit = computed(
  () => showExportHistory && count > MAX_HISTORY_EXPORT_FILES,
)
const limitDescription = computed(() =>
  isOverExportLimit.value ? limitId : undefined,
)

const { forwardRef: trackMenuButton, currentElement: menuButton } =
  useForwardExpose()

function exportHistory(event: Event) {
  if (isOverExportLimit.value) {
    event.preventDefault()
    return
  }
  menuButton.value?.focus()
  emit('exportHistory')
}
</script>
