<template>
  <AppDialogPanel
    body-class="flex flex-col gap-2 text-sm text-foreground"
    @close="onClose"
  >
    <template #title>
      {{ $t('deploymentSwitcher.projectSwitchDialog.unavailableTitle') }}
    </template>

    <p class="m-0 wrap-break-word">
      {{ $t(messageKey, { project: projectName }, { escapeParameter: false }) }}
    </p>

    <template #footer>
      <Button
        variant="inverted"
        size="lg"
        autofocus
        data-testid="project-deployment-unavailable-got-it"
        @click="onClose"
      >
        {{ $t('deploymentSwitcher.projectSwitchDialog.gotIt') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed } from 'vue'

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { useUnreadyDeploymentRun } from '@/platform/workspace/composables/useUnreadyDeploymentRun'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

defineProps<{
  projectName: string
  onClose: () => void
}>()

const { can } = useProjectPermissions()
const { isSwitcherOnScreen } = useUnreadyDeploymentRun()

const messageKey = computed(() => {
  if (!can('project.deployments', 'write'))
    return 'deploymentSwitcher.projectNoTargets'
  return isSwitcherOnScreen.value
    ? 'deploymentSwitcher.projectNoTargetsCanAdd'
    : 'deploymentSwitcher.projectNoTargetsCanAddNoMenu'
})
</script>
