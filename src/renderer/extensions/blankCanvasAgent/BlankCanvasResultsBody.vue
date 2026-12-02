<template>
  <div class="flex min-h-0 flex-col overflow-y-auto">
    <h2 v-if="!hasRows" role="status" :class="cn(sectionLabelClass, 'pt-2')">
      {{ t('blankCanvasAgent.noMatches') }}
    </h2>
    <BlankCanvasTemplateResult
      v-if="list.topHit"
      :key="list.topHit.name"
      :template="list.topHit"
      best
      :active="isActiveTemplate(list.topHit)"
      :loading="loadingTemplateId === list.topHit.name"
      @select="list.topHit && emit('open', list.topHit)"
    />

    <section
      v-for="section in templateSections"
      :key="section.key"
      class="flex flex-col"
    >
      <h2 :class="sectionLabelClass">{{ section.label }}</h2>
      <BlankCanvasTemplateResult
        v-for="template in section.templates"
        :key="template.name"
        :template
        :coverage="coverageOf(template)"
        :active="isActiveTemplate(template)"
        :loading="loadingTemplateId === template.name"
        @select="emit('open', template)"
      />
    </section>

    <section v-if="list.recent.length" class="flex flex-col">
      <h2 :class="sectionLabelClass">{{ t('blankCanvasAgent.recent') }}</h2>
      <BlankCanvasSavedResult
        v-for="row in list.recent"
        :key="row.key"
        :row
        :active="isActive({ kind: 'saved', row })"
        @select="emit('openSaved', row)"
      />
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import BlankCanvasSavedResult from './BlankCanvasSavedResult.vue'
import BlankCanvasTemplateResult from './BlankCanvasTemplateResult.vue'
import type { TemplateMatchResult } from './templateMatch'
import type {
  BlankCanvasResultList,
  BlankCanvasTarget,
  SavedWorkflowRow
} from './useBlankCanvasSearch'
import { useSectionLabelClass } from './sectionLabel'
import { sameTarget } from './useBlankCanvasSearch'

const {
  list,
  matches,
  activeTarget,
  loadingTemplateId = null
} = defineProps<{
  list: BlankCanvasResultList
  matches: TemplateMatchResult['matches']
  activeTarget: BlankCanvasTarget | null
  loadingTemplateId?: string | null
}>()

const emit = defineEmits<{
  open: [template: TemplateInfo]
  openSaved: [row: SavedWorkflowRow]
}>()

const { t } = useI18n()

const labelClass = useSectionLabelClass()
const sectionLabelClass = computed(() => cn(labelClass.value, 'px-2 pt-5 pb-1'))

const templateSections = computed(() =>
  [
    {
      key: 'workflows',
      label: t('blankCanvasAgent.workflows'),
      templates: list.workflows
    },
    { key: 'apps', label: t('blankCanvasAgent.apps'), templates: list.apps }
  ].filter((section) => section.templates.length > 0)
)

const hasRows = computed(() =>
  list.targets.some(
    (target) => target.kind === 'template' || target.kind === 'saved'
  )
)

const coverageByName = computed(
  () => new Map(matches.map((match) => [match.template.name, match.coverage]))
)

function coverageOf(template: TemplateInfo): number | undefined {
  return coverageByName.value.get(template.name)
}

function isActive(target: BlankCanvasTarget): boolean {
  return sameTarget(activeTarget, target)
}

function isActiveTemplate(template: TemplateInfo): boolean {
  return isActive({ kind: 'template', template })
}
</script>
