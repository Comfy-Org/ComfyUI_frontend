<template>
  <div
    class="fixed bottom-24 left-1/2 z-panel flex -translate-x-1/2 items-center gap-3 rounded-full border border-border bg-popover p-1 text-sm whitespace-nowrap text-foreground shadow-lg md:top-1 md:bottom-auto md:pl-4"
    data-testid="signed-out-preview-banner"
  >
    <span class="hidden text-muted-foreground md:inline">
      {{ t('signedOutPreview.bannerText') }}
    </span>
    <Button
      variant="primary"
      size="md"
      class="rounded-full px-3 text-sm"
      data-testid="signed-out-preview-banner-sign-up"
      @click="blockForSignUp"
    >
      {{ t('signedOutPreview.bannerAction') }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'
import Button from '@comfyorg/design-system/button/Button'

const { t } = useI18n()
</script>
