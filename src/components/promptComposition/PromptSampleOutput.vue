<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { previewPromptSamples } from './promptComposition'
import { maxBatchPrompts } from './promptComposition'

defineProps<{ preview: ReturnType<typeof previewPromptSamples> }>()
const { t } = useI18n()
const sampleClass = 'wrap-break-word whitespace-pre-wrap'
</script>

<template>
  <section
    :aria-label="t('promptComposition.preview')"
    class="rounded-lg bg-secondary p-3 text-sm"
  >
    <p
      v-if="preview.status === 'unresolved'"
      role="alert"
      class="text-destructive"
    >
      {{
        t(
          'promptComposition.unresolved',
          { names: preview.variables.join(', ') },
          { escapeParameter: false },
        )
      }}
    </p>
    <p
      v-else-if="preview.status === 'tooMany'"
      role="alert"
      class="text-destructive"
    >
      {{
        t('promptComposition.tooManyPrompts', {
          count: preview.count,
          max: maxBatchPrompts,
        })
      }}
    </p>
    <p v-else-if="preview.texts.length === 1" :class="sampleClass">
      {{ preview.texts[0] || t('promptComposition.emptyPrompt') }}
    </p>
    <ol
      v-else
      :aria-label="t('promptComposition.batchCount', preview.texts.length)"
      class="list-inside list-decimal space-y-1"
    >
      <li
        v-for="(text, index) in preview.texts"
        :key="index"
        :class="sampleClass"
      >
        {{ text || t('promptComposition.emptyPrompt') }}
      </li>
    </ol>
  </section>
</template>
