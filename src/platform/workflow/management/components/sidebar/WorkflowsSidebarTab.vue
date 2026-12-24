<template>
  <BaseWorkflowsSidebarTab
    :title="$t('sideToolbar.workflows')"
    :search-subject="$t('sideToolbar.workflows')"
    data-testid="workflows-sidebar"
  />
</template>

<script setup lang="ts">
import BaseWorkflowsSidebarTab from '@/platform/workflow/management/components/sidebar/BaseWorkflowsSidebarTab.vue'
</script>
