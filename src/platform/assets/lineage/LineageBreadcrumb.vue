<template>
  <nav
    :aria-label="t('assetLineage.openedFiles')"
    class="flex items-center gap-2 px-5 pt-3 text-xs"
  >
    <Button
      variant="muted-textonly"
      size="icon-sm"
      :aria-label="t('assetLineage.back')"
      @click="trail = trail.slice(0, -1)"
    >
      <i class="icon-[lucide--chevron-left]" />
    </Button>
    <ol class="m-0 flex min-w-0 list-none items-center gap-1 p-0">
      <li
        v-for="(name, at) in names"
        :key="at"
        class="flex min-w-0 items-center gap-1"
      >
        <i
          v-if="at > 0"
          class="icon-[lucide--chevron-right] size-3 text-white/70"
          aria-hidden="true"
        />
        <span v-if="at === trail.length" aria-current="page" class="truncate">
          {{ name }}
        </span>
        <Button
          v-else
          variant="muted-textonly"
          size="unset"
          class="block min-w-0 truncate text-xs font-normal text-white/70 hover:text-white"
          :title="name"
          @click="trail = trail.slice(0, at)"
        >
          {{ name }}
        </Button>
      </li>
    </ol>
  </nav>
</template>

<script setup lang="ts">
import { getAssetDisplayName } from '@comfyorg/assets-core/metadata'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { countRecords } from '@/platform/assets/lineage/lineageSources'
import type { LineageStep } from '@/platform/assets/lineage/lineageTrail'
import { useSameContentLabel } from '@/platform/assets/lineage/useSameContentLabel'

const { root } = defineProps<{ root: AssetItem }>()
const trail = defineModel<LineageStep[]>('trail', { required: true })

const { t } = useI18n()
const sameContentLabel = useSameContentLabel()

function stepName(step: LineageStep) {
  if (step.kind === 'file') return getAssetDisplayName(step.asset)
  return sameContentLabel(countRecords(step.input.groups), step.input.truncated)
}

const names = computed(() => [
  getAssetDisplayName(root),
  ...trail.value.map(stepName),
])
</script>
