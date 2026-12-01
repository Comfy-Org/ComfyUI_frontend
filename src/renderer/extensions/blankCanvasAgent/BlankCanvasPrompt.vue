<template>
  <div
    v-if="visible"
    class="pointer-events-none absolute inset-0 flex flex-col"
    data-testid="blank-canvas-agent"
    :data-look="look"
  >
    <!--
      The title and bar sit at a fixed anchor (a quarter of the way down), so
      they never move between the empty, typing and no-match states. Content
      below grows downward and scrolls on its own.
    -->
    <ShellScrim />
    <div class="h-1/4 shrink-0" aria-hidden="true" />
    <div
      class="pointer-events-auto relative mx-auto flex w-full max-w-3xl shrink-0 flex-col items-center gap-4 px-6"
      data-testid="blank-canvas-agent-header"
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
          autocomplete="off"
          data-testid="blank-canvas-agent-input"
          @keydown.enter.prevent="act(enterTarget)"
          @keydown.down.prevent="moveActive(1)"
          @keydown.up.prevent="moveActive(-1)"
          @keydown.left="onAcross($event, -1)"
          @keydown.right="onAcross($event, 1)"
          @keydown.escape.prevent="query = ''"
        />
        <InputGroupAddon v-if="hasQuery && enterTarget" align="inline-end">
          <InputGroupButton
            variant="inverted"
            size="sm"
            class="rounded-full font-medium"
            :disabled="isBusy"
            data-testid="blank-canvas-agent-enter"
            @click="act(enterTarget)"
          >
            <i class="icon-[lucide--corner-down-left] size-3.5" />
            {{ enterLabel }}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>

    <div class="relative min-h-0 flex-1 overflow-y-auto">
      <div
        class="pointer-events-auto mx-auto flex w-full max-w-3xl flex-col items-center gap-6 px-6 pt-4 pb-16"
      >
        <BlankCanvasResults
          v-if="hasQuery"
          :query="trimmedQuery"
          :matches
          :strong
          :is-searching="isSearching"
          :can-ask-agent="canAskAgent"
          :is-opening-agent="isOpeningAgent"
          :active-target="enterTarget"
          :loading-template-id="loadingTemplateId"
          @ask="act({ kind: 'agent' })"
          @open="openTemplate"
          @start-blank="startBlank"
          @browse-all="browseAllTemplates"
        />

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

        <template v-else>
          <BlankCanvasTemplateRow
            :loading-template-id="loadingTemplateId"
            @open="openTemplate"
            @start-blank="startBlank"
            @browse-all="browseAllTemplates"
          />
          <BlankCanvasRecents />
        </template>
      </div>
    </div>

    <BlankCanvasTemplateBand
      v-if="look === 'V16' && !hasQuery"
      :loading-template-id="loadingTemplateId"
      @open="openTemplate"
    />

    <PrototypeStatePanel v-if="prototypeStates.enabled" @set-query="setQuery" />
  </div>
</template>

<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import InputGroup from '@comfyorg/design-system/input-group/InputGroup'
import InputGroupAddon from '@comfyorg/design-system/input-group/InputGroupAddon'
import InputGroupButton from '@comfyorg/design-system/input-group/InputGroupButton'
import InputGroupInput from '@comfyorg/design-system/input-group/InputGroupInput'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import BlankCanvasRecents from './BlankCanvasRecents.vue'
import BlankCanvasResults from './BlankCanvasResults.vue'
import BlankCanvasTemplateBand from './BlankCanvasTemplateBand.vue'
import BlankCanvasTemplateRow from './BlankCanvasTemplateRow.vue'
import { useBlankCanvasAgent } from './useBlankCanvasAgent'
import type { BlankCanvasTarget } from './useBlankCanvasSearch'
import { useBlankCanvasSearch } from './useBlankCanvasSearch'
import PrototypeStatePanel from './prototype/PrototypeStatePanel.vue'
import ShellScrim from './prototype/ShellScrim.vue'
import { usePrototypeStates } from './prototype/prototypeStates'
import { useShellTreatment } from './prototype/shellTreatment'

/**
 * DES-1383 prototype: the "What do you want to make?" prompt on an empty
 * canvas. It searches templates as you type and hands the query to today's
 * agent panel.
 */
const { t } = useI18n()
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

const query = ref('')
const trimmedQuery = computed(() => query.value.trim())
const hasQuery = computed(() => trimmedQuery.value.length > 0)
// One instance serves every tab, so a new tab starts with an empty bar.
watch(activePath, () => (query.value = ''))

const { matches, strong, isSearching, enterTarget, moveActive, moveAcross } =
  useBlankCanvasSearch(query, canAskAgent)

const prototypeStates = usePrototypeStates()
const { startScreenShown } = useShellTreatment()
// Tells the canvas chrome to dim or step aside while this screen shows.
watch(visible, (shown) => (startScreenShown.value = shown), { immediate: true })
onUnmounted(() => (startScreenShown.value = false))

function setQuery(next: string): void {
  query.value = next
}

function onAcross(event: KeyboardEvent, step: 1 | -1): void {
  if (moveAcross(step)) event.preventDefault()
}

const isBusy = computed(
  () => isOpeningAgent.value || loadingTemplateId.value !== null
)

const enterLabel = computed(() => {
  const target = enterTarget.value
  if (target?.kind === 'agent') return t('blankCanvasAgent.askAgent')
  return target?.template.isApp
    ? t('blankCanvasAgent.openApp')
    : t('blankCanvasAgent.openTemplate')
})

async function openTemplate(template: TemplateInfo): Promise<void> {
  if (loadingTemplateId.value) return
  await loadWorkflowTemplate(template.name, template.sourceModule ?? 'default')
}

async function act(target: BlankCanvasTarget | null): Promise<void> {
  if (!target || !hasQuery.value) return
  if (target.kind === 'agent') await askAgent(query.value)
  else await openTemplate(target.template)
}
</script>
