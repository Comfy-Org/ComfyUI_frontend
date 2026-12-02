<template>
  <div
    class="absolute inset-x-0 top-full z-10 mt-1.5 flex max-h-112 flex-col rounded-xl border border-border bg-popover p-1 text-left shadow-lg"
    role="region"
    :aria-label="t('blankCanvasAgent.results')"
    :aria-busy="isPending"
    data-testid="blank-canvas-agent-results"
  >
    <div
      v-if="isPending"
      role="status"
      :class="resultRowClass"
      data-testid="blank-canvas-agent-finding"
    >
      <span :class="resultRowLeadingClass(true)" aria-hidden="true">
        <i class="icon-[lucide--loader-circle] animate-spin" />
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="truncate text-sm text-muted-foreground">
          {{ t('blankCanvasAgent.finding') }}
        </span>
      </span>
    </div>

    <BlankCanvasResultsBody
      v-else
      :list
      :matches
      :active-target
      :loading-template-id
      @open="emit('open', $event)"
      @open-saved="emit('openSaved', $event)"
    />

    <BlankCanvasResultsFooter
      v-if="!isPending"
      :query
      :divided="hasRows"
      :can-ask-agent
      :is-opening-agent
      :see-all-active="isActive(SEE_ALL)"
      :agent-active="isActive(AGENT)"
      @browse-all="emit('browseAll')"
      @ask="emit('ask')"
    />
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import BlankCanvasResultsBody from './BlankCanvasResultsBody.vue'
import { resultRowClass, resultRowLeadingClass } from './resultRowStyles'
import BlankCanvasResultsFooter from './BlankCanvasResultsFooter.vue'
import type { TemplateMatchResult } from './templateMatch'
import type {
  BlankCanvasResultList,
  BlankCanvasTarget,
  SavedWorkflowRow
} from './useBlankCanvasSearch'
import { sameTarget } from './useBlankCanvasSearch'

const {
  query,
  matches,
  list,
  isPending,
  canAskAgent,
  activeTarget,
  loadingTemplateId = null
} = defineProps<{
  query: string
  matches: TemplateMatchResult['matches']
  list: BlankCanvasResultList
  isPending: boolean
  canAskAgent: boolean
  isOpeningAgent: boolean
  activeTarget: BlankCanvasTarget | null
  loadingTemplateId?: string | null
}>()

const emit = defineEmits<{
  ask: []
  open: [template: TemplateInfo]
  openSaved: [row: SavedWorkflowRow]
  browseAll: []
}>()

const { t } = useI18n()

const AGENT: BlankCanvasTarget = { kind: 'agent' }
const SEE_ALL: BlankCanvasTarget = { kind: 'seeAll' }

const hasRows = computed(() =>
  list.targets.some(
    (target) => target.kind === 'template' || target.kind === 'saved'
  )
)

function isActive(target: BlankCanvasTarget): boolean {
  return sameTarget(activeTarget, target)
}
</script>
