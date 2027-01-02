import { render, screen } from '@testing-library/vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import type { useJobList } from '@/platform/queue/composables/useJobList'
import JobHistorySidebarTab from '@/platform/queue/sidebar/JobHistorySidebarTab.vue'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

type JobListReturn = ReturnType<typeof useJobList>

function createJobListMock(): JobListReturn {
  return {
    selectedJobTab: ref<JobListReturn['selectedJobTab']['value']>('All'),
    selectedWorkflowFilter: ref<'all' | 'current'>('all'),
    selectedSortMode:
      ref<JobListReturn['selectedSortMode']['value']>('mostRecent'),
    searchQuery: ref(''),
    hasFailedJobs: computed(() => false),
    hasHeldJobs: computed(() => false),
    allTasksSorted: computed(() => []),
    filteredTasks: computed(() => []),
    jobItems: computed(() => []),
    groupedJobItems: computed(() => []),
    currentNodeName: computed(() => '—'),
  }
}

vi.mock(import('@/platform/queue/composables/useJobList'), () => ({
  useJobList: createJobListMock,
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

describe('JobHistorySidebarTab project permissions', () => {
  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'project_admin in project',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true,
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true,
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true,
    ],
    ['projects off', null, null, true],
  ] as const)(
    'gates Clear queue label and button by project.queue permission for %s',
    async ([, response, projectId, expected]) => {
      onTestFinished(() => setSelectedProjectId(undefined))
      if (response) {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }

      render(JobHistorySidebarTab, {
        global: {
          plugins: [i18n],
          stubs: {
            JobHistoryActionsMenu: true,
            JobFilterActions: true,
            JobAssetsList: true,
            MediaLightbox: true,
          },
        },
      })

      const label = i18n.global.t(
        'sideToolbar.queueProgressOverlay.clearQueueTooltip',
      )
      expect(screen.queryByRole('button', { name: label }) !== null).toBe(
        expected,
      )
      expect(screen.queryByText(label) !== null).toBe(expected)
    },
  )
})
