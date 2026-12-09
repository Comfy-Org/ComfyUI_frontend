import { reportError } from '@comfyorg/telemetry/reportError'
import { waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { registerCoreSidebarTabs } from '@/composables/sidebarTabs/registerCoreSidebarTabs'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useSettingStore } from '@/platform/settings/settingStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useMenuItemStore } from '@/stores/menuItemStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import type { SidebarTabExtension } from '@/types/extensionTypes'

vi.mock(import('@/i18n'), () => ({
  t: (key: string) => key,
  te: () => false
}))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })

const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  }
}))

const stubTab = (id: string): SidebarTabExtension => ({
  id,
  title: id,
  type: 'vue',
  component: {}
})

vi.mock(import('@/platform/assets/integration/useAssetsSidebarTab'), () => ({
  useAssetsSidebarTab: () => stubTab('assets')
}))
vi.mock(import('@/platform/queue/sidebar/useJobHistorySidebarTab'), () => ({
  useJobHistorySidebarTab: () => stubTab('job-history')
}))
vi.mock(import('@/composables/sidebarTabs/useNodeLibrarySidebarTab'), () => ({
  useNodeLibrarySidebarTab: () => stubTab('node-library')
}))
vi.mock(
  import('@/platform/assets/integration/useModelLibrarySidebarTab'),
  () => ({
    useModelLibrarySidebarTab: () => stubTab('model-library')
  })
)
vi.mock(
  import('@/platform/workflow/management/composables/useWorkflowsSidebarTab'),
  () => ({ useWorkflowsSidebarTab: () => stubTab('workflows') })
)
vi.mock(
  import('@/platform/workflow/management/composables/useAppsSidebarTab'),
  () => ({ useAppsSidebarTab: () => stubTab('apps') })
)
vi.mock(import('@/platform/localMcp/registerLocalMcpSurface'), () => ({
  registerLocalMcpSurface: vi.fn()
}))

const registeredTabIds = () =>
  useSidebarTabStore().sidebarTabs.map((tab) => tab.id)

beforeEach(() => {
  distribution.isCloud = true
  vi.mocked(useMenuItemStore().registerCommands).mockImplementation(() => {})
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
})

describe('registerProjectsSidebarTab', () => {
  it('registers Projects first above Assets when QPO V2 is off', async () => {
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = false

    registerCoreSidebarTabs()

    await waitFor(() =>
      expect(registeredTabIds()).toEqual([
        'projects',
        'assets',
        'node-library',
        'model-library',
        'workflows',
        'apps'
      ])
    )
  })

  it('places Projects below Job history and above Assets when QPO V2 is on', async () => {
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = true

    registerCoreSidebarTabs()

    await waitFor(() =>
      expect(registeredTabIds()).toEqual([
        'job-history',
        'projects',
        'assets',
        'node-library',
        'model-library',
        'workflows',
        'apps'
      ])
    )
  })

  it('keeps Job history above Projects when QPO V2 is toggled on later', async () => {
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = false

    registerCoreSidebarTabs()
    await waitFor(() => expect(registeredTabIds()).toContain('projects'))

    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = true
    await nextTick()

    expect(registeredTabIds()).toEqual([
      'job-history',
      'projects',
      'assets',
      'node-library',
      'model-library',
      'workflows',
      'apps'
    ])
  })

  it('hides Projects without reporting an error on projects_not_available', async () => {
    vi.mocked(projectsApi.list).mockRejectedValue(
      new WorkspaceApiError('refused', 403, 'projects_not_available')
    )
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = false

    registerCoreSidebarTabs()

    await waitFor(() => expect(projectsApi.list).toHaveBeenCalledOnce())
    expect(registeredTabIds()).not.toContain('projects')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('does not request or register Projects outside Cloud', async () => {
    distribution.isCloud = false
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = false

    registerCoreSidebarTabs()
    await nextTick()

    expect(projectsApi.list).not.toHaveBeenCalled()
    expect(registeredTabIds()).not.toContain('projects')
  })

  it('unregisters Projects when switching to a workspace without Projects', async () => {
    vi.mocked(projectsApi.list)
      .mockResolvedValueOnce(listProjectsByRole.owner)
      .mockRejectedValueOnce(
        new WorkspaceApiError('refused', 403, 'projects_not_available')
      )
    useSettingStore().settingValues['Comfy.Queue.QPOV2'] = false

    registerCoreSidebarTabs()
    await waitFor(() => expect(registeredTabIds()).toContain('projects'))

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-2' })

    await waitFor(() => expect(projectsApi.list).toHaveBeenCalledTimes(2))
    expect(registeredTabIds()).not.toContain('projects')
  })
})
