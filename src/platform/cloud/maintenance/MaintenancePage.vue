<template>
  <div
    ref="notice"
    role="dialog"
    aria-modal="true"
    :aria-labelledby="titleId"
    tabindex="-1"
    class="fixed inset-0 z-blocking flex flex-col items-center justify-center gap-4 bg-background p-8 text-center outline-none"
  >
    <h1 :id="titleId" class="m-0 text-lg font-semibold">
      {{ $t('cloudMaintenance.title') }}
    </h1>
    <p class="m-0 max-w-md text-muted-foreground">
      {{ $t('cloudMaintenance.message') }}
    </p>
    <Button
      as="a"
      :href="statusUrl"
      target="_blank"
      rel="noopener noreferrer"
      variant="link"
    >
      {{ $t('cloudMaintenance.statusLink') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { onMounted, useId, useTemplateRef } from 'vue'

import { useExternalLink } from '@/composables/useExternalLink'
import { productLink } from '@/platform/links/productLink'

const statusUrl = productLink(
  useExternalLink().staticUrls.status,
  'maintenance_page',
)
const titleId = useId()
const notice = useTemplateRef('notice')

onMounted(() => notice.value?.focus())
</script>
