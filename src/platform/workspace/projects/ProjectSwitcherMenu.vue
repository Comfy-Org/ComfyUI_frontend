<template>
  <div class="flex items-center gap-2 px-3 py-1.5">
    <i class="icon-[lucide--search] text-muted-foreground" aria-hidden="true" />
    <input
      ref="searchInput"
      v-model="searchQuery"
      type="text"
      :placeholder="$t('projects.switcher.searchPlaceholder')"
      :aria-label="$t('projects.switcher.searchPlaceholder')"
      class="h-6 min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
      data-testid="project-switcher-search"
      @keydown.home.stop
      @keydown.end.stop
    />
    <Badge variant="square" severity="muted" aria-hidden="true">
      {{ $t('projects.switcher.escHint') }}
    </Badge>
  </div>
  <MenuSeparator />
  <p v-if="noMatchQuery" class="m-0 px-3 py-1.5 text-sm text-muted-foreground">
    {{ $t('projects.switcher.noResults', { query: noMatchQuery }) }}
  </p>
  <DropdownMenuRadioGroup :model-value="activeProjectId">
    <TextTooltip
      v-for="project in filteredProjects"
      :key="project.id"
      :text="disabled ? $t('projects.switcher.disabledReason') : ''"
      side="right"
    >
      <MenuRadioItem
        :value="project.id"
        :disabled
        class="group cursor-pointer"
        @select="emit('select', project.id)"
      >
        <span :title="project.label" class="min-w-0 truncate">{{
          project.label
        }}</span>
        <Badge
          v-if="project.isDefault"
          variant="outline"
          class="py-px text-muted-foreground group-data-highlighted:text-foreground"
        >
          {{ $t('projects.switcher.defaultBadge') }}
        </Badge>
        <span
          class="relative ml-auto flex size-5 shrink-0 items-center justify-center touch:w-auto touch:gap-1"
        >
          <DropdownMenuItemIndicator
            class="pointer-events-none flex group-focus-within:hidden group-hover:hidden touch:group-focus-within:flex touch:group-hover:flex"
          >
            <i
              class="icon-[lucide--check] text-foreground"
              aria-hidden="true"
            />
          </DropdownMenuItemIndicator>
          <Tooltip :delay-duration="0">
            <TooltipTrigger as-child>
              <Button
                type="button"
                variant="secondary"
                size="icon-sm"
                class="pointer-events-none absolute inset-0 opacity-0 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100 hover:bg-muted focus-visible:pointer-events-auto focus-visible:opacity-100 touch:pointer-events-auto touch:relative touch:opacity-100 touch:before:absolute touch:before:-inset-x-3 touch:before:-inset-y-1.5 touch:before:content-['']"
                :aria-label="$t('projects.switcher.manageProject')"
                data-testid="project-switcher-manage"
                @pointerdown.stop
                @pointerup.stop
                @keydown.enter.stop
                @keydown.space.stop
                @click.stop.prevent="openManageProject(project.id)"
              >
                <i
                  class="icon-[lucide--arrow-up-right] size-3.5"
                  aria-hidden="true"
                />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">
              {{ $t('projects.switcher.manageProject') }}
            </TooltipContent>
          </Tooltip>
        </span>
      </MenuRadioItem>
    </TextTooltip>
  </DropdownMenuRadioGroup>
  <template v-if="canCreate">
    <MenuSeparator />
    <MenuItem
      class="cursor-pointer"
      data-testid="project-switcher-create"
      @select="emit('create')"
    >
      <i class="icon-[lucide--plus]" aria-hidden="true" />
      {{ $t('projects.create.title') }}
    </MenuItem>
  </template>
</template>

<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import type { Project } from '@comfyorg/ingest-types'
import { DropdownMenuItemIndicator, DropdownMenuRadioGroup } from 'reka-ui'
import { computed, ref, useTemplateRef } from 'vue'

import { projectLabel } from '@/platform/workspace/projects/projectLabel'
import { trackManageProjectClicked } from '@/platform/workspace/projects/projectsTelemetry'
import {
  platformLink,
  platformLinkWindowFeatures,
} from '@/platform/workspace/utils/platformLink'

const {
  projects,
  activeProjectId,
  canCreate = false,
  disabled = false,
} = defineProps<{
  projects: Project[]
  activeProjectId?: string
  canCreate?: boolean
  disabled?: boolean
}>()

const emit = defineEmits<{
  select: [projectId: string]
  create: []
}>()

const searchQuery = ref('')
const searchInput = useTemplateRef('searchInput')

defineExpose({ focusSearch: () => searchInput.value?.focus() })

const filteredProjects = computed(() => {
  const query = searchQuery.value.trim().toLowerCase()
  return projects
    .map((project) => ({
      id: project.id,
      label: projectLabel(project),
      isDefault: project.is_default,
    }))
    .filter(({ label }) => label.toLowerCase().includes(query))
})

const noMatchQuery = computed(() =>
  filteredProjects.value.length === 0 ? searchQuery.value.trim() : '',
)

function openManageProject(projectId: string) {
  trackManageProjectClicked()
  window.open(
    platformLink(`/profile/projects/${encodeURIComponent(projectId)}`),
    '_blank',
    platformLinkWindowFeatures(),
  )
}
</script>
