<template>
  <Card
    v-if="reason === 'limit_reached'"
    class="flex w-full max-w-90 flex-col shadow-lg"
  >
    <div class="flex items-start gap-3 p-4">
      <div
        class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-secondary text-muted-foreground"
        aria-hidden="true"
      >
        <i class="icon-[lucide--folder] size-5" />
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-1 text-sm">
        <DialogTitle class="m-0">
          {{ $t('projects.limit.title') }}
        </DialogTitle>
        <p class="m-0 text-muted-foreground">
          {{
            maxActive
              ? $t('projects.limit.message', maxActive)
              : $t('projects.limit.messageNoCount')
          }}
        </p>
      </div>
    </div>
    <CardFooter class="gap-2 border-t border-border">
      <Button variant="secondary" size="md" @click="close">
        {{ $t('projects.limit.notNow') }}
      </Button>
      <Button variant="inverted" size="md" @click="openPlans('blocked_dialog')">
        {{ $t('projects.limit.upgrade') }}
      </Button>
    </CardFooter>
  </Card>
  <AppDialogPanel v-else size="compact" @close="close">
    <template #title>{{ $t('projects.create.title') }}</template>

    <ProjectFrozenNotice scope="workspace" />

    <template #footer>
      <Button variant="muted-textonly" @click="close">
        {{ $t('projects.limit.notNow') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Card from '@comfyorg/design-system/card/Card'
import CardFooter from '@comfyorg/design-system/card/CardFooter'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { PROJECT_CREATE_BLOCKED_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import ProjectFrozenNotice from '@/platform/workspace/projects/ProjectFrozenNotice.vue'
import { useProjectUpgrade } from '@/platform/workspace/projects/useProjectUpgrade'
import { useDialogStore } from '@/stores/dialogStore'

defineProps<{ reason: 'limit_reached' | 'frozen'; maxActive?: number }>()

const dialogStore = useDialogStore()
const { openPlans } = useProjectUpgrade()

function close() {
  dialogStore.closeDialog({ key: PROJECT_CREATE_BLOCKED_DIALOG_KEY })
}
</script>
