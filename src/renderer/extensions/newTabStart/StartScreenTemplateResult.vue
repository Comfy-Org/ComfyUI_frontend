<template>
  <StartScreenResultRow
    :active
    :busy="loading"
    :data-testid="`new-tab-start-template-${template.name}`"
    @select="emit('select')"
    @hover="emit('hover')"
  >
    <template #leading>
      <img
        :src="thumbnailSrc"
        alt=""
        class="size-full object-cover"
        loading="lazy"
      />
      <!-- An inset edge, so light thumbnails still read on the scrim. -->
      <span class="absolute inset-0 rounded-md ring-1 ring-border ring-inset" />
    </template>
    <template #title>{{ title }}</template>
    <template v-if="details" #subtitle>{{ details }}</template>
  </StartScreenResultRow>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import StartScreenResultRow from './StartScreenResultRow.vue'
import { templateResultDetails } from './search/resultDetails'
import { useRemainingDownload } from './search/useRemainingDownload'

const {
  template,
  active = false,
  loading = false
} = defineProps<{
  template: TemplateInfo
  active?: boolean
  loading?: boolean
}>()

const emit = defineEmits<{ select: []; hover: [] }>()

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
