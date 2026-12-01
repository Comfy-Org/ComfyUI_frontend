<template>
  <BlankCanvasResultRow
    :active
    :busy="loading"
    :hint="
      template.isApp
        ? t('blankCanvasAgent.openApp')
        : t('blankCanvasAgent.openTemplate')
    "
    :data-testid="`blank-canvas-result-${template.name}`"
    @select="emit('select')"
  >
    <template #leading>
      <img
        :src="thumbnailSrc"
        alt=""
        class="size-full object-cover"
        loading="lazy"
      />
    </template>
    <template #title>{{ title }}</template>
    <template #subtitle>
      <span class="truncate">{{ details }}</span>
      <Badge
        v-if="template.openSource === false"
        variant="compact"
        severity="secondary"
      >
        {{ t('blankCanvasAgent.partner') }}
      </Badge>
    </template>
  </BlankCanvasResultRow>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Badge from '@comfyorg/design-system/badge/Badge'
import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import { imageInputCount } from './templateMatch'

const {
  template,
  coverage,
  active = false,
  loading = false
} = defineProps<{
  template: TemplateInfo
  coverage?: number
  active?: boolean
  loading?: boolean
}>()

const emit = defineEmits<{ select: [] }>()

const { t } = useI18n()
const { getTemplateThumbnailUrl, getTemplateTitle } = useTemplateWorkflows()

const sourceModule = computed(() => template.sourceModule ?? 'default')
const thumbnailSrc = computed(() =>
  getTemplateThumbnailUrl(template, sourceModule.value)
)
const title = computed(() => getTemplateTitle(template, sourceModule.value))

const details = computed(() => {
  const parts: string[] = []
  const kind = template.isApp ? t('blankCanvasAgent.app') : template.models?.[0]
  if (kind) parts.push(kind)
  if (coverage !== undefined)
    parts.push(
      t('blankCanvasAgent.percentMatch', {
        percent: Math.round(coverage * 100)
      })
    )
  const images = imageInputCount(template)
  if (images > 0) parts.push(t('blankCanvasAgent.needsImages', images))
  return parts.join(' · ')
})
</script>
