<template>
  <div class="flex flex-col" data-testid="project-switcher-menu">
    <div class="flex items-center gap-2 px-3 py-1.5">
      <i
        class="icon-[lucide--search] text-muted-foreground"
        aria-hidden="true"
      />
      <input
        v-model="searchQuery"
        type="text"
        :placeholder="$t('projects.switcher.searchPlaceholder')"
        :aria-label="$t('projects.switcher.searchPlaceholder')"
        class="h-6 min-w-0 flex-1 border-none bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
        data-testid="project-switcher-search"
      />
      <Badge variant="square" severity="muted" aria-hidden="true">
        {{ $t('projects.switcher.escHint') }}
      </Badge>
    </div>
    <div class="my-1 h-px bg-border/50" />
    <div
      class="flex scrollbar-custom max-h-72 min-h-0 flex-col overflow-y-auto"
      data-testid="project-switcher-list"
    >
      <p
        v-if="noMatchQuery"
        class="m-0 px-3 py-1.5 text-sm text-muted-foreground"
      >
        {{ $t('projects.switcher.noResults', { query: noMatchQuery }) }}
      </p>
      <button
        v-for="project in filteredProjects"
        :key="project.id"
        type="button"
        :class="menuButtonClass"
        :disabled
        :aria-current="project.id === activeProjectId || undefined"
        @click="emit('select', project.id)"
      >
        <span :title="project.label" class="min-w-0 truncate">{{
          project.label
        }}</span>
        <Badge v-if="project.isDefault" variant="square" severity="secondary">
          {{ $t('projects.switcher.defaultBadge') }}
        </Badge>
        <i
          v-if="project.id === activeProjectId"
          class="ml-auto icon-[lucide--check] text-foreground"
          aria-hidden="true"
        />
      </button>
    </div>
    <template v-if="canCreate">
      <div class="my-1 h-px bg-border/50" />
      <button
        type="button"
        :class="menuButtonClass"
        data-testid="project-switcher-create"
        @click="emit('create')"
      >
        <i class="icon-[lucide--plus]" aria-hidden="true" />
        {{ $t('projects.create.title') }}
      </button>
    </template>
  </div>
</template>

<script setup lang="ts">
import type { Project } from '@comfyorg/ingest-types'
import { computed, ref } from 'vue'

import Badge from '@comfyorg/design-system/badge/Badge'
import { menuButtonClass } from '@comfyorg/design-system/lib/menu/menuStyles'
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
