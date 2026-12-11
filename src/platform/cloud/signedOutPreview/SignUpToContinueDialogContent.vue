<template>
  <AppDialogPanel
    unpadded
    data-testid="sign-up-to-continue-dialog"
    class="w-152 max-w-full"
    @close="onClose"
  >
    <template #title>{{ t('signedOutPreview.dialogTitle') }}</template>
    <main class="flex flex-col gap-4 px-8 pt-4 pb-6">
      <h2 class="m-0 text-2xl font-semibold">
        {{ t('signedOutPreview.heading') }}
      </h2>
      <p class="m-0 text-sm text-muted-foreground">
        {{ t('signedOutPreview.body') }}
      </p>
    </main>
    <footer class="flex items-center justify-end gap-2.5 border-t px-8 py-4">
      <Button variant="secondary" size="lg" @click="onClose">
        {{ t('signedOutPreview.keepExploring') }}
      </Button>
      <Button
        variant="primary"
        size="lg"
        data-testid="sign-up-to-continue"
        @click="onSignUp"
      >
        {{ t('signedOutPreview.signUp') }}
      </Button>
    </footer>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import Button from '@comfyorg/design-system/button/Button'

const { onClose, onSignUp } = defineProps<{
  onClose: () => void
  onSignUp: () => void
}>()

const { t } = useI18n()
</script>
