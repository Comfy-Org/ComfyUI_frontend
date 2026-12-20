<template>
  <StartScreenResultRow
    ref="rowRef"
    :active
    :busy="loading"
    :data-testid="`new-tab-start-template-${template.name}`"
    @select="emit('select')"
    @hover="emit('hover')"
  >
    <template #leading>
      <span
        v-if="isAudio"
        class="flex size-full items-center justify-center text-foreground"
        :style="AUDIO_THUMBNAIL_STYLE"
        data-testid="new-tab-start-audio-thumbnail"
      >
        <i class="icon-[lucide--audio-lines]" />
      </span>
      <img
        v-else
        :src="thumbnailSrc"
        alt=""
        class="size-full object-cover"
        loading="lazy"
      />
      <span class="absolute inset-0 rounded-md ring-1 ring-border ring-inset" />
    </template>
    <template #title>{{ title }}</template>
    <template v-if="details.length" #subtitle>
      <span
        v-for="(part, index) in details"
        :key="part.kind"
        :class="
          part.kind === 'download' &&
          'animate-in duration-200 fade-in-0 motion-reduce:animate-none'
        "
        >{{ index ? ' · ' : '' }}{{ part.text }}</span
      >
    </template>
  </StartScreenResultRow>
</template>

<script setup lang="ts">
import { useIntersectionObserver } from '@vueuse/core'
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { TemplateInfo } from '@comfyorg/api-client/templateTypes'
import { useTemplateWorkflows } from '@/platform/workflow/templates/composables/useTemplateWorkflows'

import StartScreenResultRow from './StartScreenResultRow.vue'
import { templateResultDetailParts } from './search/resultDetails'
import { useRemainingDownload } from './search/useRemainingDownload'

const {
  template,
  active = false,
  loading = false,
} = defineProps<{
  template: TemplateInfo
  active?: boolean
  loading?: boolean
}>()

const emit = defineEmits<{ select: []; hover: [] }>()

const { t, locale } = useI18n()
const { getTemplateThumbnailUrl, getTemplateTitle } = useTemplateWorkflows()

const AUDIO_THUMBNAIL_STYLE = {
  backgroundImage: 'url(/assets/images/default-template.png)',
  backgroundSize: 'cover',
}

const isAudio = computed(() => template.mediaType === 'audio')
const sourceModule = computed(() => template.sourceModule ?? 'default')
const thumbnailSrc = computed(() =>
  getTemplateThumbnailUrl(template, sourceModule.value),
)
const title = computed(() => getTemplateTitle(template, sourceModule.value))

const rowRef = useTemplateRef('rowRef')
const onScreen = ref(false)
const { stop: stopWatchingScreen } = useIntersectionObserver(
  computed(() => rowRef.value?.$el),
  ([entry]) => {
    if (!entry?.isIntersecting) return
    onScreen.value = true
    stopWatchingScreen()
  },
)
const downloadBytes = useRemainingDownload(() => template, { onScreen })
const details = computed(() =>
  templateResultDetailParts(template, {
    downloadBytes: downloadBytes.value,
    t,
    locale: locale.value,
  }),
)
</script>
