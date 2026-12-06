<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { previewPromptSamples } from './promptComposition'

defineProps<{ preview: ReturnType<typeof previewPromptSamples> }>()
const { t } = useI18n()
</script>

<template>
  <section :aria-label="t('promptComposition.preview')" class="space-y-3">
    <p class="text-sm text-muted-foreground">
      {{ t('promptComposition.previewHelp') }}
    </p>
    <p
      v-if="preview.status === 'unresolved'"
      role="alert"
      class="text-destructive"
    >
      {{
        t(
          'promptComposition.unresolved',
          { names: preview.variables.join(', ') },
          { escapeParameter: false }
        )
      }}
    </p>
    <p
      v-else
      class="rounded-lg border border-border bg-secondary p-4 leading-7 wrap-break-word whitespace-pre-wrap"
    >
      {{ preview.text || t('promptComposition.emptyPrompt') }}
    </p>
  </section>
</template>
