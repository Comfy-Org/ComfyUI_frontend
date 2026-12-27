<template>
  <ProjectPlanNotice
    icon="icon-[lucide--lock]"
    :title="
      scope === 'workspace'
        ? $t('projects.frozen.workspaceTitle')
        : $t('projects.frozen.title')
    "
    :message="
      scope === 'workspace'
        ? $t('projects.frozen.workspaceMessage')
        : $t('projects.frozen.message')
    "
    :action-label="$t('projects.frozen.manage')"
    @action="openPlans('frozen_notice')"
  />
</template>

<script setup lang="ts">
import ProjectPlanNotice from '@/platform/workspace/projects/ProjectPlanNotice.vue'
import { useProjectUpgrade } from '@/platform/workspace/projects/useProjectUpgrade'

const { scope = 'project' } = defineProps<{ scope?: 'project' | 'workspace' }>()

const { openPlans } = useProjectUpgrade()
</script>
