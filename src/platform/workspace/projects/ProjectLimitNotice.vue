<template>
  <ProjectPlanNotice
    icon="icon-[lucide--info]"
    :title="$t('projects.limit.title')"
    :message="
      maxActive
        ? $t('projects.limit.message', maxActive)
        : $t('projects.limit.messageNoCount')
    "
    :action-label="$t('projects.limit.upgrade')"
    @action="openPlans('limit_notice')"
  />
</template>

<script setup lang="ts">
import ProjectPlanNotice from '@/platform/workspace/projects/ProjectPlanNotice.vue'
import { useProjectUpgrade } from '@/platform/workspace/projects/useProjectUpgrade'

defineProps<{ maxActive?: number }>()

const { openPlans } = useProjectUpgrade()
</script>
