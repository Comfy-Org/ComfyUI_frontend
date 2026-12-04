<template>
  <ProjectPlanNotice
    icon="icon-[lucide--info]"
    :title="$t('projects.limit.title')"
    :message="$t('projects.limit.message', maxActive)"
    :action-label="$t('projects.limit.upgrade')"
    @action="showPricingTable()"
  />
</template>

<script setup lang="ts">
import ProjectPlanNotice from '@/platform/workspace/projects/ProjectPlanNotice.vue'
import { useSubscriptionDialog } from '@/platform/billing/subscription/composables/useSubscriptionDialog'

defineProps<{ maxActive: number }>()

const { showPricingTable } = useSubscriptionDialog()
</script>
