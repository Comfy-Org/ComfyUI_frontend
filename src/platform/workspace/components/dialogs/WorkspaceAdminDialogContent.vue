<template>
  <AppDialogPanel
    size="compact"
    body-class="text-sm text-muted-foreground"
    @close="onCancel"
  >
    <template #title>
      {{
        grant
          ? $t('workspacePanel.workspaceAdminDialog.grantTitle', {
              name: memberName
            })
          : $t('workspacePanel.workspaceAdminDialog.revokeTitle', {
              name: memberName
            })
      }}
    </template>

    <p class="m-0">
      {{
        grant
          ? $t('workspacePanel.workspaceAdminDialog.grantMessage')
          : $t('workspacePanel.workspaceAdminDialog.revokeMessage')
      }}
    </p>

    <template #footer>
      <Button variant="muted-textonly" @click="onCancel">
        {{ $t('g.cancel') }}
      </Button>
      <Button variant="secondary" size="lg" :loading @click="onConfirm">
        {{
          grant
            ? $t('workspacePanel.workspaceAdminDialog.grantConfirm')
            : $t('workspacePanel.workspaceAdminDialog.revokeConfirm')
        }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useDialogStore } from '@/stores/dialogStore'

const { memberId, grant } = defineProps<{
  memberId: string
  memberName: string
  grant: boolean
}>()

const dialogStore = useDialogStore()
const workspaceStore = useTeamWorkspaceStore()
const toast = useToast()
const { t } = useI18n()
const loading = ref(false)

function onCancel() {
  dialogStore.closeDialog({ key: 'workspace-admin' })
}

async function onConfirm() {
  loading.value = true
  try {
    await workspaceStore.setMemberWorkspaceAdmin(memberId, grant)
    toast.success(
      grant
        ? t('workspacePanel.workspaceAdminDialog.grantSuccess')
        : t('workspacePanel.workspaceAdminDialog.revokeSuccess'),
      { duration: 2000 }
    )
    dialogStore.closeDialog({ key: 'workspace-admin' })
  } catch {
    toast.error(t('workspacePanel.workspaceAdminDialog.error'))
  } finally {
    loading.value = false
  }
}
</script>
