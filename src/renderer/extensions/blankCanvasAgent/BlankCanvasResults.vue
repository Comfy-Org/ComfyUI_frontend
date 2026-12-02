<template>
  <div
    :class="
      cn('flex w-full flex-col gap-4', noMatch && 'mx-auto max-w-xl gap-2')
    "
    role="region"
    :aria-label="t('blankCanvasAgent.results')"
    :aria-busy="isSearching"
  >
    <p v-if="noMatch" class="m-0 px-2 text-xs text-muted-foreground">
      {{ t('blankCanvasAgent.noMatch') }}
    </p>

    <BlankCanvasAgentRow
      v-if="agentPosition === 'first'"
      :query
      :active="isActive(AGENT)"
      :disabled="isOpeningAgent"
      @ask="emit('ask')"
    />

    <section v-if="best" class="flex flex-col gap-2">
      <h2 :class="sectionLabelClass">
        {{ t('blankCanvasAgent.templates') }}
      </h2>
      <BlankCanvasTemplateCard
        :key="best.template.name"
        class="w-56"
        :template="best.template"
        best
        :coverage="best.coverage"
        show-needs
        :active="isActiveTemplate(best.template)"
        :loading="loadingTemplateId === best.template.name"
        @select="emit('open', best.template)"
      />
    </section>

    <BlankCanvasAgentRow
      v-if="agentPosition === 'afterBest'"
      after-match
      :query
      :active="isActive(AGENT)"
      :disabled="isOpeningAgent"
      @ask="emit('ask')"
    />

    <section v-if="others.length" class="flex flex-col gap-2">
      <h2 :class="sectionLabelClass">
        {{ t('blankCanvasAgent.alsoTry') }}
      </h2>
      <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <BlankCanvasTemplateCard
          v-for="match in others"
          :key="match.template.name"
          :template="match.template"
          :coverage="match.coverage"
          :active="isActiveTemplate(match.template)"
          :loading="loadingTemplateId === match.template.name"
          @select="emit('open', match.template)"
        />
      </div>
    </section>

    <div v-if="noMatch" class="flex flex-wrap gap-1">
      <Button
        variant="muted-textonly"
        size="sm"
        data-testid="blank-canvas-agent-start-blank"
        @click="emit('startBlank')"
      >
        <i class="icon-[lucide--plus] size-3.5" />
        {{ t('blankCanvasAgent.startBlank') }}
      </Button>
      <Button
        variant="muted-textonly"
        size="sm"
        data-testid="blank-canvas-agent-browse-all"
        @click="emit('browseAll')"
      >
        <i class="icon-[lucide--layout-grid] size-3.5" />
        {{ t('blankCanvasAgent.browseAll') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'

import BlankCanvasAgentRow from './BlankCanvasAgentRow.vue'
import BlankCanvasTemplateCard from './BlankCanvasTemplateCard.vue'
import type { TemplateMatchResult } from './templateMatch'
import type { BlankCanvasTarget } from './useBlankCanvasSearch'
import { sameTarget } from './useBlankCanvasSearch'

/** DES-1383 prototype: what shows under the blank canvas prompt while typing. */
const {
  query,
  matches,
  strong,
  isSearching,
  canAskAgent,
  activeTarget,
  loadingTemplateId = null
} = defineProps<{
  query: string
  matches: TemplateMatchResult['matches']
  strong: boolean
  isSearching: boolean
  canAskAgent: boolean
  isOpeningAgent: boolean
  /** The option Enter acts on: the first one, or the one picked with the arrow keys. */
  activeTarget: BlankCanvasTarget | null
  loadingTemplateId?: string | null
}>()

const emit = defineEmits<{
  ask: []
  open: [template: TemplateInfo]
  startBlank: []
  browseAll: []
}>()

const { t } = useI18n()

const AGENT: BlankCanvasTarget = { kind: 'agent' }
const sectionLabelClass =
  'm-0 px-2 text-xs font-normal tracking-wide text-muted-foreground uppercase'

const best = computed(() => matches[0])
const others = computed(() => matches.slice(1))
const noMatch = computed(() => !isSearching && matches.length === 0)

/** Where the agent row sits: before the templates, after a strong match, or not at all. */
const agentPosition = computed(() => {
  if (!canAskAgent) return 'none'
  if (best.value && strong) return 'afterBest'
  return best.value || noMatch.value ? 'first' : 'none'
})

function isActive(target: BlankCanvasTarget): boolean {
  return sameTarget(activeTarget, target)
}

function isActiveTemplate(template: TemplateInfo): boolean {
  return isActive({ kind: 'template', template })
}
</script>
