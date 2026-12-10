import { render, screen } from '@testing-library/vue'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import type { useJobList } from '@/platform/queue/composables/useJobList'
import JobHistorySidebarTab from '@/platform/queue/sidebar/JobHistorySidebarTab.vue'

vi.mock(import('@/platform/queue/composables/useJobList'), () => ({
  useJobList: () =>
    ({
      selectedJobTab: { value: 'All' },
      selectedWorkflowFilter: { value: 'all' },
      selectedSortMode: { value: 'mostRecent' },
      searchQuery: { value: '' },
      hasFailedJobs: { value: false },
      filteredTasks: { value: [] },
      groupedJobItems: { value: [] }
    }) as unknown as ReturnType<typeof useJobList>
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages }
})

describe('JobHistorySidebarTab project permissions', () => {
  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'project_admin in project',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true
    ],
    ['projects off', null, null, true]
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
            MediaLightbox: true
          }
        }
      })

      const label = i18n.global.t(
        'sideToolbar.queueProgressOverlay.clearQueueTooltip'
      )
      expect(screen.queryByRole('button', { name: label }) !== null).toBe(
        expected
      )
      expect(screen.queryByText(label) !== null).toBe(expected)
    }
  )
})
