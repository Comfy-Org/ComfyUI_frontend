import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import { union } from 'es-toolkit'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import {
  addNode,
  pointerEvent,
  createCanvas,
  keyEvent,
} from '@/lib/litegraph/src/__fixtures__/canvasHarness'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  currentProjectId,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabState } from '@/platform/workflow/persistence/composables/useWorkflowTabState'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { isUnrecoveredDraftPath } from '@/platform/workspace/projects/projectSwitchState'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { showUnsavedWorkDialog } from '@/platform/workspace/showUnsavedWorkDialog'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
}))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/workspace/showUnsavedWorkDialog'))
vi.mock(import('@/platform/workflow/management/services/workflowService'))

function isBlank(path: string) {
  return path.startsWith('workflows/Unsaved Workflow')
}

function createTabsScenario() {
  const state = {
    open: [] as string[],
    active: undefined as string | undefined,
    modified: new Set<string>(),
    files: new Map<string, Set<string>>(),
    blankFiles: new Set<string>(),
    temporaryData: new Map<string, unknown>(),
    loadedFrom: new Map<string, string>(),
    closedIn: new Map<string, string>(),
    savedIn: new Map<string, string | undefined>(),
    blanks: 0,
  }

  function viewedProject() {
    return currentProjectId() ?? 'proj-default'
  }

  function projectFiles(project = viewedProject()) {
    const files = state.files.get(project) ?? new Set<string>()
    state.files.set(project, files)
    return files
  }

  function hasFile(path: string) {
    return isBlank(path) ? state.blankFiles.has(path) : projectFiles().has(path)
  }

  function workflowAt(path: string) {
    return fromPartial<LoadedComfyWorkflow>({
      instanceId: `${viewedProject()}:${path}`,
      path,
      key: path.replace(/^workflows\//, ''),
      isTemporary: isBlank(path),
      isLoaded: true,
      isModified: state.modified.has(path),
      activeState: state.temporaryData.get(
        path,
      ) as LoadedComfyWorkflow['activeState'],
    })
  }

  function showTabs() {
    const openWorkflows = state.open.map(workflowAt)
    Object.assign(useWorkflowStore(), {
      openWorkflows,
      modifiedWorkflows: openWorkflows.filter(({ isModified }) => isModified),
      activeWorkflow: state.active ? workflowAt(state.active) : null,
    })
  }

  function activate(path: string) {
    if (!state.loadedFrom.has(path)) state.loadedFrom.set(path, viewedProject())
    if (!state.open.includes(path)) state.open.push(path)
    state.active = path
    showTabs()
  }

  function openTabs(paths: string[], active: string) {
    paths.forEach((path) => projectFiles().add(path))
    state.open = []
    paths.forEach(activate)
    activate(active)
  }

  function close(path: string) {
    state.open = state.open.filter((open) => open !== path)
    state.modified.delete(path)
    state.loadedFrom.delete(path)
    state.closedIn.set(path, viewedProject())
    if (isBlank(path)) state.blankFiles.delete(path)
  }

  const workflowStore = useWorkflowStore()
  vi.mocked(workflowStore.getWorkflowByPath).mockImplementation((path) =>
    hasFile(path) ? workflowAt(path) : null,
  )
  vi.mocked(workflowStore.isOpen).mockImplementation(({ path }) =>
    state.open.includes(path),
  )
  vi.mocked(workflowStore.isActive).mockImplementation(
    ({ path }) => state.active === path,
  )
  vi.mocked(workflowStore.syncWorkflows).mockResolvedValue(undefined)
  vi.mocked(workflowStore.openWorkflowsInBackground).mockImplementation(
    ({ left = [], right = [] }) => {
      state.open = union(union(left, state.open), right)
      showTabs()
    },
  )
  vi.mocked(workflowStore.createTemporary).mockImplementation(
    (name = `Unsaved Workflow (${++state.blanks}).json`, workflowData) => {
      const basePath = `workflows/${name}`
      const path = state.blankFiles.has(basePath)
        ? `workflows/Unsaved Workflow (${++state.blanks}).json`
        : basePath
      state.blankFiles.add(path)
      if (workflowData !== undefined)
        state.temporaryData.set(path, workflowData)
      return workflowAt(path)
    },
  )
  vi.mocked(workflowStore.closeWorkflow).mockImplementation(
    async (workflow, options) => {
      close(workflow.path)
      if (!options?.keepDraft) {
        useWorkflowDraftStoreV2().removeDraft(workflow.path)
      }
      showTabs()
    },
  )
  const workflowService = useWorkflowService()
  vi.mocked(workflowService.openWorkflow).mockImplementation(
    async ({ path }) => {
      activate(path)
      return true
    },
  )
  vi.mocked(workflowService.loadBlankWorkflow).mockImplementation(async () => {
    const path = `workflows/Unsaved Workflow (${++state.blanks}).json`
    state.blankFiles.add(path)
    activate(path)
    return true
  })
  vi.mocked(workflowService.closeWorkflows).mockImplementation(
    async (workflows) => {
      workflows.forEach(({ path }) => close(path))
      showTabs()
    },
  )
  vi.mocked(workflowService.saveWorkflow).mockImplementation(
    async ({ path }) => {
      state.savedIn.set(path, currentProjectId())
      state.modified.delete(path)
      showTabs()
      return true
    },
  )

  return {
    state,
    projectFiles,
    showTabs,
    activate,
    openTabs,
    close,
  }
}

async function loadedSwitch() {
  await useProjectsStore().load()
  return useProjectSwitchStore()
}

describe('useProjectSwitchStore', () => {
  let scenario: ReturnType<typeof createTabsScenario>

  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' }),
    )
    api.clientId = 'client-1'
    api.initialClientId = 'client-1'
    setSelectedProjectId(undefined)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    useSettingStore().$patch({
      settingValues: { 'Comfy.Workflow.Persist': true },
    })
    vi.mocked(projectsApi.list).mockResolvedValue(listProjectsByRole.owner)
    vi.mocked(showUnsavedWorkDialog).mockReset()
    scenario = createTabsScenario()
    scenario.openTabs(
      ['workflows/a.json', 'workflows/b.json'],
      'workflows/b.json',
    )
  })

  it('shows no dialog when nothing is unsaved and opens a blank tab in an unvisited project', async () => {
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(showUnsavedWorkDialog).not.toHaveBeenCalled()
    expect(useProjectsStore().selectedProject?.id).toBe('proj-studio')
    expect(scenario.state.open).toHaveLength(1)
    expect(scenario.state.active).toBe(scenario.state.open[0])
    expect(isBlank(scenario.state.active ?? '')).toBe(true)
  })

  it('saves unsaved workflows to their own project before switching on Save and switch', async () => {
    vi.mocked(showUnsavedWorkDialog).mockResolvedValue(true)
    const projectSwitch = await loadedSwitch()
    scenario.state.modified.add('workflows/b.json')
    scenario.showTabs()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(showUnsavedWorkDialog).toHaveBeenCalledOnce()
    expect(scenario.state.savedIn.get('workflows/b.json')).toBeUndefined()
    expect(useProjectsStore().selectedProject?.id).toBe('proj-studio')

    scenario.openTabs(['workflows/studio.json'], 'workflows/studio.json')
    scenario.state.modified.add('workflows/studio.json')
    scenario.showTabs()

    expect(await projectSwitch.switchTo('proj-default')).toBe(true)

    expect(scenario.state.savedIn.get('workflows/studio.json')).toBe(
      'proj-studio',
    )
    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
  })

  it('discards unsaved edits and removes discarded drafts on Switch without saving', async () => {
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(false)
    const projectSwitch = await loadedSwitch()
    useWorkflowDraftStoreV2().saveDraft(
      'workflows/b.json',
      JSON.stringify({ id: 'discard-me', nodes: [] }),
      { name: 'b.json', isTemporary: false },
    )
    useWorkflowDraftStoreV2().saveDraft(
      'workflows/a.json',
      JSON.stringify({ id: 'keep-me', nodes: [] }),
      { name: 'a.json', isTemporary: false },
    )
    scenario.state.modified.add('workflows/b.json')
    scenario.showTabs()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()
    expect(useWorkflowService().closeWorkflows).toHaveBeenCalledWith(
      expect.any(Array),
      expect.objectContaining({ warnIfUnsaved: false, keepDraft: true }),
    )
    expect(scenario.state.closedIn.get('workflows/b.json')).toBe('proj-default')
    expect(scenario.state.modified.has('workflows/b.json')).toBe(false)
    expect(useProjectsStore().selectedProject?.id).toBe('proj-studio')

    setSelectedProjectId(undefined)
    expect(useWorkflowDraftStoreV2().getDraft('workflows/b.json')).toBeNull()
    expect(
      useWorkflowDraftStoreV2().getDraft('workflows/a.json'),
    ).not.toBeNull()

    clearProjectWorkflowMeta()
    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
    scenario.openTabs(['workflows/studio.json'], 'workflows/studio.json')
    setProjectWorkflowMeta('proj-studio:workflows/studio.json', {
      id: 'wf-studio-1',
      projectId: 'proj-studio',
      latestVersion: 1,
    })
    const projectDraftKey = 'projects/proj-studio/wf-studio-1'
    useWorkflowDraftStoreV2().saveDraft(
      projectDraftKey,
      JSON.stringify({ id: 'discard-project-draft', nodes: [] }),
      { name: 'studio.json', isTemporary: false },
    )
    scenario.state.modified.add('workflows/studio.json')
    scenario.showTabs()
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(false)

    expect(await projectSwitch.switchTo('proj-default')).toBe(true)

    setSelectedProjectId('proj-studio')
    expect(useWorkflowDraftStoreV2().getDraft(projectDraftKey)).toBeNull()
    clearProjectWorkflowMeta()
  })

  it('removes the legacy project draft when discarded on switch', async () => {
    const projectSwitch = await loadedSwitch()
    const draftStore = useWorkflowDraftStoreV2()
    const projectDraftKey = 'projects/proj-studio/wf-legacy'
    const legacyDraftData = JSON.stringify({ id: 'legacy-draft', nodes: [] })
    draftStore.saveDraft(projectDraftKey, legacyDraftData, {
      name: 'studio.json',
      isTemporary: false,
    })

    try {
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
      expect(draftStore.getDraft(projectDraftKey)?.data).toBe(legacyDraftData)

      scenario.openTabs(['workflows/studio.json'], 'workflows/studio.json')
      setProjectWorkflowMeta('proj-studio:workflows/studio.json', {
        id: 'wf-legacy',
        projectId: 'proj-studio',
        latestVersion: 1,
      })
      scenario.state.modified.add('workflows/studio.json')
      scenario.showTabs()
      vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(false)

      expect(await projectSwitch.switchTo('proj-default')).toBe(true)
      expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

      expect(draftStore.getDraft(projectDraftKey)).toBeNull()
    } finally {
      clearProjectWorkflowMeta()
    }

    setSelectedProjectId(undefined)
    expect(draftStore.getDraft(projectDraftKey)).toBeNull()
  })

  it('aborts the switch and stays in the source project if closeWorkflows leaves a tab open', async () => {
    const projectSwitch = await loadedSwitch()
    vi.mocked(useWorkflowService().closeWorkflows).mockImplementationOnce(
      async (workflows) => {
        if (workflows.length > 0) scenario.close(workflows[0].path)
        scenario.showTabs()
      },
    )

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(scenario.state.open).toEqual(['workflows/b.json'])
    expect(scenario.state.active).toBe('workflows/b.json')
  })

  it('stays in the project and changes nothing when the user closes the dialog with X', async () => {
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(null)
    const projectSwitch = await loadedSwitch()
    scenario.state.modified.add('workflows/b.json')
    scenario.showTabs()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()
    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(scenario.state.open).toEqual([
      'workflows/a.json',
      'workflows/b.json',
    ])
    expect(scenario.state.active).toBe('workflows/b.json')
    expect(scenario.state.modified.has('workflows/b.json')).toBe(true)
  })

  it('stays in the project and closes nothing when the chosen project is gone after the dialog', async () => {
    let answerDialog!: (choice: boolean) => void
    vi.mocked(showUnsavedWorkDialog).mockReturnValueOnce(
      new Promise((resolve) => {
        answerDialog = resolve
      }),
    )
    const projectSwitch = await loadedSwitch()
    scenario.state.modified.add('workflows/b.json')
    scenario.showTabs()

    const outcome = projectSwitch.switchToOutcome('proj-studio')
    await vi.waitFor(() => expect(showUnsavedWorkDialog).toHaveBeenCalled())
    vi.mocked(projectsApi.list).mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: listProjectsByRole.owner.projects.filter(
        ({ id }) => id !== 'proj-studio',
      ),
    })
    await useProjectsStore().refresh()
    answerDialog(true)

    expect(await outcome).toBe('stayed')
    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(scenario.state.open).toEqual([
      'workflows/a.json',
      'workflows/b.json',
    ])
    expect(scenario.state.active).toBe('workflows/b.json')
  })

  it('restores per-project tabs after a page reload', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    scenario.openTabs(
      ['workflows/studio-1.json', 'workflows/studio-2.json'],
      'workflows/studio-2.json',
    )
    await projectSwitch.switchTo('proj-default')

    sessionStorage.clear()
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' }),
    )
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    await useProjectsStore().load()
    scenario.state.open = []
    scenario.state.active = undefined
    scenario.state.loadedFrom.clear()
    scenario.openTabs(
      ['workflows/a.json', 'workflows/b.json'],
      'workflows/b.json',
    )

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(scenario.state.open).toEqual([
      'workflows/studio-1.json',
      'workflows/studio-2.json',
    ])
    expect(scenario.state.active).toBe('workflows/studio-2.json')

    expect(await projectSwitch.switchTo('proj-default')).toBe(true)

    expect(scenario.state.open).toEqual([
      'workflows/a.json',
      'workflows/b.json',
    ])
    expect(scenario.state.active).toBe('workflows/b.json')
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
      version: 0.4,
    }
    const tempPath = 'workflows/Unsaved Workflow (1).json'
    scenario.state.blankFiles.add(tempPath)
    scenario.projectFiles('proj-studio').add('workflows/studio.json')
    useWorkflowDraftStoreV2().saveDraft(
      tempPath,
      JSON.stringify(draftPayload),
      {
        name: 'Unsaved Workflow (1).json',
        isTemporary: true,
      },
    )
    useWorkflowTabState().setOpenPaths(['workflows/studio.json', tempPath], 1)
    useWorkflowTabState().setActivePath(tempPath)

    sessionStorage.clear()
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' }),
    )
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    await useProjectsStore().load()
    scenario.state.open = []
    scenario.state.active = undefined
    scenario.state.blankFiles.clear()
    scenario.state.temporaryData.clear()
    scenario.state.blanks = 0
    scenario.openTabs(['workflows/a.json'], 'workflows/a.json')

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(scenario.state.open).toHaveLength(2)
    expect(scenario.state.open[0]).toBe('workflows/studio.json')
    const restoredTempPath = scenario.state.open[1]
    expect(isBlank(restoredTempPath)).toBe(true)
    expect(scenario.state.active).toBe(restoredTempPath)
    expect(scenario.state.temporaryData.get(restoredTempPath)).toEqual(
      draftPayload,
    )
    expect(useWorkflowTabState().getOpenPaths()?.paths).toEqual([
      'workflows/studio.json',
      restoredTempPath,
    ])
  })

  it('persists remapped temporary draft paths when the active target tab fails to open', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    const draftPayload = { id: 'remapped-temp', nodes: [] }
    const originalTempPath = 'workflows/Unsaved Workflow (1).json'
    scenario.projectFiles('proj-studio').add('workflows/studio.json')
    useWorkflowDraftStoreV2().saveDraft(
      originalTempPath,
      JSON.stringify(draftPayload),
      { name: 'Unsaved Workflow (1).json', isTemporary: true },
    )
    useWorkflowTabState().setOpenPaths(
      [originalTempPath, 'workflows/studio.json'],
      1,
    )
    useWorkflowTabState().setActivePath('workflows/studio.json')

    sessionStorage.clear()
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' }),
    )
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    await useProjectsStore().load()
    scenario.state.open = []
    scenario.state.active = undefined
    scenario.state.blankFiles.clear()
    scenario.state.temporaryData.clear()
    scenario.state.blanks = 0
    scenario.openTabs(['workflows/a.json'], 'workflows/a.json')

    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    const remappedTempPath = 'workflows/Unsaved Workflow (1) (2).json'
    expect(useWorkflowTabState().getOpenPaths()).toEqual({
      paths: [remappedTempPath, 'workflows/studio.json'],
      activeIndex: 1,
    })
    expect(useWorkflowTabState().getActivePath()).toBe('workflows/studio.json')
    expect(useWorkflowDraftStoreV2().getDraft(remappedTempPath)?.data).toBe(
      JSON.stringify(draftPayload),
    )
  })

  it('unregisters recovered temporary workflows on failed restore while keeping their drafts', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')

    const originalTempPath = 'workflows/Unsaved Workflow (1).json'
    const draftPayload = { id: 'failed-restore-temp-draft', nodes: [] }
    scenario.projectFiles('proj-studio').add('workflows/studio.json')
    useWorkflowDraftStoreV2().saveDraft(
      originalTempPath,
      JSON.stringify(draftPayload),
      { name: 'Unsaved Workflow (1).json', isTemporary: true },
    )
    useWorkflowTabState().setOpenPaths(
      [originalTempPath, 'workflows/studio.json'],
      1,
    )
    useWorkflowTabState().setActivePath('workflows/studio.json')

    sessionStorage.clear()
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'ws-1' }),
    )
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    await useProjectsStore().load()
    scenario.state.open = []
    scenario.state.active = undefined
    scenario.state.blankFiles.clear()
    scenario.state.temporaryData.clear()
    scenario.state.blanks = 0
    scenario.openTabs(['workflows/a.json'], 'workflows/a.json')

    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    const remappedTempPath = 'workflows/Unsaved Workflow (1) (2).json'
    expect(useWorkflowStore().closeWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ path: remappedTempPath }),
      { keepDraft: true },
    )
    expect(useWorkflowStore().getWorkflowByPath(remappedTempPath)).toBeNull()
    expect(useWorkflowDraftStoreV2().getDraft(remappedTempPath)?.data).toBe(
      JSON.stringify(draftPayload),
    )
  })

  it('retains pending remembered strip when leaving after a failed restore and reloading', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')

    const originalTempPath = 'workflows/Unsaved Workflow (1).json'
    const draftPayload = { id: 'pending-restore-temp-draft', nodes: [] }
    scenario.projectFiles('proj-studio').add('workflows/studio.json')
    useWorkflowDraftStoreV2().saveDraft(
      originalTempPath,
      JSON.stringify(draftPayload),
      { name: 'Unsaved Workflow (1).json', isTemporary: true },
    )
    useWorkflowTabState().setOpenPaths(
      [originalTempPath, 'workflows/studio.json'],
      1,
    )
    useWorkflowTabState().setActivePath('workflows/studio.json')

    const simulateReload = async () => {
      sessionStorage.clear()
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-1' }),
      )
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
      await useProjectsStore().load()
      scenario.state.open = []
      scenario.state.active = undefined
      scenario.state.blankFiles.clear()
      scenario.state.temporaryData.clear()
      scenario.state.blanks = 0
      scenario.openTabs(['workflows/a.json'], 'workflows/a.json')
    }

    await simulateReload()

    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)
    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(await projectSwitch.switchTo('proj-default')).toBe(true)

    await simulateReload()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(scenario.state.open).toEqual([
      'workflows/Unsaved Workflow (1) (2).json',
      'workflows/studio.json',
    ])
    expect(scenario.state.active).toBe('workflows/studio.json')
    expect(
      scenario.state.temporaryData.get(
        'workflows/Unsaved Workflow (1) (2).json',
      ),
    ).toEqual(draftPayload)
  })

  it('keeps pending recovery paths when the fallback blank is edited and saved before switching', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')

    const originalTempPath = 'workflows/Unsaved Workflow (1).json'
    const draftPayload = { id: 'pending-after-save-draft', nodes: [] }
    scenario.projectFiles('proj-studio').add('workflows/studio.json')
    useWorkflowDraftStoreV2().saveDraft(
      originalTempPath,
      JSON.stringify(draftPayload),
      { name: 'Unsaved Workflow (1).json', isTemporary: true },
    )
    useWorkflowTabState().setOpenPaths(
      [originalTempPath, 'workflows/studio.json'],
      1,
    )
    useWorkflowTabState().setActivePath('workflows/studio.json')

    const simulateReload = async () => {
      sessionStorage.clear()
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-1' }),
      )
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
      await useProjectsStore().load()
      scenario.state.open = []
      scenario.state.active = undefined
      scenario.state.blankFiles.clear()
      scenario.state.temporaryData.clear()
      scenario.state.blanks = 0
      scenario.openTabs(['workflows/a.json'], 'workflows/a.json')
    }

    await simulateReload()

    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)
    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    const fallbackPath = scenario.state.active!
    scenario.state.modified.add(fallbackPath)
    scenario.showTabs()

    const savedFallbackPath = 'workflows/fallback-saved.json'
    vi.mocked(useWorkflowService().saveWorkflow).mockImplementationOnce(
      async () => {
        scenario.projectFiles('proj-studio').add(savedFallbackPath)
        scenario.state.blankFiles.delete(fallbackPath)
        scenario.state.modified.delete(fallbackPath)
        scenario.state.open = scenario.state.open.map((path) =>
          path === fallbackPath ? savedFallbackPath : path,
        )
        scenario.state.active = savedFallbackPath
        scenario.showTabs()
        return true
      },
    )
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(true)

    expect(await projectSwitch.switchTo('proj-default')).toBe(true)
    expect(useWorkflowService().saveWorkflow).toHaveBeenCalledTimes(1)

    await simulateReload()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(scenario.state.open).toEqual([
      'workflows/Unsaved Workflow (1) (2).json',
      'workflows/studio.json',
      savedFallbackPath,
    ])
    expect(scenario.state.active).toBe('workflows/studio.json')
    expect(
      scenario.state.temporaryData.get(
        'workflows/Unsaved Workflow (1) (2).json',
      ),
    ).toEqual(draftPayload)
  })

  it('does not treat the holding blank as restored and protects the stored draft when tryMoveDraft fails', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')

    const originalTempPath = 'workflows/Unsaved Workflow (1).json'
    const draftPayload = { id: 'quota-protected-draft', nodes: [{ id: 1 }] }
    const draftStore = useWorkflowDraftStoreV2()
    draftStore.saveDraft(originalTempPath, JSON.stringify(draftPayload), {
      name: 'Unsaved Workflow (1).json',
      isTemporary: true,
    })
    useWorkflowTabState().setOpenPaths([originalTempPath], 0)
    useWorkflowTabState().setActivePath(originalTempPath)

    const simulateReload = async () => {
      sessionStorage.clear()
      sessionStorage.setItem(
        'Comfy.Workspace.Current',
        JSON.stringify({ type: 'team', id: 'ws-1' }),
      )
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-other' })
      Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
      await useProjectsStore().load()
      scenario.state.open = []
      scenario.state.active = undefined
      scenario.state.blankFiles.clear()
      scenario.state.temporaryData.clear()
      scenario.state.blanks = 0
      scenario.openTabs(['workflows/a.json'], 'workflows/a.json')
    }

    await simulateReload()

    const moveSpy = vi
      .spyOn(draftStore, 'tryMoveDraft')
      .mockReturnValueOnce(false)
    vi.mocked(useWorkflowService().openWorkflow).mockClear()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    const studioScope = draftStore.getScope()
    expect(moveSpy).toHaveBeenCalledTimes(1)
    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalled()
    expect(isUnrecoveredDraftPath(studioScope, originalTempPath)).toBe(true)
    expect(useWorkflowTabState().getOpenPaths()?.paths).toEqual([
      originalTempPath,
    ])
    expect(draftStore.getDraft(originalTempPath)?.data).toBe(
      JSON.stringify(draftPayload),
    )

    scenario.state.modified.add(originalTempPath)
    scenario.showTabs()
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(false)

    expect(await projectSwitch.switchTo('proj-default')).toBe(true)
    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(isUnrecoveredDraftPath(studioScope, originalTempPath)).toBe(false)
    expect(scenario.state.open).toEqual([originalTempPath])
    expect(scenario.state.temporaryData.get(originalTempPath)).toEqual(
      draftPayload,
    )
  })

  function installCanvas() {
    const canvas = createCanvas(new LGraph())
    const app = useApp()
    const previousCanvas = app.canvas
    app.canvas = canvas
    onTestFinished(() => {
      app.canvas = previousCanvas
      canvas.unbindEvents()
      canvas.canvas.remove()
    })
    return canvas
  }

  async function startDelayedSwitch() {
    const projectSwitch = await loadedSwitch()
    let finishSync!: () => void
    vi.mocked(useWorkflowStore().syncWorkflows).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSync = resolve
        }),
    )
    const switching = projectSwitch.switchTo('proj-studio')
    await vi.waitFor(() => expect(finishSync).toBeTypeOf('function'))
    return { projectSwitch, switching, finishSync }
  }

  it.for([{ initialReadOnly: false }, { initialReadOnly: true }])(
    'locks canvas editing during a delayed switch and restores read_only=$initialReadOnly',
    async ({ initialReadOnly }) => {
      const canvas = installCanvas()
      canvas.read_only = initialReadOnly
      const { projectSwitch, switching, finishSync } =
        await startDelayedSwitch()
      expect(projectSwitch.isSwitching).toBe(true)
      expect(canvas.read_only).toBe(true)
      finishSync()
      expect(await switching).toBe(true)
      expect(projectSwitch.isSwitching).toBe(false)
      expect(canvas.read_only).toBe(initialReadOnly)
    },
  )

  it('keeps editing locked until the switch finishes when Space is released first', async () => {
    const canvas = installCanvas()
    canvas.processKey(keyEvent('keydown', ' '))
    const { switching, finishSync } = await startDelayedSwitch()
    canvas.processKey(keyEvent('keyup', ' '))
    expect(canvas.read_only).toBe(true)
    finishSync()
    expect(await switching).toBe(true)
    expect(canvas.read_only).toBe(false)
  })

  it('restores editing when Space is released after switching projects', async () => {
    const canvas = installCanvas()
    const projectSwitch = await loadedSwitch()
    canvas.processKey(keyEvent('keydown', ' '))
    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
    expect(canvas.read_only).toBe(true)
    canvas.processKey(keyEvent('keyup', ' '))
    expect(canvas.read_only).toBe(false)
  })

  it('restores editing when a Space-panned link drag blurs after a project switch', async () => {
    const canvas = installCanvas()
    const projectSwitch = await loadedSwitch()
    const graph = canvas.graph
    assert.exists(graph)
    const node = addNode(graph, 'Source', 20, 40)
    node.addOutput('value', 'number')
    node.updateArea()
    canvas.visible_nodes = [node]
    const [x, y] = node.getOutputPos(0)
    canvas.processMouseDown(pointerEvent('pointerdown', x, y))
    canvas.processMouseMove(pointerEvent('pointermove', 400, 300))
    expect(canvas.linkConnector.isConnecting).toBe(true)
    canvas.processKey(keyEvent('keydown', ' '))
    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)
    expect(canvas.read_only).toBe(true)
    window.dispatchEvent(new Event('blur'))
    expect(canvas.linkConnector.isConnecting).toBe(false)
    expect(canvas.read_only).toBe(false)
  })

  it('does nothing and writes no per-project keys when Projects is unavailable', async () => {
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('Projects off', 403, 'projects_not_available'),
    )
    const projectSwitch = await loadedSwitch()
    scenario.state.modified.add('workflows/b.json')
    scenario.showTabs()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(showUnsavedWorkDialog).not.toHaveBeenCalled()
    expect(currentProjectId()).toBeUndefined()
    expect(
      Object.keys(localStorage).filter((key) => key.includes('~')),
    ).toEqual([])
  })

  it('brings back the tabs of a project when the user returns to it', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    scenario.openTabs(['workflows/studio.json'], 'workflows/studio.json')

    await projectSwitch.switchTo('proj-default')

    expect(scenario.state.open).toEqual([
      'workflows/a.json',
      'workflows/b.json',
    ])
    expect(scenario.state.active).toBe('workflows/b.json')

    await projectSwitch.switchTo('proj-studio')

    expect(scenario.state.open).toEqual(['workflows/studio.json'])
    expect(scenario.state.active).toBe('workflows/studio.json')
  })

  it('does not bring back a blank tab that closed on the switch', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    scenario.projectFiles().add('workflows/studio.json')
    scenario.activate('workflows/studio.json')

    await projectSwitch.switchTo('proj-default')
    await projectSwitch.switchTo('proj-studio')

    expect(scenario.state.open).toEqual(['workflows/studio.json'])
  })

  it('reloads a file that both projects have from the project it returns to', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    scenario.openTabs(['workflows/b.json'], 'workflows/b.json')
    expect(scenario.state.loadedFrom.get('workflows/b.json')).toBe(
      'proj-studio',
    )

    await projectSwitch.switchTo('proj-default')

    expect(scenario.state.loadedFrom.get('workflows/b.json')).toBe(
      'proj-default',
    )
  })

  it('keeps a blank tab and preserves remembered tabs in storage when restoration fails', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)

    await projectSwitch.switchTo('proj-default')

    expect(scenario.state.open).toHaveLength(1)
    expect(isBlank(scenario.state.active ?? '')).toBe(true)
    expect(useWorkflowTabState().getOpenPaths()).toEqual({
      paths: ['workflows/a.json', 'workflows/b.json'],
      activeIndex: 1,
    })
    expect(useWorkflowTabState().getActivePath()).toBe('workflows/b.json')
  })

  it('closes the tabs of the old project before the project changes', async () => {
    const projectSwitch = await loadedSwitch()

    await projectSwitch.switchTo('proj-studio')

    expect(scenario.state.closedIn.get('workflows/a.json')).toBe('proj-default')
    expect(scenario.state.closedIn.get('workflows/b.json')).toBe('proj-default')
  })

  it('stays in the project when a blank tab cannot open', async () => {
    vi.mocked(useWorkflowService().loadBlankWorkflow).mockResolvedValue(false)
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(scenario.state.open).toEqual([
      'workflows/a.json',
      'workflows/b.json',
    ])
    expect(scenario.state.active).toBe('workflows/b.json')
  })

  it('opens the first saved tab when the remembered active tab is gone', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    scenario.projectFiles('proj-default').delete('workflows/b.json')

    await projectSwitch.switchTo('proj-default')

    expect(scenario.state.open).toEqual(['workflows/a.json'])
    expect(scenario.state.active).toBe('workflows/a.json')
  })

  it('does nothing when the user picks the project they are in', async () => {
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-default')).toBe(false)

    expect(showUnsavedWorkDialog).not.toHaveBeenCalled()
  })

  it('tracks projects:project_switched as failed when saving unsaved work fails', async () => {
    scenario.state.modified.add('workflows/b.json')
    scenario.showTabs()
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(true)
    vi.mocked(useWorkflowService().saveWorkflow).mockRejectedValueOnce(
      new Error('disk full'),
    )
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(
      vi
        .mocked(useTelemetry()!.trackProjectsEvent)
        .mock.calls.map(([event]) => event),
    ).toEqual([
      {
        name: 'projects:unsaved_dialog_resolved',
        properties: {
          choice: 'save_and_switch',
          unsaved_count_bucket: '1',
        },
      },
      {
        name: 'projects:project_switched',
        properties: {
          to_default: false,
          from_default: true,
          had_unsaved: true,
          outcome: 'failed',
        },
      },
    ])
  })

  it('tracks projects:project_switched as stayed when the user closes the unsaved-work dialog', async () => {
    scenario.state.modified.add('workflows/b.json')
    scenario.showTabs()
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(null)
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(
      vi
        .mocked(useTelemetry()!.trackProjectsEvent)
        .mock.calls.map(([event]) => event),
    ).toEqual([
      {
        name: 'projects:unsaved_dialog_resolved',
        properties: {
          choice: 'stay',
          unsaved_count_bucket: '1',
        },
      },
      {
        name: 'projects:project_switched',
        properties: {
          to_default: false,
          from_default: true,
          had_unsaved: true,
          outcome: 'stayed',
        },
      },
    ])
  })

  it('tracks projects:project_switched as stayed when the user cancels the filename prompt during save', async () => {
    scenario.state.open.push('workflows/Unsaved Workflow.json')
    scenario.state.blankFiles.add('workflows/Unsaved Workflow.json')
    scenario.state.modified.add('workflows/Unsaved Workflow.json')
    scenario.showTabs()
    vi.mocked(showUnsavedWorkDialog).mockResolvedValueOnce(true)
    vi.mocked(useWorkflowService().saveWorkflow).mockResolvedValueOnce(false)
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(
      vi
        .mocked(useTelemetry()!.trackProjectsEvent)
        .mock.calls.map(([event]) => event),
    ).toEqual([
      {
        name: 'projects:unsaved_dialog_resolved',
        properties: {
          choice: 'save_and_switch',
          unsaved_count_bucket: '1',
        },
      },
      {
        name: 'projects:project_switched',
        properties: {
          to_default: false,
          from_default: true,
          had_unsaved: true,
          outcome: 'stayed',
        },
      },
    ])
  })

  it('tracks projects:project_switched as failed when swapProjectTabs throws an AbortError', async () => {
    vi.mocked(useWorkflowService().loadBlankWorkflow).mockRejectedValueOnce(
      new DOMException('Switch aborted', 'AbortError'),
    )
    const projectSwitch = await loadedSwitch()

    await expect(projectSwitch.switchTo('proj-studio')).rejects.toThrow(
      'Switch aborted',
    )

    expect(projectSwitch.isSwitching).toBe(false)
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:project_switched',
      properties: {
        to_default: false,
        from_default: true,
        had_unsaved: false,
        outcome: 'failed',
      },
    })
  })

  it('tracks projects:project_switched as stayed when the unsaved-work prompt throws an AbortError', async () => {
    scenario.state.modified.add('workflows/b.json')
    scenario.showTabs()
    vi.mocked(showUnsavedWorkDialog).mockRejectedValueOnce(
      new DOMException('Prompt aborted', 'AbortError'),
    )
    const projectSwitch = await loadedSwitch()

    await expect(projectSwitch.switchTo('proj-studio')).rejects.toThrow(
      'Prompt aborted',
    )

    expect(projectSwitch.isSwitching).toBe(false)
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:project_switched',
      properties: {
        to_default: false,
        from_default: true,
        had_unsaved: true,
        outcome: 'stayed',
      },
    })
  })
})
