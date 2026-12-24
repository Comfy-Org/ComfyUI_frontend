<template>
  <BaseWorkflowsSidebarTab
    :title="$t('linearMode.appModeToolbar.apps')"
    :filter="isAppWorkflow"
    hide-leaf-icon
    :search-subject="$t('linearMode.appModeToolbar.apps')"
    data-testid="apps-sidebar"
  >
    <template #alt-title>
      <Badge variant="pill" severity="default" class="ml-2 px-1.5 uppercase">
        {{ $t('g.beta') }}
      </Badge>
    </template>
    <template #header-actions="{ hasResults }">
      <Button
        v-if="hasResults && can('project.workflow', 'write_own')"
        variant="secondary"
        size="md"
        @click="createApp"
      >
        <i class="icon-[lucide--plus]" aria-hidden="true" />
        {{ $t('linearMode.appModeToolbar.create') }}
      </Button>
    </template>
    <template #empty-state>
      <NoResultsPlaceholder
        button-variant="secondary"
        text-class="text-muted-foreground text-sm"
        :message="
          can('project.workflow', 'write_own')
            ? `${$t('linearMode.appModeToolbar.appsEmptyMessage')}\n${$t('linearMode.appModeToolbar.appsEmptyMessageAction')}`
            : $t('linearMode.appModeToolbar.appsEmptyMessage')
        "
        :button-icon="
          can('project.workflow', 'write_own')
            ? 'icon-[lucide--plus]'
            : undefined
        "
        :button-label="
          can('project.workflow', 'write_own')
            ? $t('linearMode.appModeToolbar.createApp')
            : undefined
        "
        @action="createApp"
      />
    </template>
  </BaseWorkflowsSidebarTab>
</template>

<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import NoResultsPlaceholder from '@comfyorg/design-system/common/NoResultsPlaceholder'

import { useCommandStore } from '@/platform/keybindings/commandStore'
import BaseWorkflowsSidebarTab from '@/platform/workflow/management/components/sidebar/BaseWorkflowsSidebarTab.vue'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useProjectPermissions } from '@/platform/workspace/projects/useProjectPermissions'

const commandStore = useCommandStore()
const { can } = useProjectPermissions()

function isAppWorkflow(workflow: ComfyWorkflow): boolean {
  return workflow.suffix === 'app.json'
}

function createApp() {
  void commandStore.execute('Comfy.NewBlankWorkflow')
}
</script>
