<template>
  <div
    v-if="rows.length"
    :class="resultsMenuClass"
    role="region"
    :aria-label="t('blankCanvasAgent.recent')"
    data-testid="blank-canvas-agent-recent-dropdown"
  >
    <h2 :class="cn(sectionLabelClass, 'px-2 pt-2 pb-1')">
      {{ t('blankCanvasAgent.recent') }}
    </h2>
    <BlankCanvasSavedResult
      v-for="row in rows"
      :key="row.key"
      :row
      @select="emit('openSaved', row)"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import BlankCanvasSavedResult from './BlankCanvasSavedResult.vue'
import { resultsMenuClass } from './resultRowStyles'
import { useSectionLabelClass } from './sectionLabel'
import type { SavedWorkflowRow } from './useBlankCanvasSearch'
import { useSavedWorkflows } from './useSavedWorkflows'

const DROPDOWN_ROWS = 5

const emit = defineEmits<{ openSaved: [row: SavedWorkflowRow] }>()

const { t } = useI18n()
const sectionLabelClass = useSectionLabelClass()
const { saved } = useSavedWorkflows()
const rows = computed(() => saved.value.slice(0, DROPDOWN_ROWS))
</script>
