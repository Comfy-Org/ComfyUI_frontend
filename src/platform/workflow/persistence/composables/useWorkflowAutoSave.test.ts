import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowAutoSave } from '@/platform/workflow/persistence/composables/useWorkflowAutoSave'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { api } from '@/scripts/api'

vi.mock(import('@/scripts/api'))

vi.mock(import('@/platform/workflow/management/services/workflowService'))

const modifiedWorkflow = {
  isModified: true,
  isPersisted: true,
  changeTracker: { hasPreview: false },
}

function fireGraphChanged() {
  const listener = vi
    .mocked(api.addEventListener)
    .mock.calls.find(([type]) => type === 'graphChanged')?.[1]
  if (typeof listener !== 'function') throw new Error('no listener')
  listener(
    new CustomEvent('graphChanged', {
      detail: {
        last_node_id: 0,
        last_link_id: 0,
        nodes: [],
        links: [],
        groups: [],
        config: {},
        extra: {},
        version: 0.4,
      },
    }),
  )
}

beforeEach(() => {
  useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'off'
  useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 1000
})

describe('useWorkflowAutoSave', () => {
  it('should auto-save workflow after delay when modified and autosave enabled', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 1000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow },
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    vi.advanceTimersByTime(1000)

    expect(useWorkflowService().saveWorkflow).toHaveBeenCalledWith(
      useWorkflowStore().activeWorkflow,
    )
  })

  it('should not auto-save workflow after delay when not modified and autosave enabled', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 1000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow, isModified: false },
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    vi.advanceTimersByTime(1000)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalledWith(
      useWorkflowStore().activeWorkflow,
    )
  })

  it('saves a pending edit after a layout preview ends without a graph change', () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    const changeTracker = { hasPreview: true }
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow, changeTracker },
    })
    render({ setup: useWorkflowAutoSave, render: () => null })

    vi.advanceTimersByTime(1000)
    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()

    changeTracker.hasPreview = false
    vi.advanceTimersByTime(1000)
    expect(useWorkflowService().saveWorkflow).toHaveBeenCalledOnce()
  })

  it('should not auto save workflow when autosave is off', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'off'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 1000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow },
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    vi.advanceTimersByTime(1000)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()
  })

  it('should respect the user specified auto save delay', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 2000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow },
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    vi.advanceTimersByTime(1000)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1000)

    expect(useWorkflowService().saveWorkflow).toHaveBeenCalled()
  })

  it('should debounce save requests', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 2000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow },
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    fireGraphChanged()

    vi.advanceTimersByTime(500)

    fireGraphChanged()

    vi.advanceTimersByTime(1999)
    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(useWorkflowService().saveWorkflow).toHaveBeenCalledTimes(1)
  })

  it('should handle save error gracefully', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 1000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow },
    })

    try {
      render({
        template: `<div></div>`,
        setup() {
          useWorkflowAutoSave()
          return {}
        },
      })

      vi.mocked(useWorkflowService()).saveWorkflow.mockRejectedValue(
        new Error('Test Error'),
      )

      vi.advanceTimersByTime(1000)
      await Promise.resolve()

      expect(console.error).toHaveBeenCalledWith(
        'Auto save failed:',
        expect.any(Error),
      )
    } finally {
      vi.mocked(console.error).mockRestore()
    }
  })

  it('should queue autosave requests during saving and reschedule after save completes', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 1000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow },
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    let resolveSave: (saved: boolean) => void
    const firstSavePromise = new Promise<boolean>((resolve) => {
      resolveSave = resolve
    })

    vi.mocked(useWorkflowService()).saveWorkflow.mockImplementationOnce(
      () => firstSavePromise,
    )

    vi.advanceTimersByTime(1000)

    fireGraphChanged()

    resolveSave!(true)
    await Promise.resolve()

    vi.advanceTimersByTime(1000)
    expect(useWorkflowService().saveWorkflow).toHaveBeenCalledTimes(2)
  })

  it('should clean up event listeners on component unmount', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'

    const { unmount } = render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    unmount()

    expect(api.removeEventListener).toHaveBeenCalled()
  })

  it('should handle edge case delay values properly', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 0
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow },
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    await vi.runAllTimersAsync()

    expect(useWorkflowService().saveWorkflow).toHaveBeenCalledTimes(1)
    vi.mocked(useWorkflowService()).saveWorkflow.mockClear()

    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = -500

    fireGraphChanged()

    await vi.runAllTimersAsync()

    expect(useWorkflowService().saveWorkflow).toHaveBeenCalledTimes(1)
  })

  it('should not autosave if workflow is not persisted', async () => {
    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 1000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow, isPersisted: false },
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    vi.advanceTimersByTime(1000)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalledWith(
      useWorkflowStore().activeWorkflow,
    )
  })

  it('skips autosave when canWriteWorkflow is false for the workflow project', async () => {
    onTestFinished(() => {
      clearProjectWorkflowMeta()
      setSelectedProjectId(undefined)
    })
    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
      listProjectsByRole.viewer,
    )
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')

    useSettingStore().settingValues['Comfy.Workflow.AutoSave'] = 'after delay'
    useSettingStore().settingValues['Comfy.Workflow.AutoSaveDelay'] = 1000
    Object.assign(useWorkflowStore(), {
      activeWorkflow: { ...modifiedWorkflow, instanceId: 'wf-readonly' },
    })
    setProjectWorkflowMeta('wf-readonly', {
      id: 'remote-1',
      projectId: 'proj-studio',
      latestVersion: 1,
    })

    render({
      template: `<div></div>`,
      setup() {
        useWorkflowAutoSave()
        return {}
      },
    })

    vi.advanceTimersByTime(1000)

    expect(useWorkflowService().saveWorkflow).not.toHaveBeenCalled()
  })
})
