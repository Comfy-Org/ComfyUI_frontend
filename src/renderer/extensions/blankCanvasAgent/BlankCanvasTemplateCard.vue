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
        'group/card min-w-0 gap-2 hover:bg-secondary/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none',
        active && 'bg-secondary/50 ring-1 ring-ring',
        loading && 'pointer-events-none opacity-60'
      )
    "
    @click="emit('select')"
    @keydown.enter.prevent="emit('select')"
    @keydown.space.prevent="emit('select')"
  >
    <template #top>
      <CardTop ratio="landscape" class="rounded-md">
        <DefaultThumbnail
          :src="thumbnailSrc"
          :alt="title"
          :is-hovered
          :is-video
          :hover-zoom="5"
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
        <div v-if="chips.length" class="flex flex-wrap gap-1 pt-1">
          <Badge
            v-for="chip in chips"
            :key="chip.label"
            variant="compact"
            severity="secondary"
          >
            <template #icon>
              <i :class="cn(chip.icon, 'size-3')" aria-hidden="true" />
            </template>
            {{ chip.label }}
          </Badge>
        </div>
      </CardBottom>
    </template>
  </CardContainer>
</template>

<script setup lang="ts">
import { useElementHover } from '@vueuse/core'
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { cn } from '@comfyorg/tailwind-utils'

import Badge from '@comfyorg/design-system/badge/Badge'
import CardBottom from '@comfyorg/design-system/content-card/CardBottom'
import CardContainer from '@comfyorg/design-system/content-card/CardContainer'
import CardTop from '@comfyorg/design-system/content-card/CardTop'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import DefaultThumbnail from '@/platform/workflow/templates/components/thumbnails/DefaultThumbnail.vue'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import { imageInputCount } from './templateMatch'

const {
  template,
  subtitle: subtitleOverride,
  best = false,
  coverage,
  showNeeds = false,
  active = false,
  loading = false
} = defineProps<{
  template: TemplateInfo
  /** Replaces the default subtitle (the template's first model). */
  subtitle?: string
  best?: boolean
  /** 0 to 1; shows an "N% match" chip. */
  coverage?: number
  /** Shows what the template needs from the user, such as an image. */
  showNeeds?: boolean
  active?: boolean
  loading?: boolean
}>()

const emit = defineEmits<{ select: [] }>()

const { t } = useI18n()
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
const subtitleText = computed(() => subtitleOverride ?? template.models?.[0])

const chips = computed(() => {
  const list: { icon: string; label: string }[] = []
  if (best)
    list.push({
      icon: 'icon-[lucide--star]',
      label: t('blankCanvasAgent.bestMatch')
    })
  if (coverage !== undefined)
    list.push({
      icon: 'icon-[lucide--gauge]',
      label: t('blankCanvasAgent.percentMatch', {
        percent: Math.round(coverage * 100)
      })
    })
  if (showNeeds) {
    const images = imageInputCount(template)
    if (images > 0)
      list.push({
        icon: 'icon-[lucide--image]',
        label: t('blankCanvasAgent.needsImages', images)
      })
    if (template.openSource === false)
      list.push({
        icon: 'icon-[lucide--plug]',
        label: t('blankCanvasAgent.partner')
      })
  }
  return list
})
</script>
