import { fromPartial } from '@total-typescript/shoehorn'
import { union } from 'es-toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  currentProjectId,
  setSelectedProjectId
} from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { useWorkflowTabState } from '@/platform/workflow/persistence/composables/useWorkflowTabState'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { showUnsavedWorkDialog } from '@/platform/workspace/showUnsavedWorkDialog'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true
}))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/workspace/showUnsavedWorkDialog'))
vi.mock(import('@/platform/workflow/core/services/workflowService'))

const tabs = {
  open: [] as string[],
  active: undefined as string | undefined,
  modified: new Set<string>(),
  files: new Map<string, Set<string>>(),
  blankFiles: new Set<string>(),
  temporaryData: new Map<string, unknown>(),
  loadedFrom: new Map<string, string>(),
  closedIn: new Map<string, string>(),
  savedIn: new Map<string, string | undefined>(),
  blanks: 0
}

function viewedProject() {
  return currentProjectId() ?? 'proj-default'
}

function projectFiles(project = viewedProject()) {
  const files = tabs.files.get(project) ?? new Set<string>()
  tabs.files.set(project, files)
  return files
}

function hasFile(path: string) {
  return isBlank(path) ? tabs.blankFiles.has(path) : projectFiles().has(path)
}

function isBlank(path: string) {
  return path.startsWith('workflows/Unsaved Workflow')
}

function workflowAt(path: string) {
  return fromPartial<LoadedComfyWorkflow>({
    path,
    key: path.replace(/^workflows\//, ''),
    isTemporary: isBlank(path),
    isLoaded: true,
    isModified: tabs.modified.has(path),
    activeState: tabs.temporaryData.get(
      path
    ) as LoadedComfyWorkflow['activeState']
  })
}

function showTabs() {
  const openWorkflows = tabs.open.map(workflowAt)
  Object.assign(useWorkflowStore(), {
    openWorkflows,
    modifiedWorkflows: openWorkflows.filter(({ isModified }) => isModified),
    activeWorkflow: tabs.active ? workflowAt(tabs.active) : null
  })
}

function activate(path: string) {
  if (!tabs.loadedFrom.has(path)) tabs.loadedFrom.set(path, viewedProject())
  if (!tabs.open.includes(path)) tabs.open.push(path)
  tabs.active = path
  showTabs()
}

function openTabs(paths: string[], active: string) {
  paths.forEach((path) => projectFiles().add(path))
  tabs.open = []
  paths.forEach(activate)
  activate(active)
}

function close(path: string) {
  tabs.open = tabs.open.filter((open) => open !== path)
  tabs.modified.delete(path)
  tabs.loadedFrom.delete(path)
  tabs.closedIn.set(path, viewedProject())
  if (isBlank(path)) tabs.blankFiles.delete(path)
}

function fakeWorkflowTabs() {
  const workflowStore = useWorkflowStore()
  vi.mocked(workflowStore.getWorkflowByPath).mockImplementation((path) =>
    hasFile(path) ? workflowAt(path) : null
  )
  vi.mocked(workflowStore.isOpen).mockImplementation(({ path }) =>
    tabs.open.includes(path)
  )
  vi.mocked(workflowStore.isActive).mockImplementation(
    ({ path }) => tabs.active === path
  )
  vi.mocked(workflowStore.syncWorkflows).mockResolvedValue(undefined)
  vi.mocked(workflowStore.openWorkflowsInBackground).mockImplementation(
    ({ left = [], right = [] }) => {
      tabs.open = union(union(left, tabs.open), right)
      showTabs()
    }
  )
  vi.mocked(workflowStore.createTemporary).mockImplementation(
    (name = `Unsaved Workflow (${++tabs.blanks}).json`, workflowData) => {
      const basePath = `workflows/${name}`
      const path = tabs.blankFiles.has(basePath)
        ? `workflows/Unsaved Workflow (${++tabs.blanks}).json`
        : basePath
      tabs.blankFiles.add(path)
      if (workflowData !== undefined) tabs.temporaryData.set(path, workflowData)
      return workflowAt(path)
    }
  )
  const workflowService = useWorkflowService()
  vi.mocked(workflowService.openWorkflow).mockImplementation(
    async ({ path }) => {
      activate(path)
      return true
    }
  )
  vi.mocked(workflowService.loadBlankWorkflow).mockImplementation(async () => {
    const path = `workflows/Unsaved Workflow (${++tabs.blanks}).json`
    tabs.blankFiles.add(path)
    activate(path)
    return true
  })
  vi.mocked(workflowService.closeWorkflows).mockImplementation(
    async (workflows) => {
      workflows.forEach(({ path }) => close(path))
      showTabs()
    }
  )
  vi.mocked(workflowService.saveWorkflow).mockImplementation(
    async ({ path }) => {
      tabs.savedIn.set(path, currentProjectId())
      tabs.modified.delete(path)
      showTabs()
      return true
    }
  )
}

async function loadedSwitch() {
  await useProjectsStore().load()
  return useProjectSwitchStore()
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  sessionStorage.setItem(
    'Comfy.Workspace.Current',
    JSON.stringify({ type: 'team', id: 'ws-1' })
  )
  api.clientId = 'client-1'
  api.initialClientId = 'client-1'
  setSelectedProjectId(undefined)
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
  useSettingStore().$patch({
    settingValues: { 'Comfy.Workflow.Persist': true }
  })
  vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
  vi.mocked(showUnsavedWorkDialog).mockReset()
  tabs.files.clear()
  tabs.blankFiles.clear()
  tabs.temporaryData.clear()
  tabs.modified.clear()
  tabs.loadedFrom.clear()
  tabs.closedIn.clear()
  tabs.savedIn.clear()
  tabs.blanks = 0
  fakeWorkflowTabs()
  openTabs(['workflows/a.json', 'workflows/b.json'], 'workflows/b.json')
})

describe('useProjectSwitchStore', () => {
  it('shows no dialog when nothing is unsaved and opens a blank tab in an unvisited project', async () => {
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(showUnsavedWorkDialog).not.toHaveBeenCalled()
    expect(useProjectsStore().selectedProject?.id).toBe('proj-studio')
    expect(tabs.open).toHaveLength(1)
    expect(tabs.active).toBe(tabs.open[0])
    expect(isBlank(tabs.active ?? '')).toBe(true)
  })

  it('saves unsaved workflows to their own project before switching on Save and switch', async () => {
    vi.mocked(showUnsavedWorkDialog).mockResolvedValue(true)
    const projectSwitch = await loadedSwitch()
    tabs.modified.add('workflows/b.json')
    showTabs()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(showUnsavedWorkDialog).toHaveBeenCalledOnce()
    expect(tabs.savedIn.get('workflows/b.json')).toBeUndefined()
    expect(useProjectsStore().selectedProject?.id).toBe('proj-studio')

    openTabs(['workflows/studio.json'], 'workflows/studio.json')
    tabs.modified.add('workflows/studio.json')
    showTabs()

    expect(await projectSwitch.switchTo('proj-default')).toBe(true)

    expect(tabs.savedIn.get('workflows/studio.json')).toBe('proj-studio')
    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
  })

  it('discards unsaved edits and removes discarded drafts on Switch without saving', async () => {
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(false)
    const projectSwitch = await loadedSwitch()
    useWorkflowDraftStoreV2().saveDraft(
      'workflows/b.json',
      JSON.stringify({ id: 'discard-me', nodes: [] }),
      { name: 'b.json', isTemporary: false }
    )
    useWorkflowDraftStoreV2().saveDraft(
      'workflows/a.json',
      JSON.stringify({ id: 'keep-me', nodes: [] }),
      { name: 'a.json', isTemporary: false }
    )
    tabs.modified.add('workflows/b.json')
    showTabs()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()
    expect(useWorkflowService().closeWorkflows).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ warnIfUnsaved: false, keepDraft: true })
    )
    expect(tabs.closedIn.get('workflows/b.json')).toBe('proj-default')
    expect(tabs.modified.has('workflows/b.json')).toBe(false)
    expect(useProjectsStore().selectedProject?.id).toBe('proj-studio')

    setSelectedProjectId(undefined)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')).toBeNull()
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/a.json')
    ).not.toBeNull()
  })

  it('aborts the switch and stays in the source project if closeWorkflows leaves a tab open', async () => {
    const projectSwitch = await loadedSwitch()
    vi.mocked(useWorkflowService().closeWorkflows).mockImplementationOnce(
      async (workflows) => {
        if (workflows.length > 0) close(workflows[0].path)
        showTabs()
      }
    )

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(tabs.open).toEqual(['workflows/b.json'])
    expect(tabs.active).toBe('workflows/b.json')
  })

  it('stays in the project and changes nothing when the user closes the dialog with X', async () => {
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(null)
    const projectSwitch = await loadedSwitch()
    tabs.modified.add('workflows/b.json')
    showTabs()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()
    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(tabs.open).toEqual(['workflows/a.json', 'workflows/b.json'])
    expect(tabs.active).toBe('workflows/b.json')
    expect(tabs.modified.has('workflows/b.json')).toBe(true)
  })

  it('restores per-project tabs after a page reload', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    openTabs(
      ['workflows/studio-1.json', 'workflows/studio-2.json'],
      'workflows/studio-2.json'
    )
    await projectSwitch.switchTo('proj-default')

    sessionStorage.clear()
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' })
    )
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    await useProjectsStore().load()
    tabs.open = []
    tabs.active = undefined
    tabs.loadedFrom.clear()
    openTabs(['workflows/a.json', 'workflows/b.json'], 'workflows/b.json')

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(tabs.open).toEqual([
      'workflows/studio-1.json',
      'workflows/studio-2.json'
    ])
    expect(tabs.active).toBe('workflows/studio-2.json')

    expect(await projectSwitch.switchTo('proj-default')).toBe(true)

    expect(tabs.open).toEqual(['workflows/a.json', 'workflows/b.json'])
    expect(tabs.active).toBe('workflows/b.json')
  })

  it('recovers temporary workflows with drafts alongside saved tabs after reload', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    const draftPayload = {
      id: 'temp-draft-id',
      nodes: [{ id: 1, type: 'KSampler' }],
      links: [],
      groups: [],
      config: {},
      extra: { marker: 'keep-me' },
      version: 0.4
    }
    const tempPath = 'workflows/Unsaved Workflow (1).json'
    tabs.blankFiles.add(tempPath)
    projectFiles('proj-studio').add('workflows/studio.json')
    useWorkflowDraftStoreV2().saveDraft(
      tempPath,
      JSON.stringify(draftPayload),
      {
        name: 'Unsaved Workflow (1).json',
        isTemporary: true
      }
    )
    useWorkflowTabState().setOpenPaths(['workflows/studio.json', tempPath], 1)
    useWorkflowTabState().setActivePath(tempPath)

    sessionStorage.clear()
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' })
    )
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    await useProjectsStore().load()
    tabs.open = []
    tabs.active = undefined
    tabs.blankFiles.clear()
    tabs.temporaryData.clear()
    tabs.blanks = 0
    openTabs(['workflows/a.json'], 'workflows/a.json')

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(tabs.open).toHaveLength(2)
    expect(tabs.open[0]).toBe('workflows/studio.json')
    const restoredTempPath = tabs.open[1]
    expect(isBlank(restoredTempPath)).toBe(true)
    expect(tabs.active).toBe(restoredTempPath)
    expect(tabs.temporaryData.get(restoredTempPath)).toEqual(draftPayload)
    expect(useWorkflowTabState().getOpenPaths()?.paths).toEqual([
      'workflows/studio.json',
      restoredTempPath
    ])
  })

  it.for([{ initialReadOnly: false }, { initialReadOnly: true }])(
    'locks canvas editing during a delayed switch and restores read_only=$initialReadOnly',
    async ({ initialReadOnly }) => {
      const canvas = fromPartial<LGraphCanvas>({ read_only: initialReadOnly })
      const app = useApp()
      const previousCanvas = app.canvas
      app.canvas = canvas
      try {
        const projectSwitch = await loadedSwitch()

        let finishSync!: () => void
        vi.mocked(useWorkflowStore().syncWorkflows).mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              finishSync = resolve
            })
        )

        const switching = projectSwitch.switchTo('proj-studio')
        await vi.waitFor(() => expect(finishSync).toBeTypeOf('function'))

        expect(projectSwitch.isSwitching).toBe(true)
        expect(canvas.read_only).toBe(true)

        finishSync()
        expect(await switching).toBe(true)
        expect(projectSwitch.isSwitching).toBe(false)
        expect(canvas.read_only).toBe(initialReadOnly)
      } finally {
        app.canvas = previousCanvas
      }
    }
  )

  it('does nothing and writes no per-project keys when Projects is unavailable', async () => {
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('Projects off', 403, 'projects_not_available')
    )
    const projectSwitch = await loadedSwitch()
    tabs.modified.add('workflows/b.json')
    showTabs()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(showUnsavedWorkDialog).not.toHaveBeenCalled()
    expect(currentProjectId()).toBeUndefined()
    expect(
      Object.keys(localStorage).filter((key) => key.includes('~'))
    ).toEqual([])
  })

  it('brings back the tabs of a project when the user returns to it', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    openTabs(['workflows/studio.json'], 'workflows/studio.json')

    await projectSwitch.switchTo('proj-default')

    expect(tabs.open).toEqual(['workflows/a.json', 'workflows/b.json'])
    expect(tabs.active).toBe('workflows/b.json')

    await projectSwitch.switchTo('proj-studio')

    expect(tabs.open).toEqual(['workflows/studio.json'])
    expect(tabs.active).toBe('workflows/studio.json')
  })

  it('does not bring back a blank tab that closed on the switch', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    projectFiles().add('workflows/studio.json')
    activate('workflows/studio.json')

    await projectSwitch.switchTo('proj-default')
    await projectSwitch.switchTo('proj-studio')

    expect(tabs.open).toEqual(['workflows/studio.json'])
  })

  it('reloads a file that both projects have from the project it returns to', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    openTabs(['workflows/b.json'], 'workflows/b.json')
    expect(tabs.loadedFrom.get('workflows/b.json')).toBe('proj-studio')

    await projectSwitch.switchTo('proj-default')

    expect(tabs.loadedFrom.get('workflows/b.json')).toBe('proj-default')
  })

  it('keeps a blank tab and preserves remembered tabs in storage when restoration fails', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)

    await projectSwitch.switchTo('proj-default')

    expect(tabs.open).toHaveLength(1)
    expect(isBlank(tabs.active ?? '')).toBe(true)
    expect(useWorkflowTabState().getOpenPaths()).toEqual({
      paths: ['workflows/a.json', 'workflows/b.json'],
      activeIndex: 1
    })
    expect(useWorkflowTabState().getActivePath()).toBe('workflows/b.json')
  })

  it('closes the tabs of the old project before the project changes', async () => {
    const projectSwitch = await loadedSwitch()

    await projectSwitch.switchTo('proj-studio')

    expect(tabs.closedIn.get('workflows/a.json')).toBe('proj-default')
    expect(tabs.closedIn.get('workflows/b.json')).toBe('proj-default')
  })

  it('stays in the project when a blank tab cannot open', async () => {
    vi.mocked(useWorkflowService().loadBlankWorkflow).mockResolvedValue(false)
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(tabs.open).toEqual(['workflows/a.json', 'workflows/b.json'])
    expect(tabs.active).toBe('workflows/b.json')
  })

  it('opens the first saved tab when the remembered active tab is gone', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    projectFiles('proj-default').delete('workflows/b.json')

    await projectSwitch.switchTo('proj-default')

    expect(tabs.open).toEqual(['workflows/a.json'])
    expect(tabs.active).toBe('workflows/a.json')
  })

  it('does nothing when the user picks the project they are in', async () => {
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-default')).toBe(false)

    expect(showUnsavedWorkDialog).not.toHaveBeenCalled()
  })
})
