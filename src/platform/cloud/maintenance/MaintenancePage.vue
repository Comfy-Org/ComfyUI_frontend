<template>
  <main
    class="fixed inset-0 z-blocking flex flex-col items-center justify-center gap-4 bg-background p-8 text-center"
  >
    <h1 class="m-0 text-lg font-semibold">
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
  </main>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import { useExternalLink } from '@/composables/useExternalLink'
import { productLink } from '@/platform/links/productLink'

const statusUrl = productLink(
  useExternalLink().staticUrls.status,
  'maintenance_page',
)
</script>
