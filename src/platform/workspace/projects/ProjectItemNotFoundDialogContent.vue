<template>
  <AppDialogPanel
    size="compact"
    body-class="px-6 py-10 text-center text-sm text-muted-foreground"
    @close="close"
  >
    <template #title>{{ $t('projects.notFound.itemTitle') }}</template>

    <p class="m-0">{{ $t('projects.notFound.itemMessage') }}</p>

    <template #footer>
      <Button variant="secondary" @click="close">
        {{ $t('g.close') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { PROJECT_ITEM_NOT_FOUND_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import { useDialogStore } from '@/stores/dialogStore'

const dialogStore = useDialogStore()

function close() {
  dialogStore.closeDialog({ key: PROJECT_ITEM_NOT_FOUND_DIALOG_KEY })
}
</script>
