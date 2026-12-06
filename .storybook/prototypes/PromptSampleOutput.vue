<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import type { previewPromptSamples } from './promptComposition'

defineProps<{ preview: ReturnType<typeof previewPromptSamples> }>()
const { t } = useI18n()
</script>

<template>
  <section
    class="border-t border-border p-6"
    :aria-label="t('promptComposition.preview')"
  >
    <div class="mb-4 flex flex-wrap items-baseline justify-between gap-2">
      <h2 class="font-medium">{{ t('promptComposition.preview') }}</h2>
      <span
        v-if="preview.status === 'ready'"
        role="status"
        class="text-sm text-muted-foreground"
        >{{
          t('promptComposition.outputCount', preview.total, {
            named: { count: preview.total }
          })
        }}</span
      >
    </div>
    <div
      v-if="preview.status === 'unresolved'"
      role="alert"
      class="rounded-lg border border-destructive p-4 text-sm"
    >
      <p class="font-medium">
        {{
          t(
            'promptComposition.unresolved',
            {
              names: preview.variables.join(', ')
            },
            { escapeParameter: false }
          )
        }}
      </p>
      <p class="mt-2 text-muted-foreground">
        {{ t('promptComposition.unresolvedHelp') }}
      </p>
    </div>
    <template v-else>
      <p class="mb-3 text-sm text-muted-foreground">
        {{ t('promptComposition.previewHelp') }}
      </p>
      <ol class="max-h-72 list-decimal space-y-3 overflow-auto pl-6">
        <li
          v-for="(prompt, index) in preview.prompts"
          :key="index"
          class="pl-2 text-sm leading-6 whitespace-pre-wrap"
        >
          {{ prompt || t('promptComposition.emptyPrompt') }}
        </li>
      </ol>
      <p
        v-if="preview.total > preview.prompts.length"
        class="mt-3 text-sm text-muted-foreground"
      >
        {{
          t('promptComposition.truncated', { count: preview.prompts.length })
        }}
      </p>
    </template>
  </section>
</template>
