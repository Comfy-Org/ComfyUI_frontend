<template>
  <AppDialogPanel
    size="compact"
    body-class="text-sm text-muted-foreground"
    @close="close"
  >
    <template #title>
      {{
        reason === 'frozen'
          ? $t('projects.frozen.workspaceTitle')
          : $t('projects.limit.title')
      }}
    </template>

    <p class="m-0">
      {{
        reason === 'frozen'
          ? $t('projects.frozen.workspaceMessage')
          : $t('projects.limit.message', maxActive)
      }}
    </p>

    <template #footer>
      <Button variant="muted-textonly" @click="close">
        {{ $t('projects.limit.notNow') }}
      </Button>
      <Button variant="secondary" size="lg" @click="upgrade">
        {{ $t('projects.limit.upgrade') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'
import { PROJECT_CREATE_BLOCKED_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import { useDialogStore } from '@/stores/dialogStore'

import Button from '@comfyorg/design-system/button/Button'

defineProps<{ reason: 'limit_reached' | 'frozen'; maxActive: number }>()

const dialogStore = useDialogStore()
const { showPricingTable } = useSubscriptionDialog()

function close() {
  dialogStore.closeDialog({ key: PROJECT_CREATE_BLOCKED_DIALOG_KEY })
}

function upgrade() {
  close()
  void showPricingTable()
}
</script>
