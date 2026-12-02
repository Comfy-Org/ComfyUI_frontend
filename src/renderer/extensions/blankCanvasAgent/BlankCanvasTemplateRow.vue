<template>
  <section class="flex w-full flex-col gap-2">
    <div class="flex items-center justify-between px-2">
      <h2
        class="m-0 text-xs font-normal tracking-wide text-muted-foreground uppercase"
      >
        {{ t('blankCanvasAgent.templates') }}
      </h2>
      <Button
        variant="muted-textonly"
        size="md"
        class="-mr-2 gap-1"
        data-testid="blank-canvas-agent-browse-all"
        @click="emit('browseAll')"
      >
        {{ t('blankCanvasAgent.seeAll') }}
        <i class="icon-[lucide--chevron-right] size-3.5" />
      </Button>
    </div>
    <div class="grid grid-cols-3 gap-2 md:grid-cols-5">
      <template v-if="templatesStore.isLoaded">
        <BlankCanvasTemplateCard
          v-for="template in templates"
          :key="template.name"
          :template
          :loading="loadingTemplateId === template.name"
          @select="emit('open', template)"
        />
      </template>
      <template v-else>
        <Skeleton
          v-for="n in ROW_COUNT"
          :key="n"
          class="aspect-48/27 w-full rounded-lg"
        />
      </template>
      <BlankCanvasActionCard
        icon="icon-[lucide--plus]"
        :title="t('blankCanvasAgent.blankCanvas')"
        :subtitle="t('blankCanvasAgent.startFromScratch')"
        data-testid="blank-canvas-agent-blank-card"
        @select="emit('startBlank')"
      />
      <BlankCanvasOpenFileCard
        :highlighted="fileDragging"
        @open="emit('openFile', $event)"
      />
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'

import BlankCanvasActionCard from './BlankCanvasActionCard.vue'
import BlankCanvasOpenFileCard from './BlankCanvasOpenFileCard.vue'
import BlankCanvasTemplateCard from './BlankCanvasTemplateCard.vue'

const ROW_COUNT = 3

const { loadingTemplateId = null, fileDragging = false } = defineProps<{
  loadingTemplateId?: string | null
  fileDragging?: boolean
}>()

const emit = defineEmits<{
  open: [template: TemplateInfo]
  startBlank: []
  browseAll: []
  openFile: [file: File]
}>()

const { t } = useI18n()
const templatesStore = useWorkflowTemplatesStore()
const templates = computed(() =>
  resolveCuratedTemplates(templatesStore, ROW_COUNT)
)
</script>
