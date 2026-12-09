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
        @select="emit('select', project.id)"
      >
        <span :title="project.label" class="min-w-0 truncate">{{
          project.label
        }}</span>
        <Badge v-if="project.isDefault" variant="square" severity="secondary">
          {{ $t('projects.switcher.defaultBadge') }}
        </Badge>
        <DropdownMenuItemIndicator class="ml-auto flex">
          <i class="icon-[lucide--check] text-foreground" aria-hidden="true" />
        </DropdownMenuItemIndicator>
      </MenuRadioItem>
    </TextTooltip>
  </DropdownMenuRadioGroup>
  <template v-if="canCreate">
    <MenuSeparator />
    <MenuItem data-testid="project-switcher-create" @select="emit('create')">
      <i class="icon-[lucide--plus]" aria-hidden="true" />
      {{ $t('projects.create.title') }}
    </MenuItem>
  </template>
</template>

<script setup lang="ts">
import type { Project } from '@comfyorg/ingest-types'
import { DropdownMenuItemIndicator, DropdownMenuRadioGroup } from 'reka-ui'
import { computed, ref, useTemplateRef } from 'vue'

import Badge from '@comfyorg/design-system/badge/Badge'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import TextTooltip from '@comfyorg/design-system/tooltip/TextTooltip'
import { projectLabel } from '@/platform/workspace/projects/projectLabel'

const {
  projects,
  activeProjectId,
  canCreate = false,
  disabled = false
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
      isDefault: project.is_default
    }))
    .filter(({ label }) => label.toLowerCase().includes(query))
})

const noMatchQuery = computed(() =>
  filteredProjects.value.length === 0 ? searchQuery.value.trim() : ''
)
</script>
