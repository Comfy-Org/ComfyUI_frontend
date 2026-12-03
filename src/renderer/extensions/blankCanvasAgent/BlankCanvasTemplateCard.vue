<template>
  <CardContainer
    ref="cardRef"
    size="auto"
    variant="ghost"
    rounded="lg"
    role="button"
    tabindex="0"
    :aria-label="title"
    :aria-busy="loading"
    :data-testid="`blank-canvas-template-${template.name}`"
    :class="
      cn(
        // Hover muted/50 was picked for light-mode contrast; accent/60 barely shows there.
        'group/card min-w-0 gap-2 hover:bg-muted/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
        loading && 'pointer-events-none opacity-60'
      )
    "
    @click="emit('select')"
    @keydown.enter.prevent="emit('select')"
    @keydown.space.prevent="emit('select')"
  >
    <template #top>
      <CardTop
        :ratio="cards === 'large' ? 'square' : 'landscape'"
        class="rounded-md"
      >
        <DefaultThumbnail
          :src="thumbnailSrc"
          :alt="title"
          :is-hovered
          :is-video
          :hover-zoom="5"
        />
        <span
          v-if="thumbnailEdge === 'outline'"
          class="pointer-events-none absolute inset-0 rounded-md ring-1 ring-border/50 ring-inset"
          aria-hidden="true"
          data-testid="blank-canvas-template-edge"
        />
      </CardTop>
    </template>
    <template #bottom>
      <CardBottom :full-height="false" class="flex min-w-0 flex-col gap-1">
        <span class="truncate text-sm font-medium" :title>{{ title }}</span>
        <span
          v-if="subtitleText"
          class="truncate text-xs text-muted-foreground"
          :title="subtitleText"
        >
          {{ subtitleText }}
        </span>
      </CardBottom>
    </template>
  </CardContainer>
</template>

<script setup lang="ts">
import { useElementHover } from '@vueuse/core'
import { computed, useTemplateRef } from 'vue'

import { cn } from '@comfyorg/tailwind-utils'

import CardBottom from '@comfyorg/design-system/content-card/CardBottom'
import CardContainer from '@comfyorg/design-system/content-card/CardContainer'
import CardTop from '@comfyorg/design-system/content-card/CardTop'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import DefaultThumbnail from '@/platform/workflow/templates/components/thumbnails/DefaultThumbnail.vue'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import { usePrototypeStates } from './prototype/prototypeStates'

const { template, loading = false } = defineProps<{
  template: TemplateInfo
  loading?: boolean
}>()

const emit = defineEmits<{ select: [] }>()

const { cards, thumbnailEdge } = usePrototypeStates()

const { getTemplateThumbnailUrl, getTemplateTitle } = useTemplateWorkflows()

const cardRef = useTemplateRef('cardRef')
const isHovered = useElementHover(() => cardRef.value?.$el)

const sourceModule = computed(() => template.sourceModule ?? 'default')
const thumbnailSrc = computed(() =>
  getTemplateThumbnailUrl(template, sourceModule.value)
)
const title = computed(() => getTemplateTitle(template, sourceModule.value))
const isVideo = computed(
  () => template.mediaType === 'video' || template.mediaSubtype === 'webp'
)
const subtitleText = computed(() => template.models?.[0])
</script>
