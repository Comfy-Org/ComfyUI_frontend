<template>
  <div
    v-if="visible"
    class="pointer-events-none absolute inset-0 flex flex-col"
    data-testid="blank-canvas-agent"
    :data-look="look"
  >
    <div class="flex min-h-0 flex-1 overflow-y-auto">
      <div
        :class="
          cn(
            'pointer-events-auto mx-auto flex w-full max-w-3xl flex-col items-center gap-4 px-6 pb-16',
            hasQuery ? 'pt-[18vh]' : 'my-auto pt-16'
          )
        "
      >
        <h1 class="m-0 text-center text-2xl font-semibold text-foreground">
          {{ t('agent.greetingQuestion') }}
        </h1>

        <InputGroup
          class="h-12 max-w-xl rounded-full border border-border shadow-md"
        >
          <InputGroupAddon>
            <i class="icon-[lucide--astroid]" aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            v-model="query"
            class="text-sm"
            :placeholder="t('blankCanvasAgent.placeholder')"
            :aria-label="t('blankCanvasAgent.inputLabel')"
            :aria-controls="hasQuery ? resultsId : undefined"
            autocomplete="off"
            data-testid="blank-canvas-agent-input"
            @keydown.enter.prevent="onEnter"
            @keydown.down.prevent="moveActive(1)"
            @keydown.up.prevent="moveActive(-1)"
            @keydown.escape.prevent="query = ''"
          />
          <InputGroupAddon v-if="hasQuery" align="inline-end">
            <InputGroupButton
              variant="inverted"
              size="sm"
              class="rounded-full font-medium"
              :disabled="isOpeningAgent || isTemplateLoading"
              data-testid="blank-canvas-agent-enter"
              @click="onEnter"
            >
              <i class="icon-[lucide--corner-down-left] size-3.5" />
              {{ enterLabel }}
            </InputGroupButton>
          </InputGroupAddon>
        </InputGroup>

        <!-- Typing: template matches and the agent row -->
        <div
          v-if="hasQuery"
          :id="resultsId"
          class="flex w-full flex-col gap-4"
          role="region"
          :aria-label="t('blankCanvasAgent.results')"
          :aria-busy="isSearching"
        >
          <template v-if="!isSearching && matches.length === 0">
            <div class="mx-auto flex w-full max-w-xl flex-col gap-2">
              <p class="m-0 px-1 text-xs text-muted-foreground">
                {{ t('blankCanvasAgent.noMatch') }}
              </p>
              <BlankCanvasAgentRow
                v-if="canAskAgent"
                :query="trimmedQuery"
                :active="activeIndex === agentIndex"
                :disabled="isOpeningAgent"
                @ask="askAgent(query)"
              />
              <div class="flex flex-wrap gap-1">
                <Button
                  variant="muted-textonly"
                  size="sm"
                  data-testid="blank-canvas-agent-start-blank"
                  @click="startBlank"
                >
                  <i class="icon-[lucide--plus] size-3.5" />
                  {{ t('blankCanvasAgent.startBlank') }}
                </Button>
                <Button
                  variant="muted-textonly"
                  size="sm"
                  data-testid="blank-canvas-agent-browse-all"
                  @click="browseAllTemplates"
                >
                  <i class="icon-[lucide--layout-grid] size-3.5" />
                  {{ t('blankCanvasAgent.browseAll') }}
                </Button>
              </div>
            </div>
          </template>

          <template v-else-if="matches.length > 0">
            <BlankCanvasAgentRow
              v-if="canAskAgent && !strong"
              :query="trimmedQuery"
              :active="activeIndex === agentIndex"
              :disabled="isOpeningAgent"
              @ask="askAgent(query)"
            />

            <section class="flex flex-col gap-2">
              <h2 :class="sectionLabelClass">
                {{ t('blankCanvasAgent.templates') }}
              </h2>
              <BlankCanvasTemplateCard
                :key="matches[0].template.name"
                class="w-56"
                :template="matches[0].template"
                best
                :coverage="matches[0].coverage"
                show-needs
                :active="activeIndex === templateIndex(0)"
                :loading="loadingTemplateId === matches[0].template.name"
                @select="openTemplate(matches[0].template)"
              />
            </section>

            <BlankCanvasAgentRow
              v-if="canAskAgent && strong"
              after-match
              :query="trimmedQuery"
              :active="activeIndex === agentIndex"
              :disabled="isOpeningAgent"
              @ask="askAgent(query)"
            />

            <section v-if="matches.length > 1" class="flex flex-col gap-2">
              <h2 :class="sectionLabelClass">
                {{ t('blankCanvasAgent.alsoTry') }}
              </h2>
              <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
                <BlankCanvasTemplateCard
                  v-for="(match, index) in matches.slice(1)"
                  :key="match.template.name"
                  :template="match.template"
                  :coverage="match.coverage"
                  :active="activeIndex === templateIndex(index + 1)"
                  :loading="loadingTemplateId === match.template.name"
                  @select="openTemplate(match.template)"
                />
              </div>
            </section>
          </template>
        </div>

        <!-- Empty, V16: a link under the bar -->
        <Button
          v-else-if="look === 'V16'"
          variant="muted-textonly"
          size="sm"
          data-testid="blank-canvas-agent-start-blank"
          @click="startBlank"
        >
          <i class="icon-[lucide--plus] size-3.5" />
          {{ t('blankCanvasAgent.startBlank') }}
        </Button>

        <!-- Empty, V15: template cards and a Blank canvas card -->
        <section v-else class="mt-4 flex w-full flex-col gap-2">
          <Button
            variant="link"
            size="link"
            class="self-start px-2 text-xs"
            data-testid="blank-canvas-agent-browse-all"
            @click="browseAllTemplates"
          >
            {{ t('blankCanvasAgent.templates') }}
            <i class="icon-[lucide--chevron-right] size-3.5" />
          </Button>
          <div class="grid grid-cols-3 gap-2 md:grid-cols-5">
            <template v-if="templatesStore.isLoaded">
              <BlankCanvasTemplateCard
                v-for="template in starterTemplates.slice(0, 4)"
                :key="template.name"
                :template
                :loading="loadingTemplateId === template.name"
                @select="openTemplate(template)"
              />
            </template>
            <template v-else>
              <Skeleton
                v-for="n in 4"
                :key="n"
                class="aspect-48/27 w-full rounded-lg"
              />
            </template>
            <CardContainer
              size="auto"
              variant="outline"
              rounded="lg"
              role="button"
              tabindex="0"
              class="min-w-0 gap-2 border-dashed p-2 hover:bg-secondary/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
              data-testid="blank-canvas-agent-blank-card"
              @click="startBlank"
              @keydown.enter.prevent="startBlank"
              @keydown.space.prevent="startBlank"
            >
              <template #top>
                <CardTop
                  ratio="landscape"
                  class="flex items-center justify-center"
                >
                  <i
                    class="icon-[lucide--plus] size-5 text-muted-foreground"
                    aria-hidden="true"
                  />
                </CardTop>
              </template>
              <template #bottom>
                <CardBottom :full-height="false" class="flex flex-col gap-1">
                  <span class="text-sm font-medium">
                    {{ t('blankCanvasAgent.blankCanvas') }}
                  </span>
                  <span class="text-xs text-muted-foreground">
                    {{ t('blankCanvasAgent.startFromScratch') }}
                  </span>
                </CardBottom>
              </template>
            </CardContainer>
          </div>
        </section>
      </div>
    </div>

    <!-- Empty, V16: the template band at the bottom -->
    <section
      v-if="look === 'V16' && !hasQuery"
      class="pointer-events-auto flex shrink-0 flex-col items-center gap-3 bg-background/80 px-6 pt-4 pb-5 backdrop-blur-sm"
      data-testid="blank-canvas-agent-template-band"
    >
      <h2 class="m-0 text-xs font-normal text-muted-foreground">
        {{ t('blankCanvasAgent.orStartFromTemplate') }}
      </h2>
      <div class="grid w-full max-w-6xl grid-cols-4 gap-2 lg:grid-cols-8">
        <template v-if="templatesStore.isLoaded">
          <BlankCanvasTemplateCard
            v-for="template in starterTemplates"
            :key="template.name"
            :template
            subtitle=""
            :loading="loadingTemplateId === template.name"
            @select="openTemplate(template)"
          />
        </template>
        <template v-else>
          <Skeleton
            v-for="n in 8"
            :key="n"
            class="aspect-48/27 w-full rounded-lg"
          />
        </template>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { refDebounced } from '@vueuse/core'
import { computed, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Button from '@comfyorg/design-system/button/Button'
import CardBottom from '@comfyorg/design-system/content-card/CardBottom'
import CardContainer from '@comfyorg/design-system/content-card/CardContainer'
import CardTop from '@comfyorg/design-system/content-card/CardTop'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import InputGroupButton from '@comfyorg/design-system/input-group/InputGroupButton'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import { createTemplateSearchIndex } from '@comfyorg/shared-frontend-utils/templateSearch'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import {
  isTemplateVisibleForDistributions,
  templateDistributions
} from '@/platform/workflow/templates/composables/useTemplateFiltering'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

import BlankCanvasAgentRow from './BlankCanvasAgentRow.vue'
import BlankCanvasTemplateCard from './BlankCanvasTemplateCard.vue'
import { matchTemplates } from './templateMatch'
import { useBlankCanvasAgent } from './useBlankCanvasAgent'

const SEARCH_DEBOUNCE_MS = 200
const STARTER_COUNT = 8

const { t } = useI18n()
const templatesStore = useWorkflowTemplatesStore()
const systemStatsStore = useSystemStatsStore()
const { loadWorkflowTemplate, loadingTemplateId } = useTemplateWorkflows()
const {
  visible,
  look,
  activePath,
  canAskAgent,
  isOpeningAgent,
  askAgent,
  startBlank,
  browseAllTemplates
} = useBlankCanvasAgent()

const resultsId = useId()
const sectionLabelClass = 'm-0 px-1 text-xs font-normal text-muted-foreground'

const query = ref('')
const debouncedQuery = refDebounced(query, SEARCH_DEBOUNCE_MS)
const trimmedQuery = computed(() => query.value.trim())
const hasQuery = computed(() => trimmedQuery.value.length > 0)
const isSearching = computed(
  () => query.value.trim() !== debouncedQuery.value.trim()
)
const isTemplateLoading = computed(() => loadingTemplateId.value !== null)
// One instance serves every tab, so a new tab starts with an empty bar.
watch(activePath, () => (query.value = ''))

onMounted(() => {
  if (!templatesStore.isLoaded) void templatesStore.loadWorkflowTemplates()
})

const visibleTemplates = computed(() => {
  const distributions = templateDistributions(
    systemStatsStore.systemStats?.system.os
  )
  return templatesStore.enhancedTemplates.filter((template) =>
    isTemplateVisibleForDistributions(template, distributions)
  )
})
const searchIndex = computed(() =>
  createTemplateSearchIndex(visibleTemplates.value)
)

const result = computed(() =>
  matchTemplates(
    searchIndex.value,
    (name) => templatesStore.getTemplateByName(name),
    debouncedQuery.value
  )
)
const matches = computed(() => result.value.matches)
const strong = computed(() => result.value.strong)

const starterTemplates = computed(() =>
  resolveCuratedTemplates(templatesStore, STARTER_COUNT)
)

// Arrow keys move through the agent row (-1 when shown first) and templates.
const activeIndex = ref<number | null>(null)
watch(debouncedQuery, () => (activeIndex.value = null))

const agentFirst = computed(() => canAskAgent.value && !strong.value)
const navigableCount = computed(
  () => matches.value.length + (canAskAgent.value ? 1 : 0)
)
function templateIndex(matchIndex: number): number {
  if (agentFirst.value) return matchIndex + 1
  if (canAskAgent.value && matchIndex > 0) return matchIndex + 1
  return matchIndex
}
const agentIndex = computed(() => {
  if (!canAskAgent.value) return -1
  return agentFirst.value ? 0 : 1
})

function moveActive(step: 1 | -1): void {
  const count = navigableCount.value
  if (count === 0) return
  const current = activeIndex.value ?? (step === 1 ? -1 : count)
  activeIndex.value = (current + step + count) % count
}

const enterLabel = computed(() => {
  const index = activeIndex.value
  if (index !== null && index !== agentIndex.value)
    return t('blankCanvasAgent.open')
  if (index === agentIndex.value) return t('blankCanvasAgent.askAgent')
  if (canAskAgent.value && !strong.value) return t('blankCanvasAgent.askAgent')
  return t('blankCanvasAgent.openBestMatch')
})

function matchAt(navIndex: number) {
  return matches.value.find((_, index) => templateIndex(index) === navIndex)
}

async function openTemplate(template: TemplateInfo): Promise<void> {
  if (isTemplateLoading.value) return
  await loadWorkflowTemplate(template.name, template.sourceModule ?? 'default')
}

async function onEnter(): Promise<void> {
  if (!hasQuery.value) return
  const index = activeIndex.value
  if (index !== null && index !== agentIndex.value) {
    const match = matchAt(index)
    if (match) return openTemplate(match.template)
  }
  const best = matches.value[0]
  const wantsAgent =
    canAskAgent.value &&
    (index === agentIndex.value || !strong.value || best === undefined)
  if (wantsAgent) {
    await askAgent(query.value)
    return
  }
  if (best) await openTemplate(best.template)
}
</script>
