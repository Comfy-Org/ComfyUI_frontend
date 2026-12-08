<template>
  <div
    data-testid="projects-page"
    class="relative flex size-full flex-col overflow-y-auto bg-background"
  >
    <Button
      variant="secondary"
      size="icon"
      class="absolute top-4 right-4"
      :aria-label="$t('g.close')"
      data-testid="projects-page-close"
      @click="closePage"
    >
      <i class="icon-[lucide--x]" aria-hidden="true" />
    </Button>

    <div class="mx-auto flex w-full max-w-6xl flex-col px-10 pt-14 pb-12">
      <h1 class="m-0 text-2xl font-normal text-foreground">
        {{ $t('projects.title') }}
      </h1>

      <div class="mt-4 mb-4 flex justify-end">
        <CreateProjectButton />
      </div>

      <Table class="rounded-xl border-border px-4 py-2">
        <TableHeader>
          <TableRow class="hover:bg-transparent">
            <TableHead class="h-12 text-xs">
              {{ $t('projects.list.name') }}
            </TableHead>
            <TableHead class="h-12 w-48 text-xs">
              {{ $t('projects.list.created') }}
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody
          class="[&_td]:border-b [&_td]:border-border/50 [&_tr:last-child_td]:border-b-0"
        >
          <TableRow
            v-for="project in orderedProjects"
            :key="project.id"
            class="border-b-0"
            :data-testid="`project-row-${project.id}`"
          >
            <TableCell class="py-3.5">
              <div class="flex items-center gap-2">
                <button
                  type="button"
                  class="cursor-pointer appearance-none border-0 bg-transparent p-0 text-left text-sm text-foreground hover:underline focus-visible:rounded-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  @click="openProject(project)"
                >
                  {{ displayName(project) }}
                </button>
                <Badge
                  v-if="project.is_default"
                  variant="outline"
                  class="border-border text-muted-foreground"
                >
                  {{ $t('projects.defaultBadge') }}
                </Badge>
              </div>
            </TableCell>
            <TableCell class="py-3.5 text-sm text-muted-foreground">
              {{ formatCreatedDate(project.create_time) }}
            </TableCell>
          </TableRow>
          <TableRow
            v-if="orderedProjects.length === 0"
            class="hover:bg-transparent"
          >
            <TableCell
              colspan="2"
              class="py-8 text-center text-sm text-muted-foreground"
            >
              {{ $t('projects.list.empty') }}
            </TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </div>
  </div>
</template>

<script setup lang="ts">
import type { Project } from '@comfyorg/ingest-types'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import Table from '@comfyorg/design-system/table/Table'
import TableBody from '@comfyorg/design-system/table/TableBody'
import TableCell from '@comfyorg/design-system/table/TableCell'
import TableHead from '@comfyorg/design-system/table/TableHead'
import TableHeader from '@comfyorg/design-system/table/TableHeader'
import TableRow from '@comfyorg/design-system/table/TableRow'
import CreateProjectButton from '@/platform/workspace/projects/CreateProjectButton.vue'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

const emit = defineEmits<{
  openProject: [project: Project]
}>()

const { t, locale } = useI18n()
const projectsStore = useProjectsStore()
const sidebarTabStore = useSidebarTabStore()

const orderedProjects = computed(() => [
  ...projectsStore.projects.filter((project) => project.is_default),
  ...projectsStore.projects.filter((project) => !project.is_default)
])

function displayName(project: Project): string {
  if (project.is_default && (!project.name || project.name === 'Default')) {
    return t('projects.defaultName')
  }
  return project.name
}

function formatCreatedDate(isoDate: string): string {
  const date = new Date(isoDate)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(locale.value, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  }).format(date)
}

function openProject(project: Project): void {
  emit('openProject', project)
}

function closePage(): void {
  sidebarTabStore.activeSidebarTabId = null
}
</script>
