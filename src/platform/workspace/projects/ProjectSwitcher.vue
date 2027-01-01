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
          :disabled="!canSwitch"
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
      </template>
      <ProjectSwitcherMenu
        ref="menu"
        :projects="projectsStore.projects"
        :active-project-id="current.id"
        :can-create="projectsStore.createEntry !== 'hidden'"
        :disabled="projectSwitch.isSwitching"
        @select="choose"
        @create="create"
      />
    </Menu>
    <div v-if="showDivider" class="h-5 w-px bg-border/50" aria-hidden="true" />
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'

import { useErrorHandling } from '@/composables/useErrorHandling'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackProjectSwitcherOpened } from '@/platform/workspace/projects/projectsTelemetry'
import ProjectSwitcherMenu from '@/platform/workspace/projects/ProjectSwitcherMenu.vue'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { useProjectDialogs } from '@/platform/workspace/projects/useProjectDialogs'

const { showDivider = true } = defineProps<{
  showDivider?: boolean
}>()

const projectsStore = useProjectsStore()
const projectSwitch = useProjectSwitchStore()
const workflowStore = useWorkflowStore()
const { showCreateProjectDialog } = useProjectDialogs()
const { wrapWithErrorHandlingAsync } = useErrorHandling()

const isOpen = ref(false)
watch(isOpen, (open) => {
  if (!open) return
  trackProjectSwitcherOpened(projectsStore.projects.length)
  void projectsStore.refresh({ reportFailure: false })
})
onMounted(() => {
  projectsStore.switcherMounts++
})
onUnmounted(() => {
  projectsStore.switcherMounts--
})
const menu = useTemplateRef('menu')
const current = computed(() =>
  projectsStore.available ? projectsStore.selectedProject : undefined,
)
const canSwitch = computed(
  () => workflowStore.tabsRestored && !projectSwitch.isSwitching,
)
watch(
  () => projectsStore.switcherOpenAsks,
  () => {
    // A request made while hidden must not open the menu later.
    if (current.value && canSwitch.value) isOpen.value = true
  },
)

function focusSearch(event: Event) {
  event.preventDefault()
  menu.value?.focusSearch()
}

const choose = wrapWithErrorHandlingAsync((projectId: string) =>
  projectSwitch.switchTo(projectId),
)

function create() {
  void showCreateProjectDialog()
}
</script>
