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
import { watch } from 'vue'

import Button from '@comfyorg/design-system/button/Button'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useProjectDialogs } from '@/platform/workspace/projects/useProjectDialogs'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const projectsStore = useProjectsStore()
const workspaceStore = useTeamWorkspaceStore()
const { showCreateProjectDialog } = useProjectDialogs()
const { flags } = useFeatureFlags()

watch(
  () => [workspaceStore.activeWorkspaceId, flags.projectsEnabled],
  () => void projectsStore.load(),
  { immediate: true }
)
</script>
