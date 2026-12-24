<template>
  <Badge variant="compact" severity="secondary" class="gap-1.5 bg-white/8">
    <template v-if="badge.kind === 'edited' || badge.kind === 'unchecked'">
      <span class="sr-only">
        {{
          badge.kind === 'edited'
            ? t('assetLineage.versionEdited', { version: badge.version })
            : t('assetLineage.versionNotChecked', { version: badge.version })
        }}
      </span>
      <span aria-hidden="true">
        {{ t('assetLineage.version', { version: badge.version }) }}
      </span>
      <span aria-hidden="true" class="h-3 w-px bg-white/20" />
      <span aria-hidden="true">
        {{
          badge.kind === 'edited'
            ? t('assetLineage.edited')
            : t('assetLineage.notChecked')
        }}
      </span>
      <TextTooltip
        v-if="badge.kind === 'edited'"
        :text="t('assetLineage.editedVersionsHelp')"
      >
        <button
          type="button"
          class="-mr-1 flex cursor-help appearance-none rounded-full border-none bg-transparent p-0.5 text-white/70 hover:text-white focus-visible:ring-1 focus-visible:ring-white"
          :aria-label="t('assetLineage.aboutEditedVersions')"
        >
          <i class="icon-[lucide--info] size-3" aria-hidden="true" />
        </button>
      </TextTooltip>
    </template>
    <template v-else>{{ label }}</template>
  </Badge>
</template>

<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { WorkflowBadge } from '@/platform/assets/lineage/ranWorkflow'

const { badge } = defineProps<{ badge: WorkflowBadge }>()

const { t } = useI18n()

const label = computed(() => {
  if (badge.kind === 'unavailable') return t('assetLineage.unavailable')
  if (badge.kind === 'unsaved') return t('assetLineage.unsavedWorkflow')
  return t('assetLineage.version', { version: badge.version })
})
</script>
