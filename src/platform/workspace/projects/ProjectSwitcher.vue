<template>
  <div
    v-if="current"
    class="flex shrink-0 items-center gap-1 pl-1"
    data-testid="project-switcher"
  >
    <Menu
      v-model:open="isOpen"
      :modal="false"
      :side-offset="4"
      class="w-64"
      @open-auto-focus="focusSearch"
    >
      <template #trigger>
        <Button
          variant="textonly"
          size="unset"
          class="no-drag h-8 shrink-0 gap-1.5 self-center rounded-lg px-2 data-[state=open]:bg-accent/60"
          :tooltip="projectLabel(current)"
          tooltip-side="bottom"
          :aria-label="
            $t('projects.switcher.label', { name: projectLabel(current) })
          "
          data-testid="project-switcher-trigger"
        >
          <i class="icon-[lucide--folder]" aria-hidden="true" />
          <span class="max-w-40 truncate">{{ projectLabel(current) }}</span>
          <i
            class="icon-[lucide--chevron-down] size-3 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </template>
      <ProjectSwitcherMenu
        ref="menu"
        :projects="projectsStore.projects"
        :active-project-id="current.id"
        :can-create="projectsStore.createEntry !== 'hidden'"
        @select="choose"
        @create="create"
      />
    </Menu>
    <div class="h-5 w-px bg-border/50" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import { isCloud } from '@/platform/distribution/types'
import ProjectSwitcherMenu from '@/platform/workspace/projects/ProjectSwitcherMenu.vue'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { useProjectDialogs } from '@/platform/workspace/projects/useProjectDialogs'
import { useProjectSelectionEffects } from '@/platform/workspace/projects/useProjectSelectionEffects'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const projectsStore = useProjectsStore()
const workspaceStore = useTeamWorkspaceStore()
const { showCreateProjectDialog } = useProjectDialogs()

useProjectSelectionEffects()

const isOpen = ref(false)
const menu = useTemplateRef('menu')
const current = computed(() =>
  projectsStore.available ? projectsStore.selectedProject : undefined
)

watch(
  () => workspaceStore.activeWorkspaceId,
  () => {
    if (isCloud) void projectsStore.load()
  },
  { immediate: true }
)

function focusSearch(event: Event) {
  event.preventDefault()
  menu.value?.focusSearch()
}

function choose(projectId: string) {
  projectsStore.select(projectId)
}

function create() {
  void showCreateProjectDialog()
}
</script>
