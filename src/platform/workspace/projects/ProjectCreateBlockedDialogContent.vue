<template>
  <AppDialogPanel size="compact" @close="close">
    <template #title>{{ $t('projects.create.title') }}</template>

    <ProjectFrozenNotice v-if="reason === 'frozen'" scope="workspace" />
    <ProjectLimitNotice v-else :max-active />

    <template #footer>
      <Button variant="muted-textonly" @click="close">
        {{ $t('projects.limit.notNow') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import ProjectFrozenNotice from '@/platform/workspace/projects/ProjectFrozenNotice.vue'
import ProjectLimitNotice from '@/platform/workspace/projects/ProjectLimitNotice.vue'
import { PROJECT_CREATE_BLOCKED_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import { useDialogStore } from '@/stores/dialogStore'

import Button from '@comfyorg/design-system/button/Button'

defineProps<{ reason: 'limit_reached' | 'frozen'; maxActive?: number }>()

const dialogStore = useDialogStore()

function close() {
  dialogStore.closeDialog({ key: PROJECT_CREATE_BLOCKED_DIALOG_KEY })
}
</script>
