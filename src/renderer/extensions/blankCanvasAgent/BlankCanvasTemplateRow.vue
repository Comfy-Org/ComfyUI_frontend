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
        size="sm"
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
      <CardContainer
        size="auto"
        variant="outline"
        rounded="lg"
        role="button"
        tabindex="0"
        class="min-w-0 gap-2 border-dashed p-2 hover:bg-secondary focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
        data-testid="blank-canvas-agent-blank-card"
        @click="emit('startBlank')"
        @keydown.enter.prevent="emit('startBlank')"
        @keydown.space.prevent="emit('startBlank')"
      >
        <template #top>
          <CardTop ratio="landscape" class="flex items-center justify-center">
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
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import CardBottom from '@comfyorg/design-system/content-card/CardBottom'
import CardContainer from '@comfyorg/design-system/content-card/CardContainer'
import CardTop from '@comfyorg/design-system/content-card/CardTop'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { resolveCuratedTemplates } from '@/renderer/extensions/firstRunTour/gettingStarted/tutorialCards'

import BlankCanvasTemplateCard from './BlankCanvasTemplateCard.vue'

const ROW_COUNT = 4

const { loadingTemplateId = null } = defineProps<{
  loadingTemplateId?: string | null
}>()

const emit = defineEmits<{
  open: [template: TemplateInfo]
  startBlank: []
  browseAll: []
}>()

const { t } = useI18n()
const templatesStore = useWorkflowTemplatesStore()
const templates = computed(() =>
  resolveCuratedTemplates(templatesStore, ROW_COUNT)
)
</script>
