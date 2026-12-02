<template>
  <section class="flex w-full flex-col gap-2">
    <div class="flex items-center justify-between px-2">
      <h2 :class="sectionLabelClass">
        {{ t('blankCanvasAgent.templates') }}
      </h2>
      <div class="-mr-2 flex items-center">
        <BlankCanvasOpenFile
          v-if="fileButtonInHeader"
          as="button"
          @open="emit('openFile', $event)"
        />
        <Button
          variant="muted-textonly"
          size="md"
          class="gap-1"
          data-testid="blank-canvas-agent-browse-all"
          @click="emit('browseAll')"
        >
          {{ t('blankCanvasAgent.seeAll') }}
          <i class="icon-[lucide--chevron-right] size-3.5" />
        </Button>
      </div>
    </div>
    <div
      ref="scrollerRef"
      :class="
        cn(
          'flex scrollbar-hide snap-x snap-mandatory overflow-x-auto',
          isLarge ? '-mx-1' : 'gap-2',
          !arrivedState.left &&
            (isLarge ? 'mask-l-from-95%' : 'mask-l-from-85%'),
          !arrivedState.right &&
            (isLarge ? 'mask-r-from-95%' : 'mask-r-from-85%')
        )
      "
      data-testid="blank-canvas-agent-template-scroller"
    >
      <div :class="cardSlotClass">
        <BlankCanvasActionCard
          icon="icon-[lucide--plus]"
          :title="t('blankCanvasAgent.blankCanvas')"
          :subtitle="t('blankCanvasAgent.startFromScratch')"
          data-testid="blank-canvas-agent-blank-card"
          @select="emit('startBlank')"
        />
      </div>
      <div v-if="openFile === 'card'" :class="cardSlotClass">
        <BlankCanvasOpenFile
          :highlighted="fileDragging"
          @open="emit('openFile', $event)"
        />
      </div>
      <template v-if="templatesStore.isLoaded">
        <div
          v-for="template in templates"
          :key="template.name"
          :class="cardSlotClass"
        >
          <BlankCanvasTemplateCard
            :template
            :loading="loadingTemplateId === template.name"
            @select="emit('open', template)"
          />
        </div>
      </template>
      <template v-else>
        <div v-for="n in SKELETON_COUNT" :key="n" :class="cardSlotClass">
          <Skeleton class="aspect-48/27 w-full rounded-lg" />
        </div>
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { useScroll } from '@vueuse/core'
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { cn } from '@comfyorg/tailwind-utils'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'

import BlankCanvasActionCard from './BlankCanvasActionCard.vue'
import BlankCanvasOpenFile from './BlankCanvasOpenFile.vue'
import BlankCanvasTemplateCard from './BlankCanvasTemplateCard.vue'
import { usePrototypeStates } from './prototype/prototypeStates'
import { useSectionLabelClass } from './sectionLabel'

const ROW_COUNT = 10
const SKELETON_COUNT = 3

const {
  loadingTemplateId = null,
  fileDragging = false,
  fileButtonInHeader = false
} = defineProps<{
  loadingTemplateId?: string | null
  fileDragging?: boolean
  fileButtonInHeader?: boolean
}>()

const emit = defineEmits<{
  open: [template: TemplateInfo]
  startBlank: []
  browseAll: []
  openFile: [file: File]
}>()

const { t } = useI18n()
const sectionLabelClass = useSectionLabelClass()
const { openFile, cards } = usePrototypeStates()
const isLarge = computed(() => cards.value === 'large')
// Large shows four and a half cards, so the half card says the row scrolls.
const cardSlotClass = computed(() =>
  isLarge.value ? 'w-2/9 shrink-0 snap-start px-1' : 'w-1/5 shrink-0 snap-start'
)
const templatesStore = useWorkflowTemplatesStore()
const { arrivedState } = useScroll(useTemplateRef('scrollerRef'))
const templates = computed(() =>
  resolveCuratedTemplates(templatesStore, ROW_COUNT)
)
</script>
