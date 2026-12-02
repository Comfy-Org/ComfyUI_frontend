<template>
  <BlankCanvasResultRow
    :active
    :busy="loading"
    :label="best ? t('blankCanvasAgent.bestMatch') : undefined"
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
    <template v-if="details" #subtitle>{{ details }}</template>
  </BlankCanvasResultRow>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import BlankCanvasResultRow from './BlankCanvasResultRow.vue'
import { imageInputCount } from './templateMatch'

const {
  template,
  coverage,
  best = false,
  active = false,
  loading = false
} = defineProps<{
  template: TemplateInfo
  coverage?: number
  best?: boolean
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
  const kind = template.isApp ? t('blankCanvasAgent.app') : template.models?.[0]
  const images = imageInputCount(template)
  return [
    kind,
    images > 0 ? t('blankCanvasAgent.needsImages', images) : undefined,
    template.openSource === false ? t('blankCanvasAgent.partner') : undefined,
    !best && coverage !== undefined
      ? t('blankCanvasAgent.percentMatch', {
          percent: Math.round(coverage * 100)
        })
      : undefined
  ]
    .filter(Boolean)
    .join(' · ')
})
</script>
