import { fromPartial } from '@total-typescript/shoehorn'
import { union } from 'es-toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import {
  currentProjectId,
  setSelectedProjectId
} from '@/platform/remote/ingest/selectedProject'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { confirmUnsavedWorkBeforeSwitch } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/workspace/confirmUnsavedWorkBeforeSwitch'))
vi.mock(import('@/platform/workflow/core/services/workflowService'))

const tabs = {
  open: [] as string[],
  active: undefined as string | undefined,
  files: new Set<string>(),
  loadedFrom: new Map<string, string>(),
  blanks: 0
}

function isBlank(path: string) {
  return path.startsWith('workflows/Unsaved Workflow')
}

function workflowAt(path: string) {
  return fromPartial<LoadedComfyWorkflow>({
    path,
    isTemporary: isBlank(path)
  })
}

function showTabs() {
  Object.assign(useWorkflowStore(), {
    openWorkflows: tabs.open.map(workflowAt),
    activeWorkflow: tabs.active ? workflowAt(tabs.active) : null
  })
}

function activate(path: string) {
  if (!tabs.loadedFrom.has(path))
    tabs.loadedFrom.set(path, currentProjectId() ?? 'proj-default')
  if (!tabs.open.includes(path)) tabs.open.push(path)
  tabs.active = path
  showTabs()
}

function openTabs(paths: string[], active: string) {
  paths.forEach((path) => tabs.files.add(path))
  tabs.open = []
  paths.forEach(activate)
  activate(active)
}

function close(path: string) {
  tabs.open = tabs.open.filter((open) => open !== path)
  tabs.loadedFrom.delete(path)
  if (isBlank(path)) tabs.files.delete(path)
}

function fakeWorkflowTabs() {
  const workflowStore = useWorkflowStore()
  vi.mocked(workflowStore.getWorkflowByPath).mockImplementation((path) =>
    tabs.files.has(path) ? workflowAt(path) : null
  )
  vi.mocked(workflowStore.isOpen).mockImplementation(({ path }) =>
    tabs.open.includes(path)
  )
  vi.mocked(workflowStore.isActive).mockImplementation(
    ({ path }) => tabs.active === path
  )
  vi.mocked(workflowStore.syncWorkflows).mockResolvedValue(undefined)
  vi.mocked(workflowStore.openWorkflowsInBackground).mockImplementation(
    ({ left = [] }) => {
      tabs.open = union(left, tabs.open)
      showTabs()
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
    tabs.files.add(path)
    activate(path)
    return true
  })
  vi.mocked(workflowService.closeWorkflows).mockImplementation(
    async (workflows) => {
      workflows.forEach(({ path }) => close(path))
      showTabs()
    }
  )
}

async function loadedSwitch() {
  await useProjectsStore().load()
  return useProjectSwitchStore()
}

beforeEach(() => {
  setSelectedProjectId(undefined)
  vi.mocked(useFeatureFlags().flags).projectsEnabled = true
  vi.mocked(confirmUnsavedWorkBeforeSwitch).mockResolvedValue(true)
  tabs.files.clear()
  tabs.loadedFrom.clear()
  fakeWorkflowTabs()
  openTabs(['workflows/a.json', 'workflows/b.json'], 'workflows/b.json')
})

describe('useProjectSwitchStore', () => {
  it('opens a blank tab in a project the user has not visited', async () => {
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(useProjectsStore().selectedProject?.id).toBe('proj-studio')
    expect(tabs.open).toHaveLength(1)
    expect(tabs.active).toBe(tabs.open[0])
    expect(isBlank(tabs.active ?? '')).toBe(true)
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
    tabs.files.add('workflows/studio.json')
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

  it('keeps a blank tab when the tab of the project fails to open', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValue(false)

    await projectSwitch.switchTo('proj-default')

    expect(tabs.open).toHaveLength(1)
    expect(isBlank(tabs.active ?? '')).toBe(true)
  })

  it('stays in the project when the user cancels the unsaved-work prompt', async () => {
    vi.mocked(confirmUnsavedWorkBeforeSwitch).mockResolvedValue(false)
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(false)

    expect(confirmUnsavedWorkBeforeSwitch).toHaveBeenCalledWith('Studio', {
      project: true
    })
    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(tabs.open).toEqual(['workflows/a.json', 'workflows/b.json'])
  })

  it('does nothing when the user picks the project they are in', async () => {
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-default')).toBe(false)

    expect(confirmUnsavedWorkBeforeSwitch).not.toHaveBeenCalled()
  })
})
