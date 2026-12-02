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
import { useRemainingDownload } from './remainingDownload'
import { templateResultDetails } from './resultDetails'

const {
  template,
  best = false,
  active = false,
  loading = false
} = defineProps<{
  template: TemplateInfo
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

const downloadBytes = useRemainingDownload(() => template)
const details = computed(() =>
  templateResultDetails(template, { downloadBytes: downloadBytes.value, t })
)
</script>
