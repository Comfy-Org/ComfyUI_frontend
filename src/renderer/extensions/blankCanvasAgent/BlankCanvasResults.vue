<template>
  <div
    class="absolute inset-x-0 top-full z-10 mt-2 flex max-h-96 flex-col overflow-y-auto rounded-lg border border-border bg-background p-1 text-left shadow-lg"
    role="region"
    :aria-label="t('blankCanvasAgent.results')"
    :aria-busy="isLoading"
    data-testid="blank-canvas-agent-results"
  >
    <p
      v-if="isLoading"
      class="m-0 px-2 py-1.5 text-xs text-muted-foreground"
      data-testid="blank-canvas-agent-loading"
    >
      {{ t('blankCanvasAgent.loadingTemplates') }}
    </p>
    <p v-if="noMatch" class="m-0 px-2 py-1.5 text-xs text-muted-foreground">
      {{ t('blankCanvasAgent.noMatch') }}
    </p>

    <BlankCanvasAgentRow
      v-if="list.agent === 'first'"
      :query
      :active="isActive(AGENT)"
      :disabled="isOpeningAgent"
      @ask="emit('ask')"
    />

    <BlankCanvasTemplateResult
      v-if="list.topHit"
      :key="list.topHit.name"
      :template="list.topHit"
      :coverage="coverageOf(list.topHit)"
      :active="isActiveTemplate(list.topHit)"
      :loading="loadingTemplateId === list.topHit.name"
      @select="list.topHit && emit('open', list.topHit)"
    />

    <section
      v-for="section in sections"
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

    <div
      v-if="!isLoading"
      class="mt-1 flex flex-col border-t border-border pt-1"
    >
      <BlankCanvasResultRow
        :active="isActive(SEE_ALL)"
        :hint="t('blankCanvasAgent.browseAll')"
        data-testid="blank-canvas-agent-see-all"
        @select="emit('browseAll')"
      >
        <template #leading>
          <i class="icon-[lucide--search] text-muted-foreground" />
        </template>
        <template #title>
          {{ t('blankCanvasAgent.seeAllResults') }}
        </template>
      </BlankCanvasResultRow>
      <BlankCanvasAgentRow
        v-if="list.agent === 'last'"
        after-match
        :query
        :active="isActive(AGENT)"
        :disabled="isOpeningAgent"
        @ask="emit('ask')"
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import BlankCanvasAgentRow from './BlankCanvasAgentRow.vue'
import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import BlankCanvasTemplateResult from './BlankCanvasTemplateResult.vue'
import type { TemplateMatchResult } from './templateMatch'
import type {
  BlankCanvasResultList,
  BlankCanvasTarget
} from './useBlankCanvasSearch'
import { sameTarget } from './useBlankCanvasSearch'

const {
  query,
  matches,
  list,
  isLoading,
  activeTarget,
  loadingTemplateId = null
} = defineProps<{
  query: string
  matches: TemplateMatchResult['matches']
  list: BlankCanvasResultList
  isLoading: boolean
  isOpeningAgent: boolean
  activeTarget: BlankCanvasTarget | null
  loadingTemplateId?: string | null
}>()

const emit = defineEmits<{
  ask: []
  open: [template: TemplateInfo]
  browseAll: []
}>()

const { t } = useI18n()

const AGENT: BlankCanvasTarget = { kind: 'agent' }
const SEE_ALL: BlankCanvasTarget = { kind: 'seeAll' }
const sectionLabelClass =
  'm-0 px-2 pt-2 pb-1 text-xs font-normal tracking-wide text-muted-foreground uppercase'

const noMatch = computed(() => !isLoading && matches.length === 0)

const sections = computed(() =>
  [
    {
      key: 'workflows',
      label: t('blankCanvasAgent.workflows'),
      templates: list.workflows
    },
    { key: 'apps', label: t('blankCanvasAgent.apps'), templates: list.apps }
  ].filter((section) => section.templates.length > 0)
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
