<template>
  <article
    class="m-auto max-h-[80vh] w-[min(90vw,42rem)] scroll-shadows-secondary overflow-y-auto rounded-lg bg-secondary p-4 whitespace-pre-wrap"
  >
    <span v-if="hasError" class="text-muted-foreground">
      {{ $t('g.textFailedToLoad') }}
    </span>
    <template v-else>{{ textContent }}</template>
  </article>
</template>

<script setup lang="ts">
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'

import { useTextFileContent } from '@/composables/useTextFileContent'
import { resultItemUrl } from '@/utils/resultItemUrl'

const { result } = defineProps<{
  result: AugmentedResultItem
}>()

const { textContent, hasError } = useTextFileContent(() => ({
  content: result.content,
  url: resultItemUrl(result),
}))
</script>
