<template>
  <section
    class="pointer-events-auto flex shrink-0 flex-col items-center gap-3 bg-background/80 px-6 pt-4 pb-5 backdrop-blur-sm"
    data-testid="blank-canvas-agent-template-band"
  >
    <h2 class="m-0 text-xs font-normal text-muted-foreground">
      {{ t('blankCanvasAgent.orStartFromTemplate') }}
    </h2>
    <div class="grid w-full max-w-6xl grid-cols-4 gap-2 lg:grid-cols-8">
      <template v-if="templatesStore.isLoaded">
        <BlankCanvasTemplateCard
          v-for="template in templates"
          :key="template.name"
          :template
          subtitle=""
          :loading="loadingTemplateId === template.name"
          @select="emit('open', template)"
        />
      </template>
      <template v-else>
        <Skeleton
          v-for="n in BAND_COUNT"
          :key="n"
          class="aspect-48/27 w-full rounded-lg"
        />
      </template>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'

import BlankCanvasTemplateCard from './BlankCanvasTemplateCard.vue'

/** DES-1383 prototype, V16: the "Or start from a template" band at the bottom. */
const BAND_COUNT = 8

const { loadingTemplateId = null } = defineProps<{
  loadingTemplateId?: string | null
}>()

const emit = defineEmits<{ open: [template: TemplateInfo] }>()

const { t } = useI18n()
const templatesStore = useWorkflowTemplatesStore()
const templates = computed(() =>
  resolveCuratedTemplates(templatesStore, BAND_COUNT)
)
</script>
