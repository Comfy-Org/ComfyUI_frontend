<template>
  <Button
    v-if="projectsStore.createEntry !== 'hidden'"
    variant="secondary"
    size="md"
    @click="showCreateProjectDialog()"
  >
    <i class="icon-[lucide--plus]" aria-hidden="true" />
    {{ $t('projects.newProject') }}
  </Button>
</template>

<script setup lang="ts">
import { onMounted } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import { useProjectDialogs } from '@/platform/workspace/projects/useProjectDialogs'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

const projectsStore = useProjectsStore()
const { showCreateProjectDialog } = useProjectDialogs()

onMounted(() => void projectsStore.load())
</script>
