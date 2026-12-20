<template>
  <AppDialogPanel size="compact" @close="onCancel">
    <template #title>
      {{ $t('workspacePanel.deleteDialog.title') }}
    </template>

    <p class="m-0 text-sm text-muted-foreground">
      {{
        workspaceName
          ? $t('workspacePanel.deleteDialog.messageWithName', {
              name: workspaceName,
            })
          : $t('workspacePanel.deleteDialog.message')
      }}
    </p>

    <template #footer>
      <Button variant="muted-textonly" @click="onCancel">
        {{ $t('g.cancel') }}
      </Button>
      <Button variant="destructive" size="lg" :loading @click="onDelete">
        {{ $t('g.delete') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

const { workspaceId, workspaceName } = defineProps<{
  workspaceId?: string
  workspaceName?: string
}>()

const { t } = useI18n()
const toast = useToast()
const dialogStore = useDialogStore()
const workspaceStore = useTeamWorkspaceStore()
const loading = ref(false)

function onCancel() {
  dialogStore.closeDialog({ key: 'delete-workspace' })
}

async function onDelete() {
  loading.value = true
  try {
    // Delete workspace (uses workspaceId if provided, otherwise current workspace)
    await workspaceStore.deleteWorkspace(workspaceId)
    dialogStore.closeDialog({ key: 'delete-workspace' })
    window.location.reload()
  } catch (error) {
    console.error('[DeleteWorkspaceDialog] Failed to delete workspace:', error)
    toast.error(t('workspacePanel.toast.failedToDeleteWorkspace'), {
      description: getErrorMessage(error) ?? t('g.unknownError'),
    })
  } finally {
    loading.value = false
  }
}
</script>
