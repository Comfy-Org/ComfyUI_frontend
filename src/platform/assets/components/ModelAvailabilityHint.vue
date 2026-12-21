<template>
  <p v-if="show" class="m-0 text-xs text-muted-foreground">
    {{ $t('assetBrowser.modelPrivateToProject') }}
  </p>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

const { visible = true } = defineProps<{
  visible?: boolean
}>()

const projectsStore = useProjectsStore()

const show = computed(
  () =>
    visible &&
    projectsStore.available &&
    projectsStore.selectedProject !== undefined,
)
</script>
