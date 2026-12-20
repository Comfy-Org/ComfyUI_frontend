<template>
  <Message
    v-if="message"
    severity="secondary"
    class="items-center"
    data-testid="template-catalog-notice"
  >
    <template #icon>
      <i class="icon-[lucide--cloud-off]" />
    </template>
    <div class="flex items-center gap-3">
      <span class="flex-1">{{ message }}</span>
      <Button
        variant="secondary"
        size="md"
        :loading="isRetrying"
        @click="retry()"
      >
        {{ $t('templateWorkflows.catalogNotice.retry') }}
      </Button>
    </div>
  </Message>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Message from '@comfyorg/design-system/message/Message'
import { useAsyncState } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'

const { t, d } = useI18n()
const store = useWorkflowTemplatesStore()

const message = computed(() => {
  const origin = store.catalogListOrigin
  if (origin?.source === 'bundled')
    return t('templateWorkflows.catalogNotice.bundled')
  if (origin?.source !== 'cache') return ''
  return origin.fetchedAt
    ? t('templateWorkflows.catalogNotice.cache', {
        date: d(new Date(origin.fetchedAt * 1000), {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
      })
    : t('templateWorkflows.catalogNotice.cacheUndated')
})

const { isLoading: isRetrying, execute: retry } = useAsyncState(
  () => store.retryCatalog(),
  undefined,
  { immediate: false },
)
</script>
