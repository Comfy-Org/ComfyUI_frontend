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
              name: memberName,
            })
          : $t('workspacePanel.workspaceAdminDialog.revokeTitle', {
              name: memberName,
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
import { onBeforeUnmount, ref } from 'vue'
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

let mounted = true
onBeforeUnmount(() => {
  mounted = false
})

function onCancel() {
  if (loading.value) return
  dialogStore.closeDialog({ key: 'workspace-admin' })
}

async function onConfirm() {
  loading.value = true
  const outcome = await workspaceStore.setMemberWorkspaceAdmin(memberId, grant)
  loading.value = false
  if (!outcome.ok) {
    toast.error(t('workspacePanel.workspaceAdminDialog.error'))
    return
  }
  toast.success(
    grant
      ? t('workspacePanel.workspaceAdminDialog.grantSuccess')
      : t('workspacePanel.workspaceAdminDialog.revokeSuccess'),
    { duration: 2000 },
  )
  if (mounted) dialogStore.closeDialog({ key: 'workspace-admin' })
}
</script>
