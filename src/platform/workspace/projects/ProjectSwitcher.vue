<template>
  <div
    v-if="current"
    class="flex shrink-0 items-center gap-1 pl-1"
    data-testid="project-switcher"
  >
    <PopoverRoot v-model:open="isOpen">
      <PopoverTrigger as-child>
        <Button
          variant="textonly"
          size="unset"
          class="no-drag h-8 shrink-0 gap-1.5 self-center rounded-lg px-2 data-[state=open]:bg-accent/60"
          :tooltip="projectLabel(current)"
          tooltip-side="bottom"
          :disabled="projectSwitch.isSwitching"
          :aria-label="
            $t('projects.switcher.label', { name: projectLabel(current) })
          "
          data-testid="project-switcher-trigger"
        >
          <i class="icon-[lucide--folder]" aria-hidden="true" />
          <span class="max-w-40 truncate">{{ projectLabel(current) }}</span>
          <i
            v-if="projectSwitch.isSwitching"
            class="icon-[lucide--loader-circle] size-3 animate-spin text-muted-foreground"
            aria-hidden="true"
            data-testid="project-switcher-switching"
          />
          <i
            v-else
            class="icon-[lucide--chevron-down] size-3 text-muted-foreground"
            aria-hidden="true"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        :side-offset="4"
        class="w-64 rounded-lg p-1"
      >
        <ProjectSwitcherMenu
          :projects="projectsStore.projects"
          :active-project-id="current.id"
          :can-create="projectsStore.createEntry !== 'hidden'"
          :disabled="projectSwitch.isSwitching"
          @select="choose"
          @create="create"
        />
      </PopoverContent>
    </PopoverRoot>
    <div class="h-5 w-px bg-border/50" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { computed, ref, watch } from 'vue'

import Button from '@comfyorg/design-system/button/Button'
import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import ProjectSwitcherMenu from '@/platform/workspace/projects/ProjectSwitcherMenu.vue'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { useProjectDialogs } from '@/platform/workspace/projects/useProjectDialogs'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const projectsStore = useProjectsStore()
const projectSwitch = useProjectSwitchStore()
const workspaceStore = useTeamWorkspaceStore()
const { showCreateProjectDialog } = useProjectDialogs()
const { flags } = useFeatureFlags()

const isOpen = ref(false)
const current = computed(() =>
  flags.projectsEnabled ? projectsStore.selectedProject : undefined
)

watch(
  () => [workspaceStore.activeWorkspaceId, flags.projectsEnabled],
  () => void projectsStore.load(),
  { immediate: true }
)

async function choose(projectId: string) {
  isOpen.value = false
  await projectSwitch.switchTo(projectId)
}

function create() {
  isOpen.value = false
  void showCreateProjectDialog()
}
</script>
