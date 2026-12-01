<template>
  <div
    v-if="visible"
    class="pointer-events-none absolute inset-0 flex flex-col"
    data-testid="blank-canvas-agent"
  >
    <ShellScrim />
    <div class="h-1/4 shrink-0" aria-hidden="true" />
    <div
      class="pointer-events-auto relative mx-auto flex w-full max-w-3xl shrink-0 flex-col items-center gap-4 px-6"
      data-testid="blank-canvas-agent-header"
    >
      <h1 class="m-0 text-center text-2xl font-semibold text-foreground">
        {{ t('agent.greetingQuestion') }}
      </h1>

      <div
        ref="searchRef"
        class="relative w-full max-w-xl"
        @focusin="isListOpen = true"
        @focusout="onSearchFocusOut"
      >
        <InputGroup class="h-12 rounded-full border border-border shadow-md">
          <InputGroupAddon>
            <i class="icon-[lucide--astroid]" aria-hidden="true" />
          </InputGroupAddon>
          <InputGroupInput
            v-model="query"
            class="text-sm"
            :placeholder="t('blankCanvasAgent.placeholder')"
            :aria-label="t('blankCanvasAgent.inputLabel')"
            autocomplete="off"
            data-testid="blank-canvas-agent-input"
            @keydown.enter.prevent="act(enterTarget)"
            @keydown.down.prevent="moveActive(1)"
            @keydown.up.prevent="moveActive(-1)"
            @keydown.escape.prevent="query = ''"
          />
        </InputGroup>

        <BlankCanvasResults
          v-if="hasQuery && isListOpen"
          :query="trimmedQuery"
          :matches
          :list
          :is-searching="isSearching"
          :is-opening-agent="isOpeningAgent"
          :active-target="enterTarget"
          :loading-template-id="loadingTemplateId"
          @mousedown.prevent
          @ask="act({ kind: 'agent' })"
          @open="openTemplate"
          @browse-all="browseAllTemplates"
        />
      </div>
    </div>

    <div class="relative min-h-0 flex-1 overflow-y-auto">
      <div
        class="pointer-events-auto mx-auto flex w-full max-w-3xl flex-col items-center gap-6 px-6 pt-4 pb-16"
      >
        <BlankCanvasTemplateRow
          :loading-template-id="loadingTemplateId"
          @open="openTemplate"
          @start-blank="startBlank"
          @browse-all="browseAllTemplates"
        />
        <BlankCanvasRecents />
      </div>
    </div>

    <PrototypeStatePanel v-if="prototypeStates.enabled" @set-query="setQuery" />
  </div>
</template>

<script setup lang="ts">
import { onClickOutside } from '@vueuse/core'
import { computed, onUnmounted, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import BlankCanvasRecents from './BlankCanvasRecents.vue'
import BlankCanvasResults from './BlankCanvasResults.vue'
import BlankCanvasTemplateRow from './BlankCanvasTemplateRow.vue'
import { useBlankCanvasAgent } from './useBlankCanvasAgent'
import type { BlankCanvasTarget } from './useBlankCanvasSearch'
import { useBlankCanvasSearch } from './useBlankCanvasSearch'
import PrototypeStatePanel from './prototype/PrototypeStatePanel.vue'
import ShellScrim from './prototype/ShellScrim.vue'
import { usePrototypeStates } from './prototype/prototypeStates'
import { useShellTreatment } from './prototype/shellTreatment'

const { t } = useI18n()
const { loadWorkflowTemplate, loadingTemplateId } = useTemplateWorkflows()
const {
  visible,
  activePath,
  canAskAgent,
  isOpeningAgent,
  askAgent,
  startBlank,
  browseAllTemplates
} = useBlankCanvasAgent()

const query = ref('')
const trimmedQuery = computed(() => query.value.trim())
const hasQuery = computed(() => trimmedQuery.value.length > 0)
watch(activePath, () => (query.value = ''))

const isListOpen = ref(false)
const searchRef = useTemplateRef<HTMLElement>('searchRef')
onClickOutside(searchRef, () => (isListOpen.value = false))
watch(query, () => (isListOpen.value = true))

function onSearchFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget
  if (next instanceof Node && searchRef.value?.contains(next)) return
  isListOpen.value = false
}

const { matches, list, isSearching, enterTarget, moveActive } =
  useBlankCanvasSearch(query, canAskAgent)

const prototypeStates = usePrototypeStates()
const { startScreenShown } = useShellTreatment()
watch(visible, (shown) => (startScreenShown.value = shown), { immediate: true })
onUnmounted(() => (startScreenShown.value = false))

function setQuery(next: string): void {
  query.value = next
}

async function openTemplate(template: TemplateInfo): Promise<void> {
  if (loadingTemplateId.value) return
  await loadWorkflowTemplate(template.name, template.sourceModule ?? 'default')
}

async function act(target: BlankCanvasTarget | null): Promise<void> {
  if (!target || !hasQuery.value) return
  if (target.kind === 'agent') await askAgent(query.value)
  else if (target.kind === 'seeAll') await browseAllTemplates()
  else await openTemplate(target.template)
}
</script>
