<template>
  <p v-if="show" class="m-0 text-xs text-muted-foreground">
    {{ $t('assetBrowser.modelAvailableInAllProjects') }}
  </p>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

const projectsStore = useProjectsStore()

const show = computed(
  () =>
    projectsStore.available &&
    projectsStore.selectedProject !== undefined &&
    !projectsStore.selectedProject.is_default
)
</script>
