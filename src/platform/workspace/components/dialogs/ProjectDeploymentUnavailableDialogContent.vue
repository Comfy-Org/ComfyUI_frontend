<template>
  <AppDialogPanel
    body-class="flex flex-col gap-2 text-sm text-foreground"
    @close="onClose"
  >
    <template #title>
      {{ $t('deploymentSwitcher.projectSwitchDialog.unavailableTitle') }}
    </template>

    <p class="m-0 wrap-break-word">
      {{
        $t(
          'deploymentSwitcher.projectNoTargets',
          { project: projectName },
          { escapeParameter: false },
        )
      }}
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

import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'

defineProps<{
  projectName: string
  onClose: () => void
}>()
</script>
