<template>
  <div class="flex min-h-0 flex-col overflow-y-auto">
    <h2 v-if="!hasRows" role="status" :class="sectionLabelClass(true)">
      {{ t('blankCanvasAgent.noMatches') }}
    </h2>
    <section v-if="list.recent.length" class="flex flex-col">
      <h2 :class="sectionLabelClass(true)">
        {{ t('blankCanvasAgent.recent') }}
      </h2>
      <BlankCanvasSavedResult
        v-for="row in list.recent"
        :key="row.key"
        :row
        :active="isActive({ kind: 'saved', row })"
        follows-pointer
        @hover="highlight({ kind: 'saved', row })"
        @select="emit('openSaved', row)"
      />
    </section>

    <section v-if="list.workflows.length" class="flex flex-col">
      <h2 :class="sectionLabelClass(!list.recent.length)">
        {{ t('blankCanvasAgent.templates') }}
      </h2>
      <BlankCanvasTemplateResult
        v-for="template in list.workflows"
        :key="template.name"
        :template
        :active="isActiveTemplate(template)"
        :loading="loadingTemplateId === template.name"
        follows-pointer
        @hover="highlight({ kind: 'template', template })"
        @select="emit('open', template)"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { HIGHLIGHT_TARGET } from './resultHighlight'
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import BlankCanvasSavedResult from './BlankCanvasSavedResult.vue'
import BlankCanvasTemplateResult from './BlankCanvasTemplateResult.vue'
import type {
  BlankCanvasResultList,
  BlankCanvasTarget,
  SavedWorkflowRow
} from './useBlankCanvasSearch'
import { usePrototypeStates } from './prototype/prototypeStates'
import { useSectionLabelClass } from './sectionLabel'
import { sameTarget } from './useBlankCanvasSearch'

const {
  list,
  activeTarget,
  loadingTemplateId = null
} = defineProps<{
  list: BlankCanvasResultList
  activeTarget: BlankCanvasTarget | null
  loadingTemplateId?: string | null
}>()

const emit = defineEmits<{
  open: [template: TemplateInfo]
  openSaved: [row: SavedWorkflowRow]
}>()

const { t } = useI18n()
const highlight = inject(HIGHLIGHT_TARGET, () => {})

const labelClass = useSectionLabelClass()
const { version } = usePrototypeStates()
/**
 * The first header sits at the menu's top inset; later ones get a section gap.
 * Version B starts the label on the thumbnails' left edge (the rows' pl-1.5).
 */
function sectionLabelClass(first: boolean): string {
  return cn(
    labelClass.value,
    'pb-1',
    version.value === 'b' ? 'pr-2 pl-1.5' : 'px-2',
    first ? 'pt-2' : 'pt-5'
  )
}

const hasRows = computed(() =>
  list.targets.some(
    (target) => target.kind === 'template' || target.kind === 'saved'
  )
)

function isActive(target: BlankCanvasTarget): boolean {
  return sameTarget(activeTarget, target)
}

function isActiveTemplate(template: TemplateInfo): boolean {
  return isActive({ kind: 'template', template })
}
</script>
