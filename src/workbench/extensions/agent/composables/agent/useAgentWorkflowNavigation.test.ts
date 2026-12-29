import { render } from '@testing-library/vue'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type {
  ComfyWorkflow,
  LoadedComfyWorkflow,
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTabActivityStore } from '@/platform/workflow/management/stores/workflowTabActivityStore'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { ChangeTracker } from '@/scripts/changeTracker'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import { useAgentOpenChatsStore } from '@/workbench/extensions/agent/stores/agent/agentOpenChatsStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import {
  useAgentWorkflowNavigation,
  useAgentWorkflowOpenNotices,
} from './useAgentWorkflowNavigation'

vi.mock(import('@/platform/workflow/management/services/workflowService'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@comfyorg/telemetry'))

const UNAVAILABLE = 'This workflow target is no longer available.'

function setup({
  threadId = 'thread-1',
  bound = null,
}: { threadId?: string | null; bound?: string | null } = {}) {
  const workflows = useWorkflowStore()
  workflows.provideChangeTracker(ChangeTracker)
  workflows.markTabsRestored()
  const bindings = useAgentWorkflowTabBindingStore()
  const service = useWorkflowService()
  vi.mocked(service.openWorkflow).mockImplementation(async (workflow) => {
    workflows.openWorkflowsInBackground({ right: [workflow.path] })
    workflows.activeWorkflow = await workflow.load()
    return true
  })
  vi.mocked(service.closeWorkflow).mockResolvedValue(true)
  vi.mocked(workflows.syncWorkflows).mockResolvedValue(undefined)

  const state = { threadId, bound }
  const session = {
    threadId: () => state.threadId,
    boundWorkflowId: () => state.bound,
    bindWorkflow: vi.fn((workflowId: string) => {
      state.bound = workflowId
    }),
    reportWorkflowBound: vi.fn(),
  }
  const byPath = (path: string | undefined) =>
    path === undefined ? null : (workflows.getWorkflowByPath(path) ?? null)
  const resolver = {
    cloudIdFor: (tab: ComfyWorkflow) => bindings.workflowIdFor(tab.path),
    storedWorkflowFor: vi.fn(
      (_workflowId: string): ComfyWorkflow | null => null,
    ),
    storedDocumentWorkflowFor: vi.fn(
      (_workflowId: string): ComfyWorkflow | null => null,
    ),
    openWorkflowFor: (workflowId: string) => {
      const tab = byPath(bindings.tabPathFor(workflowId))
      return tab !== null && workflows.isOpen(tab) ? tab : null
    },
    boundOrOpenWorkflowFor: vi.fn((workflowId: string): ComfyWorkflow | null =>
      byPath(bindings.tabPathFor(workflowId)),
    ),
    refreshCloudWorkflowIds: vi.fn(async () => undefined),
  }
  const selection = {
    restoreTarget: vi.fn(
      async (
        workflowId: string | undefined,
      ): Promise<{ ready: boolean; committedWorkflowId: string | null }> => ({
        ready: true,
        committedWorkflowId: workflowId ?? null,
      }),
    ),
    adoptTarget: vi.fn(),
  }
  const surfaceError = vi.fn()

  let navigation: ReturnType<typeof useAgentWorkflowNavigation> | undefined
  render(
    defineComponent({
      setup() {
        navigation = useAgentWorkflowNavigation({
          resolver: resolver as never,
          selection,
          notices: useAgentWorkflowOpenNotices(),
          session,
          originWorkflow: () => undefined,
          canResumeHeldWorkflow: () => true,
          surfaceError,
        })
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  assert.exists(navigation)
  return {
    navigation,
    workflows,
    bindings,
    service,
    session,
    state,
    resolver,
    selection,
    surfaceError,
  }
}

function openTab(path: string, graphId?: string): LoadedComfyWorkflow {
  const workflows = useWorkflowStore()
  const tab = createMockLoadedWorkflow({
    path,
    ...(graphId !== undefined && { activeState: { id: graphId } }),
    instanceId: `tab:${path}`,
    filename: path
      .split('/')
      .at(-1)
      ?.replace(/\.json$/, ''),
    isTemporary: false,
    load: async () => tab,
  })
  workflows.attachWorkflow(tab)
  workflows.openWorkflowsInBackground({ right: [tab.path] })
  return tab
}

function carrySaveAsChat(graphId: string | null): void {
  localStorage.setItem(
    StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
    JSON.stringify({
      'wf-portrait': {
        tabPath: 'workflows/Portrait copy.json',
        graphId,
        confirmedAt: Date.now(),
        followsSaveAs: true,
      },
    }),
  )
}

function warnings(): string[] {
  return useToast()
    .toasts.filter((toast) => toast.kind === 'warning')
    .map((toast) => toast.title)
}

describe('useAgentWorkflowNavigation', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  describe('agent tab activation', () => {
    it('opens a named tab for an unknown workflow and binds the session to it', async () => {
      const { navigation, workflows, bindings, session } = setup()

      const opened = navigation.enqueueActiveTab({
        workflow_id: 'wf-new',
        name: 'Portrait study',
      })
      await vi.advanceTimersByTimeAsync(0)
      expect(useWorkflowTabActivityStore().creatingTab).toBe(true)
      await vi.runAllTimersAsync()

      expect(await opened).toBe(true)
      const path = bindings.tabPathFor('wf-new')
      expect(path).toBe('workflows/Portrait study.json')
      expect(workflows.activeWorkflow?.path).toBe(path)
      expect(session.bindWorkflow).toHaveBeenCalledWith('wf-new')
      expect(session.reportWorkflowBound).toHaveBeenCalledWith(
        'wf-new',
        null,
        'active_tab',
      )
      expect(useWorkflowTabActivityStore().creatingTab).toBe(false)
    })

    it('lets a later activation supersede one still waiting to create its tab', async () => {
      const { navigation, workflows, bindings } = setup()
      const createSpy = vi.spyOn(workflows, 'createNewTemporary')

      const first = navigation.enqueueActiveTab({
        workflow_id: 'wf-first',
        name: 'First',
      })
      const second = navigation.enqueueActiveTab({
        workflow_id: 'wf-second',
        name: 'Second',
      })
      await vi.runAllTimersAsync()

      expect(await first).toBe(false)
      expect(await second).toBe(true)
      expect(createSpy).toHaveBeenCalledTimes(1)
      expect(bindings.tabPathFor('wf-first')).toBeUndefined()
      expect(workflows.activeWorkflow?.path).toBe('workflows/Second.json')
    })

    it('activates an already bound tab without creating another', async () => {
      const { navigation, workflows, bindings, session } = setup({
        bound: 'wf-old',
      })
      const tab = openTab('workflows/existing.json')
      bindings.bind('wf-existing', tab.path)
      const createSpy = vi.spyOn(workflows, 'createNewTemporary')

      const opened = navigation.enqueueActiveTab({ workflow_id: 'wf-existing' })
      await vi.runAllTimersAsync()

      expect(await opened).toBe(true)
      expect(createSpy).not.toHaveBeenCalled()
      expect(workflows.activeWorkflow?.path).toBe(tab.path)
      expect(session.reportWorkflowBound).toHaveBeenCalledWith(
        'wf-existing',
        'wf-old',
        'active_tab',
      )
    })

    it('opens another chat’s tab in the background without rebinding the session', async () => {
      const { navigation, workflows, bindings, session, service } = setup()
      const active = openTab('workflows/active.json')
      workflows.activeWorkflow = active

      const opened = navigation.enqueueActiveTab({
        workflow_id: 'wf-other',
        name: 'Other',
        thread_id: 'thread-2',
      })
      await vi.runAllTimersAsync()

      expect(await opened).toBe(true)
      expect(bindings.tabPathFor('wf-other')).toBe('workflows/Other.json')
      expect(service.openWorkflow).not.toHaveBeenCalled()
      expect(workflows.activeWorkflow.path).toBe(active.path)
      expect(session.bindWorkflow).not.toHaveBeenCalled()
    })

    it('closes the new tab and warns when it cannot be shown', async () => {
      const { navigation, bindings, service, session } = setup()
      vi.mocked(service.openWorkflow).mockResolvedValueOnce(false)

      const opened = navigation.enqueueActiveTab({
        workflow_id: 'wf-new',
        name: 'New',
      })
      await vi.runAllTimersAsync()

      expect(await opened).toBe(false)
      expect(service.closeWorkflow).toHaveBeenCalledTimes(1)
      expect(bindings.tabPathFor('wf-new')).toBeUndefined()
      expect(session.bindWorkflow).not.toHaveBeenCalled()
      expect(warnings()).toEqual([UNAVAILABLE])
    })

    it('closes the new tab and surfaces the error when showing it throws', async () => {
      const { navigation, service, session, surfaceError } = setup()
      vi.mocked(service.openWorkflow).mockRejectedValueOnce(
        new Error('load failed'),
      )

      const opened = navigation.enqueueActiveTab({
        workflow_id: 'wf-new',
        name: 'New',
      })
      await vi.runAllTimersAsync()

      expect(await opened).toBe(false)
      expect(service.closeWorkflow).toHaveBeenCalledTimes(1)
      expect(session.bindWorkflow).toHaveBeenCalledWith('wf-new')
      expect(surfaceError).toHaveBeenCalledWith('load failed')
      expect(useWorkflowTabActivityStore().creatingTab).toBe(false)
    })

    it('activates the Save As copy by its own id without taking the chat off it', async () => {
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5064839531
      carrySaveAsChat('graph-portrait-copy')
      const { navigation, workflows, bindings, resolver, session } = setup({
        bound: 'wf-portrait',
      })
      const copy = openTab(
        'workflows/Portrait copy.json',
        'graph-portrait-copy',
      )
      resolver.boundOrOpenWorkflowFor.mockImplementation((workflowId) =>
        workflowId === 'wf-portrait-copy' ? copy : null,
      )

      const opened = navigation.enqueueActiveTab({
        workflow_id: 'wf-portrait-copy',
      })
      await vi.runAllTimersAsync()

      expect(await opened).toBe(true)
      expect(workflows.activeWorkflow?.path).toBe(copy.path)
      expect(bindings.workflowIdFor(copy.path)).toBe('wf-portrait')
      expect(bindings.followsSaveAs('wf-portrait')).toBe(true)
      expect(session.bindWorkflow).toHaveBeenCalledWith('wf-portrait-copy')
    })

    it('lands nothing after dispose', async () => {
      const { navigation, workflows } = setup()
      const createSpy = vi.spyOn(workflows, 'createNewTemporary')

      const opened = navigation.enqueueActiveTab({ workflow_id: 'wf-new' })
      navigation.dispose()
      await vi.runAllTimersAsync()

      expect(await opened).toBe(false)
      expect(createSpy).not.toHaveBeenCalled()
    })
  })

  describe('reference navigation', () => {
    it('opens a stored workflow after refreshing and binds its tab', async () => {
      const { navigation, bindings, resolver, workflows } = setup()
      const stored = openTab('workflows/stored.json')
      resolver.storedDocumentWorkflowFor.mockReturnValue(stored)

      await navigation.navigateToReferenceWorkflow('wf-stored')

      expect(resolver.refreshCloudWorkflowIds).toHaveBeenCalled()
      expect(workflows.syncWorkflows).toHaveBeenCalled()
      expect(bindings.tabPathFor('wf-stored')).toBe(stored.path)
      expect(warnings()).toEqual([])
    })

    it('opens the original for a reference to its id without taking the chat off the Save As copy', async () => {
      localStorage.setItem(
        StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
        JSON.stringify({
          'wf-portrait': {
            tabPath: 'workflows/Portrait copy.json',
            graphId: null,
            confirmedAt: Date.now(),
            followsSaveAs: true,
          },
        }),
      )
      const { navigation, bindings, resolver, service } = setup()
      const original = openTab('workflows/Portrait.json')
      resolver.storedDocumentWorkflowFor.mockReturnValue(original)

      await navigation.navigateToReferenceWorkflow('wf-portrait')

      expect(service.openWorkflow).toHaveBeenCalledWith(original)
      expect(bindings.tabPathFor('wf-portrait')).toBe(
        'workflows/Portrait copy.json',
      )
      expect(bindings.followsSaveAs('wf-portrait')).toBe(true)
      expect(warnings()).toEqual([])
    })

    it('opens the Save As copy by its own id without taking the chat off it', async () => {
      carrySaveAsChat('graph-portrait-copy')
      const { navigation, bindings, resolver, service } = setup()
      const copy = openTab(
        'workflows/Portrait copy.json',
        'graph-portrait-copy',
      )
      resolver.storedDocumentWorkflowFor.mockReturnValue(copy)

      await navigation.navigateToReferenceWorkflow('wf-portrait-copy')

      expect(service.openWorkflow).toHaveBeenCalledWith(copy)
      expect(bindings.workflowIdFor(copy.path)).toBe('wf-portrait')
      expect(bindings.followsSaveAs('wf-portrait')).toBe(true)
      expect(bindings.tabPathFor('wf-portrait-copy')).toBeUndefined()
      expect(warnings()).toEqual([])
    })

    it('binds a workflow opened at a path whose Save As record belongs to another document', async () => {
      // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5064839532
      carrySaveAsChat('graph-portrait-copy')
      const { navigation, bindings, resolver } = setup()
      const reused = openTab('workflows/Portrait copy.json', 'graph-other')
      resolver.storedDocumentWorkflowFor.mockReturnValue(reused)

      await navigation.navigateToReferenceWorkflow('wf-other')

      expect(bindings.workflowIdFor(reused.path)).toBe('wf-other')
      expect(bindings.followsSaveAs('wf-portrait')).toBe(false)
      expect(warnings()).toEqual([])
    })

    it('binds a workflow opened at a path whose Save As record has no document id', async () => {
      carrySaveAsChat(null)
      const { navigation, bindings, resolver } = setup()
      const reused = openTab('workflows/Portrait copy.json', 'graph-other')
      resolver.storedDocumentWorkflowFor.mockReturnValue(reused)

      await navigation.navigateToReferenceWorkflow('wf-other')

      expect(bindings.workflowIdFor(reused.path)).toBe('wf-other')
      expect(warnings()).toEqual([])
    })

    it('warns when the workflow no longer exists', async () => {
      const { navigation, bindings } = setup()

      await navigation.navigateToReferenceWorkflow('wf-gone')

      expect(bindings.tabPathFor('wf-gone')).toBeUndefined()
      expect(warnings()).toEqual([UNAVAILABLE])
    })
  })

  describe('show target', () => {
    it('reports nothing when the navigation was superseded', async () => {
      const { navigation, service } = setup()
      useAgentPanelStore().setWorkflowTarget(openTab('workflows/a.json'))
      vi.mocked(service.openWorkflow).mockResolvedValueOnce(false)

      const opened = await navigation.showTarget(() => false)

      expect(opened).toBe(false)
      expect(warnings()).toEqual([])
    })

    it('uses the caller’s warning when the target cannot be opened', async () => {
      const { navigation, service } = setup()
      useAgentPanelStore().setWorkflowTarget(openTab('workflows/a.json'))
      vi.mocked(service.openWorkflow).mockResolvedValueOnce(false)
      const warn = vi.fn()

      expect(await navigation.showTarget(() => true, warn)).toBe(false)
      expect(warn).toHaveBeenCalledTimes(1)
    })
  })

  describe('restore and adoption', () => {
    it('binds the restored workflow and adopts its tab for the open chat', async () => {
      const { navigation, session, bindings, selection } = setup()
      const tab = openTab('workflows/restored.json')
      const panel = useAgentPanelStore()
      panel.beginWorkflowRestoration()
      selection.restoreTarget.mockImplementationOnce(async (workflowId) => {
        panel.setWorkflowTarget(tab)
        bindings.bind('wf-restored', tab.path)
        return { ready: true, committedWorkflowId: workflowId ?? null }
      })
      const conversation = useAgentConversationStore()
      vi.spyOn(conversation, 'threadId', 'get').mockReturnValue('thread-1')
      const adoptThreadTab = vi
        .spyOn(conversation, 'adoptThreadTab')
        .mockImplementation(() => undefined)

      const ready = await navigation.restoreThreadWorkflow(
        'wf-restored',
        () => true,
      )

      expect(ready).toBe(true)
      expect(selection.restoreTarget).toHaveBeenCalledWith(
        'wf-restored',
        expect.any(Function),
      )
      expect(session.bindWorkflow).toHaveBeenCalledWith('wf-restored')
      expect(adoptThreadTab).toHaveBeenCalledWith('thread-1', tab.instanceId)
      expect(useAgentOpenChatsStore().recall('wf-restored')).toBe('thread-1')
    })

    it('does not rebind when the restore was superseded', async () => {
      const { navigation, session } = setup()

      await navigation.restoreThreadWorkflow('wf-restored', () => false)

      expect(session.bindWorkflow).not.toHaveBeenCalled()
    })

    it('adopts a followed workflow and binds the session to it', () => {
      const { navigation, session, selection } = setup()
      const tab = openTab('workflows/followed.json')

      navigation.adoptFollowedWorkflow(tab, 'wf-followed')

      expect(selection.adoptTarget).toHaveBeenCalledWith(tab, 'wf-followed')
      expect(session.bindWorkflow).toHaveBeenCalledWith('wf-followed')
    })
  })
})
