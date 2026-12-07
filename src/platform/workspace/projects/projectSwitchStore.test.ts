import { fromPartial } from '@total-typescript/shoehorn'
import { union } from 'es-toolkit'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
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

const BLANK = 'workflows/Unsaved Workflow.json'

const tabs = {
  open: [] as string[],
  active: undefined as string | undefined,
  files: new Set<string>()
}

function workflowAt(path: string) {
  return fromPartial<LoadedComfyWorkflow>({ path })
}

function showTabs() {
  Object.assign(useWorkflowStore(), {
    openWorkflows: tabs.open.map(workflowAt),
    activeWorkflow: tabs.active ? workflowAt(tabs.active) : null
  })
}

function activate(path: string) {
  if (!tabs.open.includes(path)) tabs.open.push(path)
  tabs.active = path
  showTabs()
}

function openTabs(paths: string[], active: string) {
  paths.forEach((path) => tabs.files.add(path))
  tabs.open = [...paths]
  tabs.active = active
  showTabs()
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
    tabs.files.add(BLANK)
    activate(BLANK)
    return true
  })
  vi.mocked(workflowService.closeWorkflows).mockImplementation(
    async (workflows) => {
      const closing = workflows.map(({ path }) => path)
      tabs.open = tabs.open.filter((path) => !closing.includes(path))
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
  fakeWorkflowTabs()
  openTabs(['workflows/a.json', 'workflows/b.json'], 'workflows/b.json')
})

describe('useProjectSwitchStore', () => {
  it('opens a blank tab in a project the user has not visited', async () => {
    const projectSwitch = await loadedSwitch()

    expect(await projectSwitch.switchTo('proj-studio')).toBe(true)

    expect(useProjectsStore().selectedProject?.id).toBe('proj-studio')
    expect(tabs.open).toEqual([BLANK])
    expect(tabs.active).toBe(BLANK)
  })

  it('brings back the tabs of a project when the user returns to it', async () => {
    const projectSwitch = await loadedSwitch()
    await projectSwitch.switchTo('proj-studio')
    openTabs([BLANK, 'workflows/studio.json'], 'workflows/studio.json')

    await projectSwitch.switchTo('proj-default')

    expect(tabs.open).toEqual(['workflows/a.json', 'workflows/b.json'])
    expect(tabs.active).toBe('workflows/b.json')

    await projectSwitch.switchTo('proj-studio')

    expect(tabs.open).toEqual([BLANK, 'workflows/studio.json'])
    expect(tabs.active).toBe('workflows/studio.json')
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
