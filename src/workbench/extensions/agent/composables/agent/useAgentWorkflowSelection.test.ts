import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { render, waitFor } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'

import { i18n } from '@/i18n'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import type { OpenWorkflowFailure } from '@/platform/workflow/management/services/workflowService'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { api } from '@/scripts/api'
import { ChangeTracker } from '@/scripts/changeTracker'
import { blankGraph } from '@/scripts/defaultGraph'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import type { CloudWorkflowEntry } from '@/workbench/extensions/agent/schemas/agentApiSchema'
import { AgentApiError } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { CloudWorkflowListing } from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { useAgentWorkflowResolver } from './useAgentWorkflowResolver'
import { useAgentWorkflowSelection } from './useAgentWorkflowSelection'

// Most cases model Cloud, which serves the exact sidebar-path lookup.
const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => distribution)
vi.mock(import('@/platform/workflow/management/services/workflowService'))
vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@comfyorg/telemetry'))
const trackAgentTargetUnavailable = vi.mocked(
  useTelemetry()!.trackAgentTargetUnavailable,
)

function setup({ tabsRestored = true }: { tabsRestored?: boolean } = {}) {
  const workflows = useWorkflowStore()
  workflows.provideChangeTracker(ChangeTracker)
  if (tabsRestored) workflows.markTabsRestored()
  const bindings = useAgentWorkflowTabBindingStore()
  const panel = useAgentPanelStore()
  panel.beginWorkflowRestoration()
  const warnRestoreFailed = vi.fn()
  const listCloudWorkflows = vi.fn(
    async (_options?: {
      signal?: AbortSignal
      name?: string
    }): Promise<CloudWorkflowListing> =>
      listing([
        { id: 'wf-saved', name: 'saved' },
        { id: 'wf-current', name: 'current' },
      ]),
  )
  const cloudRows = new Map([
    ['wf-saved', 1],
    ['wf-current', 1],
    ['wf-draft', 0],
  ])
  const cloudNames = new Map([
    ['wf-saved', 'saved'],
    ['wf-current', 'current'],
    ['wf-draft', 'Agent draft'],
  ])
  const serverDrafts = new Map<string, Record<string, unknown>>()
  const savedContents = new Map<string, Record<string, unknown>>()
  const getWorkflowDraft = vi.fn(async (workflowId: string) => {
    const content = serverDrafts.get(workflowId)
    if (content === undefined)
      throw new AgentApiError('no draft', 404, undefined)
    return content
  })
  const getWorkflowContent = vi.fn(async (workflowId: string) => {
    const content = savedContents.get(workflowId)
    if (content === undefined)
      throw new AgentApiError('no version', 404, undefined)
    return content
  })
  const getCloudWorkflow = vi.fn(
    async (workflowId: string): Promise<WorkflowResponse> => {
      const latestVersion = cloudRows.get(workflowId)
      if (latestVersion === undefined)
        throw new AgentApiError('workflow not found', 404, undefined)
      return {
        id: workflowId,
        name: cloudNames.get(workflowId),
        latest_version: latestVersion,
        created_by: 'user-1',
        created_at: '2026-09-11T10:00:00Z',
        updated_at: '2026-09-11T10:00:00Z',
      }
    },
  )
  const getWorkflowSidebarFile = vi.fn(async (workflowId: string) => ({
    path: `workflows/${workflowId.replace(/^wf-/, '')}.json`,
  }))
  const resolver = useAgentWorkflowResolver({
    workflows,
    bindings,
    listCloudWorkflows,
    getCloudWorkflow,
    getWorkflowDraft,
    getWorkflowContent,
    getWorkflowSidebarFile,
  })
  const current = createMockLoadedWorkflow({
    path: 'workflows/current.json',
    filename: 'current',
    isTemporary: false,
  })
  workflows.attachWorkflow(current)
  workflows.openWorkflowsInBackground({ right: [current.path] })
  workflows.activeWorkflow = current
  vi.mocked(workflows.syncWorkflows).mockResolvedValue(undefined)
  vi.mocked(useWorkflowService().openWorkflow).mockImplementation(
    async (workflow) => {
      workflows.openWorkflowsInBackground({ right: [workflow.path] })
      workflows.activeWorkflow = await workflow.load()
      return true
    },
  )
  let selection: ReturnType<typeof useAgentWorkflowSelection> | undefined
  render(
    defineComponent({
      setup() {
        selection = useAgentWorkflowSelection({
          resolver,
          warnWorkflowUnavailable: vi.fn(),
          warnRestoreFailed,
        })
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  assert.exists(selection)
  return {
    selection,
    workflows,
    bindings,
    panel,
    current,
    resolver,
    listCloudWorkflows,
    getCloudWorkflow,
    getWorkflowSidebarFile,
    getWorkflowDraft,
    getWorkflowContent,
    cloudRows,
    serverDrafts,
    savedContents,
    warnRestoreFailed,
  }
}

function listing(
  entries: CloudWorkflowEntry[],
  complete = true,
): CloudWorkflowListing {
  return { entries, complete }
}

describe('historical workflow restoration', () => {
  beforeEach(() => {
    localStorage.clear()
    distribution.isCloud = true
  })

  it('keeps the original document through Save As and rename without a listed name', async () => {
    const { workflows, bindings, current, resolver, listCloudWorkflows } =
      setup()
    const copy = createMockLoadedWorkflow({
      path: 'workflows/copy.json',
      filename: 'copy',
      isTemporary: false,
    })
    workflows.attachWorkflow(copy)
    workflows.openWorkflowsInBackground({ right: [copy.path] })
    await nextTick()
    bindings.bind('wf-source', current.path)
    listCloudWorkflows.mockResolvedValue(listing([], false))
    await resolver.refreshCloudWorkflowIds()
    expect(resolver.boundOrOpenWorkflowFor('wf-source')?.path).toBe(
      current.path,
    )
    workflows.reportSavedAs(current, copy)
    await nextTick()
    expect(resolver.chatWorkflowFor('wf-source')?.path).toBe(copy.path)
    expect(resolver.boundOrOpenWorkflowFor('wf-source')?.path).toBe(
      current.path,
    )
    current.path = 'workflows/renamed.json'
    await nextTick()
    expect(resolver.boundOrOpenWorkflowFor('wf-source')?.path).toBe(
      current.path,
    )
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061645059
  it('keeps the original document after Save As when a partial listing names it', async () => {
    const { workflows, bindings, current, resolver, listCloudWorkflows } =
      setup()
    const copy = createMockLoadedWorkflow({
      path: 'workflows/copy.json',
      filename: 'copy',
      isTemporary: false,
    })
    workflows.attachWorkflow(copy)
    workflows.openWorkflowsInBackground({ right: [copy.path] })
    await nextTick()
    bindings.bind('wf-source', current.path)
    listCloudWorkflows.mockResolvedValue(listing([], false))
    await resolver.refreshCloudWorkflowIds()
    workflows.reportSavedAs(current, copy)
    await nextTick()
    listCloudWorkflows.mockResolvedValue(
      listing([{ id: 'wf-source', name: 'current' }], false),
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.chatWorkflowFor('wf-source')?.path).toBe(copy.path)
    expect(resolver.boundOrOpenWorkflowFor('wf-source')?.path).toBe(
      current.path,
    )
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061645059
  it('fails closed between same-name Save As copies while a partial listing names the original', async () => {
    const { workflows, bindings, current, resolver, listCloudWorkflows } =
      setup()
    const copy = createMockLoadedWorkflow({
      path: 'workflows/folder/current.json',
      filename: 'current',
      isTemporary: false,
    })
    workflows.attachWorkflow(copy)
    workflows.openWorkflowsInBackground({ right: [copy.path] })
    await nextTick()
    bindings.bind('wf-source', current.path)
    listCloudWorkflows.mockResolvedValue(listing([], false))
    await resolver.refreshCloudWorkflowIds()
    workflows.reportSavedAs(current, copy)
    await nextTick()
    listCloudWorkflows.mockResolvedValue(
      listing([{ id: 'wf-source', name: 'current' }], false),
    )
    await resolver.refreshCloudWorkflowIds()

    expect(resolver.chatWorkflowFor('wf-source')?.path).toBe(copy.path)
    // The listed name now fits two saved tabs, so neither is guessed.
    expect(resolver.boundOrOpenWorkflowFor('wf-source')).toBeNull()
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061645063
  it('keeps the original document after Save As across a reload while unlisted', async () => {
    const {
      workflows,
      bindings,
      current,
      resolver,
      listCloudWorkflows,
      getCloudWorkflow,
      getWorkflowDraft,
      getWorkflowContent,
      getWorkflowSidebarFile,
    } = setup()
    const copy = createMockLoadedWorkflow({
      path: 'workflows/copy.json',
      filename: 'copy',
      isTemporary: false,
    })
    workflows.attachWorkflow(copy)
    workflows.openWorkflowsInBackground({ right: [copy.path] })
    await nextTick()
    bindings.bind('wf-source', current.path)
    listCloudWorkflows.mockResolvedValue(listing([], false))
    await resolver.refreshCloudWorkflowIds()
    workflows.reportSavedAs(current, copy)
    await nextTick()
    expect(resolver.boundOrOpenWorkflowFor('wf-source')?.path).toBe(
      current.path,
    )

    bindings.$dispose()
    const reloaded = useAgentWorkflowTabBindingStore()
    await nextTick()
    const reloadedResolver = useAgentWorkflowResolver({
      workflows,
      bindings: reloaded,
      listCloudWorkflows,
      getCloudWorkflow,
      getWorkflowDraft,
      getWorkflowContent,
      getWorkflowSidebarFile,
    })
    await reloadedResolver.refreshCloudWorkflowIds()

    expect(reloadedResolver.chatWorkflowFor('wf-source')?.path).toBe(copy.path)
    expect(reloadedResolver.boundOrOpenWorkflowFor('wf-source')?.path).toBe(
      current.path,
    )
  })

  it.for([false, true])(
    'switches to a known open target without refreshing Cloud metadata (bound: %s)',
    async (bound) => {
      const {
        selection,
        workflows,
        bindings,
        panel,
        resolver,
        listCloudWorkflows,
        warnRestoreFailed,
      } = setup()
      const saved = createMockLoadedWorkflow({
        path: 'workflows/saved.json',
        filename: 'saved',
        isTemporary: false,
      })
      saved.load = vi.fn(async () => saved)
      workflows.attachWorkflow(saved)
      workflows.openWorkflowsInBackground({ right: [saved.path] })
      if (bound) bindings.bind('wf-saved', saved.path)
      await resolver.refreshCloudWorkflowIds()
      let finishRefresh = () => {}
      const refreshing = new Promise<void>((resolve) => {
        finishRefresh = resolve
      })
      listCloudWorkflows.mockImplementationOnce(async () => {
        await refreshing
        return listing([{ id: 'wf-saved', name: 'saved' }])
      })
      const restoration = selection.restoreTarget('wf-saved', () => true)

      try {
        await waitFor(() => {
          expect(workflows.activeWorkflow?.path).toBe(saved.path)
          expect(panel.selectedWorkflow?.path).toBe(saved.path)
          expect(bindings.tabPathFor('wf-saved')).toBe(saved.path)
        })
        expect(listCloudWorkflows).toHaveBeenCalledTimes(1)
        expect(warnRestoreFailed).not.toHaveBeenCalled()
      } finally {
        finishRefresh()
        await restoration
      }
    },
  )

  it('reports no commit when the panel is not restoring, even with the workflow open, selected and active', async () => {
    const { selection, workflows, bindings, panel } = setup()
    const saved = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    saved.load = vi.fn(async () => saved)
    workflows.attachWorkflow(saved)
    workflows.openWorkflowsInBackground({ right: [saved.path] })
    workflows.activeWorkflow = saved
    bindings.bind('wf-saved', saved.path)
    panel.setWorkflowTarget(saved)
    expect(panel.canRestoreWorkflow).toBe(false)
    expect(workflows.activeWorkflow.path).toBe(saved.path)

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: null,
    })
  })

  it('reopens a known saved workflow without waiting for catalog synchronization', async () => {
    const { selection, workflows, bindings, panel, warnRestoreFailed } = setup()
    const saved = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    saved.load = vi.fn(async () => saved)
    workflows.attachWorkflow(saved)
    let finishSync = () => {}
    vi.mocked(workflows.syncWorkflows).mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishSync = resolve
        }),
    )
    const restoration = selection.restoreTarget('wf-saved', () => true)

    try {
      await waitFor(() => {
        expect(workflows.activeWorkflow?.path).toBe(saved.path)
        expect(panel.selectedWorkflow?.path).toBe(saved.path)
        expect(bindings.tabPathFor('wf-saved')).toBe(saved.path)
      })
      expect(warnRestoreFailed).not.toHaveBeenCalled()
    } finally {
      finishSync()
      await restoration
    }
  })

  it('rejects a cold stale binding before switching to the freshly resolved open tab', async () => {
    const {
      selection,
      workflows,
      bindings,
      panel,
      current,
      listCloudWorkflows,
    } = setup()
    const saved = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    saved.load = vi.fn(async () => saved)
    workflows.attachWorkflow(saved)
    workflows.openWorkflowsInBackground({ right: [saved.path] })
    bindings.bind('wf-saved', current.path)
    let finishRefresh = () => {}
    const refreshing = new Promise<void>((resolve) => {
      finishRefresh = resolve
    })
    listCloudWorkflows.mockImplementationOnce(async () => {
      await refreshing
      return listing([
        { id: 'wf-saved', name: 'saved' },
        { id: 'wf-current', name: 'current' },
      ])
    })
    const restoration = selection.restoreTarget('wf-saved', () => true)
    await Promise.resolve()
    expect(panel.selectedWorkflow).toBeNull()
    expect(workflows.activeWorkflow?.path).toBe(current.path)
    finishRefresh()
    expect(await restoration).toEqual({
      ready: true,
      committedWorkflowId: 'wf-saved',
    })
    expect(panel.selectedWorkflow?.path).toBe(saved.path)
    expect(workflows.activeWorkflow?.path).toBe(saved.path)
    expect(bindings.tabPathFor('wf-saved')).toBe(saved.path)
  })

  it('does not commit or warn for a superseded cached opening', async () => {
    const {
      selection,
      bindings,
      panel,
      current,
      resolver,
      listCloudWorkflows,
      warnRestoreFailed,
    } = setup()
    await resolver.refreshCloudWorkflowIds()
    let finishOpening = () => {}
    const opening = new Promise<void>((resolve) => {
      finishOpening = resolve
    })
    vi.mocked(useWorkflowService().openWorkflow).mockImplementationOnce(
      async () => {
        await opening
        return false
      },
    )
    const restoration = selection.restoreTarget('wf-current', () => true)
    selection.cancelSelection()
    panel.setWorkflowTarget(current)
    finishOpening()

    expect((await restoration).ready).toBe(false)
    expect(panel.selectedWorkflow?.path).toBe(current.path)
    expect(bindings.tabPathFor('wf-current')).toBeUndefined()
    expect(listCloudWorkflows).toHaveBeenCalledTimes(1)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('opens and binds a saved workflow discovered by catalog synchronization', async () => {
    const { selection, workflows, bindings, panel, warnRestoreFailed } = setup()
    const saved = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    saved.load = vi.fn(async () => saved)
    vi.mocked(workflows.syncWorkflows).mockImplementationOnce(async () => {
      workflows.attachWorkflow(saved)
    })

    await selection.restoreTarget('wf-saved', () => true)

    expect(workflows.activeWorkflow?.path).toBe(saved.path)
    expect(panel.selectedWorkflow?.path).toBe(saved.path)
    expect(bindings.tabPathFor('wf-saved')).toBe(saved.path)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('does not reopen an old target when selection changes during catalog synchronization', async () => {
    const {
      selection,
      workflows,
      bindings,
      panel,
      current,
      warnRestoreFailed,
    } = setup()
    const saved = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    saved.load = vi.fn(async () => saved)
    let markStarted = () => {}
    let finishSync = () => {}
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const pending = new Promise<void>((resolve) => {
      finishSync = resolve
    })
    vi.mocked(workflows.syncWorkflows).mockImplementationOnce(async () => {
      markStarted()
      await pending
      workflows.attachWorkflow(saved)
    })
    const restoration = selection.restoreTarget('wf-saved', () => true)
    await started

    selection.cancelSelection()
    panel.setWorkflowTarget(current)
    finishSync()
    await restoration

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(panel.selectedWorkflow?.path).toBe(current.path)
    expect(workflows.openWorkflows.map(({ path }) => path)).toEqual([
      current.path,
    ])
    expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('keeps the current view and reports a failed restore when a listed workflow has no saved file', async () => {
    const { selection, workflows, panel, current, warnRestoreFailed } = setup()

    expect((await selection.restoreTarget('wf-saved', () => true)).ready).toBe(
      false,
    )

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(panel.selectedWorkflow).toBeNull()
    expect(panel.targetUnavailable).toBe(false)
    expect(warnRestoreFailed).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(
      new Error('No saved workflow resolves to the chat target'),
      {
        surface: 'agent',
        errorType: 'agent_workflow_restore_failed',
        tags: { source: 'resolved' },
        context: { workflowId: 'wf-saved' },
      },
    )
  })

  it('opens the exact saved workflow when duplicate filenames make its cloud name ambiguous', async () => {
    const {
      selection,
      workflows,
      bindings,
      panel,
      getWorkflowSidebarFile,
      warnRestoreFailed,
    } = setup()
    const first = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    const exact = createMockLoadedWorkflow({
      path: 'workflows/projects/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    exact.load = vi.fn(async () => exact)
    workflows.attachWorkflow(first)
    workflows.attachWorkflow(exact)
    getWorkflowSidebarFile.mockResolvedValueOnce({
      path: exact.path,
    })

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: 'wf-saved',
    })

    expect(workflows.activeWorkflow?.path).toBe(exact.path)
    expect(panel.selectedWorkflow?.path).toBe(exact.path)
    expect(bindings.tabPathFor('wf-saved')).toBe(exact.path)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('restores a chat onto the Save As copy it followed, not the original file', async () => {
    const copyPath = 'workflows/saved copy.json'
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'wf-saved': {
          tabPath: copyPath,
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const { selection, workflows, panel, bindings, getWorkflowSidebarFile } =
      setup()
    const original = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    const copy = createMockLoadedWorkflow({
      path: copyPath,
      filename: 'saved copy',
      isTemporary: false,
    })
    original.load = vi.fn(async () => original)
    copy.load = vi.fn(async () => copy)
    workflows.attachWorkflow(original)
    workflows.attachWorkflow(copy)

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: 'wf-saved',
    })

    expect(getWorkflowSidebarFile).not.toHaveBeenCalled()
    expect(workflows.activeWorkflow?.path).toBe(copyPath)
    expect(panel.selectedWorkflow?.path).toBe(copyPath)
    expect(bindings.tabPathFor('wf-saved')).toBe(copyPath)
    expect(bindings.followsSaveAs('wf-saved')).toBe(true)
  })

  it('restores a chat onto its Save As copy after the original was deleted', async () => {
    const copyPath = 'workflows/saved copy.json'
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
      JSON.stringify({
        'wf-saved': {
          tabPath: copyPath,
          graphId: null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
        },
      }),
    )
    const {
      selection,
      workflows,
      panel,
      listCloudWorkflows,
      getCloudWorkflow,
      getWorkflowSidebarFile,
    } = setup()
    listCloudWorkflows.mockResolvedValue(
      listing([
        { id: 'wf-copy', name: 'saved copy' },
        { id: 'wf-current', name: 'current' },
      ]),
    )
    getCloudWorkflow.mockRejectedValue(
      new AgentApiError('workflow not found', 404, undefined),
    )
    const copy = createMockLoadedWorkflow({
      path: copyPath,
      filename: 'saved copy',
      isTemporary: false,
    })
    copy.load = vi.fn(async () => copy)
    workflows.attachWorkflow(copy)

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: 'wf-saved',
    })

    expect(getWorkflowSidebarFile).not.toHaveBeenCalled()
    expect(panel.targetUnavailable).toBe(false)
    expect(workflows.activeWorkflow?.path).toBe(copyPath)
    expect(panel.selectedWorkflow?.path).toBe(copyPath)
  })

  it('opens a renamed saved workflow by the exact sidebar path', async () => {
    const {
      selection,
      workflows,
      panel,
      getWorkflowSidebarFile,
      warnRestoreFailed,
    } = setup()
    const renamed = createMockLoadedWorkflow({
      path: 'workflows/Renamed.json',
      filename: 'Renamed',
      isTemporary: false,
    })
    const staleNameMatch = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    renamed.load = vi.fn(async () => renamed)
    staleNameMatch.load = vi.fn(async () => staleNameMatch)
    workflows.attachWorkflow(staleNameMatch)
    workflows.attachWorkflow(renamed)
    getWorkflowSidebarFile.mockResolvedValueOnce({
      path: renamed.path,
    })

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: 'wf-saved',
    })

    expect(workflows.activeWorkflow?.path).toBe(renamed.path)
    expect(panel.selectedWorkflow?.path).toBe(renamed.path)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('calls a missing sidebar workflow unavailable instead of failing the chat', async () => {
    const {
      selection,
      workflows,
      panel,
      current,
      getWorkflowSidebarFile,
      warnRestoreFailed,
    } = setup()
    getWorkflowSidebarFile.mockRejectedValueOnce(
      new AgentApiError('workflow not found', 404, undefined),
    )

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: null,
    })

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(panel.selectedWorkflow).toBeNull()
    expect(panel.targetUnavailable).toBe(true)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
    expect(trackAgentTargetUnavailable).toHaveBeenCalledExactlyOnceWith({
      cause: 'restore_gone',
      workflow_id: 'wf-saved',
      startup_tab_restore_settled: true,
    })
  })

  it('opens an out-of-sync chat with its workflow target unavailable when the server has no content for it', async () => {
    const {
      selection,
      workflows,
      panel,
      current,
      getWorkflowSidebarFile,
      warnRestoreFailed,
    } = setup()
    getWorkflowSidebarFile.mockRejectedValueOnce(
      new AgentApiError('workflow out of sync', 409, {
        code: 'WORKFLOW_OUT_OF_SYNC',
        details: { reason: 'name_ambiguous' },
      }),
    )

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: null,
    })

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(panel.selectedWorkflow).toBeNull()
    expect(panel.targetUnavailable).toBe(true)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
    expect(trackAgentTargetUnavailable).toHaveBeenCalledExactlyOnceWith({
      cause: 'restore_out_of_sync',
      workflow_id: 'wf-saved',
      startup_tab_restore_settled: true,
    })
  })

  it('reports a failed exact-path lookup and keeps the current workflow active', async () => {
    const {
      selection,
      workflows,
      panel,
      current,
      getWorkflowSidebarFile,
      warnRestoreFailed,
    } = setup()
    const cause = new AgentApiError('lookup failed', 500, undefined)
    getWorkflowSidebarFile.mockRejectedValueOnce(cause)

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: false,
      committedWorkflowId: null,
    })

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(panel.selectedWorkflow).toBeNull()
    expect(panel.targetUnavailable).toBe(false)
    expect(warnRestoreFailed).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(cause, {
      surface: 'agent',
      errorType: 'agent_workflow_restore_failed',
      tags: { source: 'resolved' },
      context: { workflowId: 'wf-saved' },
    })
  })

  it('does not bind an unrelated temporary draft occupying the exact saved path', async () => {
    const {
      selection,
      workflows,
      bindings,
      panel,
      current,
      warnRestoreFailed,
    } = setup()
    const unrelatedDraft = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: true,
    })
    unrelatedDraft.load = vi.fn(async () => unrelatedDraft)
    workflows.attachWorkflow(unrelatedDraft)

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: false,
      committedWorkflowId: null,
    })

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(workflows.getWorkflowByPath(unrelatedDraft.path)?.isTemporary).toBe(
      true,
    )
    expect(panel.selectedWorkflow).toBeNull()
    expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
    expect(warnRestoreFailed).toHaveBeenCalledOnce()
  })

  it('does not reopen an old target when selection changes during exact-path lookup', async () => {
    const {
      selection,
      workflows,
      panel,
      current,
      getWorkflowSidebarFile,
      warnRestoreFailed,
    } = setup()
    const exact = createMockLoadedWorkflow({
      path: 'workflows/projects/saved.json',
      filename: 'renamed',
      isTemporary: false,
    })
    exact.load = vi.fn(async () => exact)
    workflows.attachWorkflow(exact)
    let lookupStarted = () => {}
    const started = new Promise<void>((resolve) => {
      lookupStarted = resolve
    })
    let finishLookup = () => {}
    const lookup = new Promise<{ path: string }>((resolve) => {
      finishLookup = () => resolve({ path: exact.path })
    })
    getWorkflowSidebarFile.mockImplementationOnce(async () => {
      lookupStarted()
      return lookup
    })
    const restoration = selection.restoreTarget('wf-saved', () => true)
    await started

    selection.cancelSelection()
    panel.setWorkflowTarget(current)
    finishLookup()

    expect(await restoration).toEqual({
      ready: false,
      committedWorkflowId: null,
    })
    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(panel.selectedWorkflow?.path).toBe(current.path)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it.for([
    {
      listing: 'omits the workflow',
      list: async () => listing([{ id: 'wf-saved', name: 'saved' }]),
      ready: true,
      unavailable: true,
      warns: 0,
    },
    {
      listing: 'fails',
      list: async (): Promise<never> => {
        throw new Error('offline')
      },
      ready: false,
      unavailable: false,
      warns: 1,
    },
  ])(
    'restores a chat whose workflow the Cloud listing $listing',
    async ({ list, ready, unavailable, warns }) => {
      const {
        selection,
        workflows,
        panel,
        current,
        listCloudWorkflows,
        warnRestoreFailed,
      } = setup()
      listCloudWorkflows.mockImplementationOnce(list)

      expect((await selection.restoreTarget('wf-gone', () => true)).ready).toBe(
        ready,
      )

      expect(workflows.activeWorkflow?.path).toBe(current.path)
      expect(panel.selectedWorkflow).toBeNull()
      expect(panel.targetUnavailable).toBe(unavailable)
      expect(warnRestoreFailed).toHaveBeenCalledTimes(warns)
    },
  )

  type OpenOptions = Parameters<
    ReturnType<typeof useWorkflowService>['openWorkflow']
  >[1]
  const failOpenWith =
    (reason: OpenWorkflowFailure) =>
    async (_workflow: unknown, options?: OpenOptions) => {
      if (options?.failure) options.failure.reason = reason
      return false
    }
  const openFailure = new Error('Cannot open')
  it.for([
    {
      opening: 'returns false after a failed graph load',
      open: failOpenWith('load_failed'),
      cause: new Error('The chat target workflow did not open'),
      tags: { source: 'resolved', openFailure: 'load_failed' },
    },
    {
      opening: 'returns false after a skipped graph load',
      open: failOpenWith('load_skipped'),
      cause: new Error('The chat target workflow did not open'),
      tags: { source: 'resolved', openFailure: 'load_skipped' },
    },
    {
      opening: 'returns false without a reason',
      open: async () => false,
      cause: new Error('The chat target workflow did not open'),
      tags: { source: 'resolved', openFailure: 'unknown' },
    },
    {
      opening: 'throws',
      open: async (): Promise<never> => {
        throw openFailure
      },
      cause: openFailure,
      tags: { source: 'resolved' },
    },
  ])(
    'reports a failed restore when opening the saved workflow $opening',
    async ({ open, cause, tags }) => {
      const { selection, workflows, panel, current, warnRestoreFailed } =
        setup()
      workflows.attachWorkflow(
        createMockLoadedWorkflow({
          path: 'workflows/saved.json',
          filename: 'saved',
          isTemporary: false,
        }),
      )
      vi.mocked(useWorkflowService().openWorkflow).mockImplementationOnce(open)

      expect(
        (await selection.restoreTarget('wf-saved', () => true)).ready,
      ).toBe(false)

      expect(workflows.activeWorkflow?.path).toBe(current.path)
      expect(panel.targetUnavailable).toBe(false)
      expect(warnRestoreFailed).toHaveBeenCalledOnce()
      expect(reportError).toHaveBeenCalledWith(cause, {
        surface: 'agent',
        errorType: 'agent_workflow_restore_failed',
        tags,
        context: { workflowId: 'wf-saved' },
      })
    },
  )

  it('keeps the chat ready without reporting or warning again when the target file is unreadable', async () => {
    const { selection, workflows, panel, current, warnRestoreFailed } = setup()
    workflows.attachWorkflow(
      createMockLoadedWorkflow({
        path: 'workflows/saved.json',
        filename: 'saved',
        isTemporary: false,
      }),
    )
    vi.mocked(useWorkflowService().openWorkflow).mockImplementationOnce(
      failOpenWith('unreadable'),
    )

    expect((await selection.restoreTarget('wf-saved', () => true)).ready).toBe(
      true,
    )

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(panel.selectedWorkflow).toBeNull()
    expect(panel.targetUnavailable).toBe(false)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports the cached restoration path when a known open target fails to open', async () => {
    const {
      selection,
      workflows,
      bindings,
      panel,
      resolver,
      warnRestoreFailed,
    } = setup()
    const saved = createMockLoadedWorkflow({
      path: 'workflows/saved.json',
      filename: 'saved',
      isTemporary: false,
    })
    saved.load = vi.fn(async () => saved)
    workflows.attachWorkflow(saved)
    workflows.openWorkflowsInBackground({ right: [saved.path] })
    bindings.bind('wf-saved', saved.path)
    await resolver.refreshCloudWorkflowIds()
    const cause = new Error('Cannot open')
    vi.mocked(useWorkflowService().openWorkflow).mockImplementationOnce(
      async (): Promise<never> => {
        throw cause
      },
    )

    expect((await selection.restoreTarget('wf-saved', () => true)).ready).toBe(
      false,
    )

    expect(panel.targetUnavailable).toBe(false)
    expect(warnRestoreFailed).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(cause, {
      surface: 'agent',
      errorType: 'agent_workflow_restore_failed',
      tags: { source: 'cached' },
      context: { workflowId: 'wf-saved' },
    })
  })

  it.for([
    {
      listing: 'omits it',
      entries: [],
      unavailable: true,
      active: 'workflows/current.json',
      lifecycleReads: 1,
    },
    {
      listing: 'lists it without a name',
      entries: [{ id: 'wf-stale' }],
      unavailable: false,
      active: 'workflows/stale.json',
      lifecycleReads: 0,
    },
  ])(
    'lets a successful listing decide a stale binding when the listing $listing',
    async ({ entries, unavailable, active, lifecycleReads }) => {
      const {
        selection,
        workflows,
        bindings,
        panel,
        listCloudWorkflows,
        getCloudWorkflow,
      } = setup()
      const bound = createMockLoadedWorkflow({
        path: 'workflows/stale.json',
        filename: 'bound',
        isTemporary: false,
      })
      bound.load = vi.fn(async () => bound)
      workflows.attachWorkflow(bound)
      workflows.openWorkflowsInBackground({ right: [bound.path] })
      bindings.bind('wf-stale', bound.path)
      listCloudWorkflows.mockImplementationOnce(async () => listing(entries))

      expect(
        (await selection.restoreTarget('wf-stale', () => true)).ready,
      ).toBe(true)

      expect(panel.targetUnavailable).toBe(unavailable)
      expect(workflows.activeWorkflow?.path).toBe(active)
      expect(getCloudWorkflow).toHaveBeenCalledTimes(lifecycleReads)
    },
  )

  function openDraftTab(
    workflows: ReturnType<typeof setup>['workflows'],
    bindings: ReturnType<typeof setup>['bindings'],
    workflowId = 'wf-draft',
  ) {
    const draft = createMockLoadedWorkflow({
      path: 'workflows/Unsaved Workflow.json',
      filename: 'Unsaved Workflow',
      isTemporary: true,
    })
    draft.load = vi.fn(async () => draft)
    workflows.attachWorkflow(draft)
    workflows.openWorkflowsInBackground({ right: [draft.path] })
    bindings.bind(workflowId, draft.path)
    return draft
  }

  it('focuses the unsaved draft tab this chat owns when the listing cannot carry it', async () => {
    const { selection, workflows, bindings, panel, warnRestoreFailed } = setup()
    const draft = openDraftTab(workflows, bindings)

    expect((await selection.restoreTarget('wf-draft', () => true)).ready).toBe(
      true,
    )

    expect(panel.targetUnavailable).toBe(false)
    expect(workflows.activeWorkflow?.path).toBe(draft.path)
    expect(panel.selectedWorkflow?.path).toBe(draft.path)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('calls a promoted-then-deleted draft unavailable even though its tab is still open', async () => {
    const { selection, workflows, bindings, panel, cloudRows, current } =
      setup()
    const draft = openDraftTab(workflows, bindings)
    cloudRows.delete('wf-draft')

    expect((await selection.restoreTarget('wf-draft', () => true)).ready).toBe(
      true,
    )

    expect(panel.targetUnavailable).toBe(true)
    expect(panel.selectedWorkflow).toBeNull()
    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(workflows.openWorkflows.map(({ path }) => path)).toContain(
      draft.path,
    )
    expect(trackAgentTargetUnavailable).toHaveBeenCalledExactlyOnceWith({
      cause: 'restore_gone',
      workflow_id: 'wf-draft',
      startup_tab_restore_settled: true,
    })
  })

  it('does not call a workflow deleted when its own row cannot be read', async () => {
    const {
      selection,
      workflows,
      bindings,
      panel,
      getCloudWorkflow,
      warnRestoreFailed,
    } = setup()
    const draft = openDraftTab(workflows, bindings)
    getCloudWorkflow.mockRejectedValueOnce(
      new AgentApiError('upstream failed', 500, undefined),
    )

    expect((await selection.restoreTarget('wf-draft', () => true)).ready).toBe(
      true,
    )

    expect(panel.targetUnavailable).toBe(false)
    expect(panel.selectedWorkflow?.path).toBe(draft.path)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('does not call a workflow deleted when a save promotes its tab mid-listing', async () => {
    const {
      selection,
      workflows,
      bindings,
      panel,
      cloudRows,
      listCloudWorkflows,
      getWorkflowSidebarFile,
      warnRestoreFailed,
    } = setup()
    const draft = openDraftTab(workflows, bindings, 'wf-promoted')
    cloudRows.set('wf-promoted', 0)
    let promoted = false
    vi.spyOn(draft, 'isTemporary', 'get').mockImplementation(() => !promoted)
    let finishListing = () => {}
    const pendingListing = new Promise<void>((resolve) => {
      finishListing = resolve
    })
    listCloudWorkflows.mockImplementationOnce(async () => {
      await pendingListing
      return listing([{ id: 'wf-saved', name: 'saved' }])
    })
    const restoration = selection.restoreTarget('wf-promoted', () => true)

    promoted = true
    cloudRows.set('wf-promoted', 1)
    getWorkflowSidebarFile.mockResolvedValueOnce({ path: draft.path })
    finishListing()

    expect((await restoration).ready).toBe(true)
    expect(panel.targetUnavailable).toBe(false)
    expect(panel.selectedWorkflow?.path).toBe(draft.path)
    expect(workflows.activeWorkflow?.path).toBe(draft.path)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('does not decide anything from a listing that gave up mid-walk', async () => {
    const {
      selection,
      workflows,
      panel,
      current,
      listCloudWorkflows,
      warnRestoreFailed,
    } = setup()
    listCloudWorkflows.mockImplementationOnce(async () =>
      listing([{ id: 'wf-saved', name: 'saved' }], false),
    )

    expect(
      (await selection.restoreTarget('wf-past-the-cut', () => true)).ready,
    ).toBe(false)

    expect(panel.targetUnavailable).toBe(false)
    expect(warnRestoreFailed).toHaveBeenCalledOnce()
    expect(workflows.activeWorkflow?.path).toBe(current.path)
  })

  it('does not mark a superseded restoration unavailable while its row is being read', async () => {
    const { selection, workflows, bindings, panel, current, getCloudWorkflow } =
      setup()
    openDraftTab(workflows, bindings)
    let readStarted = () => {}
    const started = new Promise<void>((resolve) => {
      readStarted = resolve
    })
    let finishRead = () => {}
    const reading = new Promise<void>((resolve) => {
      finishRead = resolve
    })
    getCloudWorkflow.mockImplementationOnce(async () => {
      readStarted()
      await reading
      throw new AgentApiError('workflow not found', 404, undefined)
    })
    const restoration = selection.restoreTarget('wf-draft', () => true)
    await started

    selection.cancelSelection()
    panel.setWorkflowTarget(current)
    finishRead()

    expect((await restoration).ready).toBe(false)
    expect(panel.targetUnavailable).toBe(false)
    expect(panel.selectedWorkflow?.path).toBe(current.path)
    expect(getCloudWorkflow).toHaveBeenCalledOnce()
  })

  it('does not reopen a draft closed while its row is being read', async () => {
    const { selection, workflows, bindings, panel, getCloudWorkflow } = setup()
    const draft = openDraftTab(workflows, bindings)
    let readStarted = () => {}
    const started = new Promise<void>((resolve) => {
      readStarted = resolve
    })
    let finishRead = () => {}
    const reading = new Promise<void>((resolve) => {
      finishRead = resolve
    })
    getCloudWorkflow.mockImplementationOnce(async (workflowId) => {
      readStarted()
      await reading
      return {
        id: workflowId,
        latest_version: 0,
        created_by: 'user-1',
        created_at: '2026-09-11T10:00:00Z',
        updated_at: '2026-09-11T10:00:00Z',
      }
    })
    const restoration = selection.restoreTarget('wf-draft', () => true)
    await started

    await workflows.closeWorkflow(draft)
    finishRead()

    expect((await restoration).ready).toBe(false)
    expect(panel.selectedWorkflow).toBeNull()
    expect(workflows.openWorkflows).not.toContain(draft)
  })

  it('leaves a deleted target unavailable, and reports ready with no commit, when nothing local answers for it', async () => {
    const {
      selection,
      workflows,
      panel,
      current,
      getCloudWorkflow,
      warnRestoreFailed,
    } = setup()

    expect(await selection.restoreTarget('wf-deleted', () => true)).toEqual({
      ready: true,
      committedWorkflowId: null,
    })

    expect(panel.targetUnavailable).toBe(true)
    expect(panel.selectedWorkflow).toBeNull()
    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(workflows.syncWorkflows).not.toHaveBeenCalled()
    expect(warnRestoreFailed).not.toHaveBeenCalled()
    expect(getCloudWorkflow).toHaveBeenCalledExactlyOnceWith('wf-deleted')
    expect(trackAgentTargetUnavailable).toHaveBeenCalledExactlyOnceWith({
      cause: 'restore_gone',
      workflow_id: 'wf-deleted',
      startup_tab_restore_settled: true,
    })
  })

  const draftPath = 'workflows/Agent draft.json'
  const draftGraphId = '3d4d7f1e-3c8b-4a0a-9a3c-1d2e3f4a5b6c'

  async function bindDraftThenReload(): Promise<void> {
    const beforeReload = useWorkflowStore()
    const draft = beforeReload.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: draftGraphId,
    })
    beforeReload.openWorkflowsInBackground({ right: [draft.path] })
    const bindingsBeforeReload = useAgentWorkflowTabBindingStore()
    bindingsBeforeReload.bind('wf-draft', draft.path)
    await nextTick()
    bindingsBeforeReload.$dispose()
    delete getActivePinia()?.state.value[bindingsBeforeReload.$id]
    await beforeReload.closeWorkflow(draft)
  }

  function restoreDraftTab(workflows: ReturnType<typeof useWorkflowStore>) {
    const restored = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: draftGraphId,
    })
    workflows.openWorkflowsInBackground({ right: [restored.path] })
    workflows.markTabsRestored()
    return restored
  }

  it('PM-2332 waits for a page reload to restore the unsaved draft tab before calling the chat target unavailable', async () => {
    await bindDraftThenReload()
    const {
      selection,
      workflows,
      panel,
      listCloudWorkflows,
      getCloudWorkflow,
      warnRestoreFailed,
    } = setup({ tabsRestored: false })

    const restoration = selection.restoreTarget('wf-draft', () => true)
    await vi.waitFor(() => expect(listCloudWorkflows).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(panel.targetUnavailable).toBe(false)

    const restored = restoreDraftTab(workflows)

    expect((await restoration).ready).toBe(true)
    expect(restored.path).toBe(draftPath)
    expect(getCloudWorkflow).toHaveBeenCalledWith('wf-draft')
    expect(panel.targetUnavailable).toBe(false)
    expect(panel.selectedWorkflow?.path).toBe(draftPath)
    expect(workflows.activeWorkflow?.path).toBe(draftPath)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
    expect(trackAgentTargetUnavailable).not.toHaveBeenCalled()
  })

  it('waits for the reloaded draft tab even when the listing is incomplete', async () => {
    await bindDraftThenReload()
    const {
      selection,
      workflows,
      panel,
      listCloudWorkflows,
      warnRestoreFailed,
    } = setup({ tabsRestored: false })
    listCloudWorkflows.mockImplementationOnce(async () =>
      listing([{ id: 'wf-saved', name: 'saved' }], false),
    )

    const restoration = selection.restoreTarget('wf-draft', () => true)
    await vi.waitFor(() => expect(listCloudWorkflows).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(workflows.syncWorkflows).not.toHaveBeenCalled()
    expect(warnRestoreFailed).not.toHaveBeenCalled()

    restoreDraftTab(workflows)

    expect(await restoration).toEqual({
      ready: true,
      committedWorkflowId: 'wf-draft',
    })
    expect(panel.selectedWorkflow?.path).toBe(draftPath)
    expect(panel.targetUnavailable).toBe(false)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it('calls the target unavailable when startup never finishes restoring tabs', async () => {
    vi.useFakeTimers()
    try {
      const { selection, panel, listCloudWorkflows, getCloudWorkflow } = setup({
        tabsRestored: false,
      })
      let settled = false
      const restoration = selection
        .restoreTarget('wf-deleted', () => true)
        .finally(() => {
          settled = true
        })
      await vi.waitFor(() => expect(listCloudWorkflows).toHaveBeenCalled())

      await vi.advanceTimersByTimeAsync(14_000)
      expect(settled).toBe(false)
      expect(panel.targetUnavailable).toBe(false)

      await vi.advanceTimersByTimeAsync(1_000)
      expect(settled).toBe(true)
      expect(await restoration).toEqual({
        ready: true,
        committedWorkflowId: null,
      })
      expect(panel.targetUnavailable).toBe(true)
      expect(getCloudWorkflow).toHaveBeenCalledExactlyOnceWith('wf-deleted')
      expect(trackAgentTargetUnavailable).toHaveBeenCalledExactlyOnceWith({
        cause: 'restore_gone',
        workflow_id: 'wf-deleted',
        startup_tab_restore_settled: false,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('still calls the target unavailable once a reload restores no tab for it', async () => {
    const {
      selection,
      panel,
      getCloudWorkflow,
      listCloudWorkflows,
      workflows,
    } = setup({ tabsRestored: false })

    const restoration = selection.restoreTarget('wf-deleted', () => true)
    await vi.waitFor(() => expect(listCloudWorkflows).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(panel.targetUnavailable).toBe(false)

    workflows.markTabsRestored()

    expect(await restoration).toEqual({
      ready: true,
      committedWorkflowId: null,
    })
    expect(panel.targetUnavailable).toBe(true)
    expect(getCloudWorkflow).toHaveBeenCalledExactlyOnceWith('wf-deleted')
  })

  it('does not mark a superseded restoration unavailable when its listing omits the workflow', async () => {
    const { selection, panel, current, listCloudWorkflows, warnRestoreFailed } =
      setup()
    let finishListing = () => {}
    const pendingListing = new Promise<void>((resolve) => {
      finishListing = resolve
    })
    listCloudWorkflows.mockImplementationOnce(async () => {
      await pendingListing
      return listing([])
    })
    const restoration = selection.restoreTarget('wf-gone', () => true)

    selection.cancelSelection()
    panel.setWorkflowTarget(current)
    finishListing()

    expect((await restoration).ready).toBe(false)
    expect(panel.targetUnavailable).toBe(false)
    expect(panel.selectedWorkflow?.path).toBe(current.path)
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  describe('FRONT-3665 rebuilding a chat workflow this browser has no tab for', () => {
    const serverGraph = {
      ...blankGraph,
      id: '9b0c1f9e-5d0e-4f6a-8a43-2b7f1c0d4e11',
    }

    it('opens the agent draft in a new unsaved tab and binds the chat to it', async () => {
      const {
        selection,
        workflows,
        bindings,
        panel,
        serverDrafts,
        getWorkflowContent,
        warnRestoreFailed,
      } = setup()
      serverDrafts.set('wf-draft', serverGraph)

      expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
        ready: true,
        committedWorkflowId: 'wf-draft',
      })

      const rebuilt = panel.selectedWorkflow
      assert.exists(rebuilt)
      expect(rebuilt.isTemporary).toBe(true)
      expect(rebuilt.path).toBe('workflows/Agent draft.json')
      expect(workflows.activeWorkflow?.path).toBe(rebuilt.path)
      expect(bindings.tabPathFor('wf-draft')).toBe(rebuilt.path)
      expect(panel.targetUnavailable).toBe(false)
      expect(getWorkflowContent).not.toHaveBeenCalled()
      expect(warnRestoreFailed).not.toHaveBeenCalled()
      expect(trackAgentTargetUnavailable).not.toHaveBeenCalled()
    })

    describe('after the tab of the file the draft was saved as closes', () => {
      async function setupClosedFile() {
        const context = setup()
        const { workflows, bindings, serverDrafts } = context
        const content = JSON.stringify(serverGraph)
        const file = new ComfyWorkflow({
          path: 'workflows/Portrait.json',
          modified: 1,
          size: content.length,
        })
        file.originalContent = content
        workflows.attachWorkflow(file)
        workflows.openWorkflowsInBackground({ right: [file.path] })
        await nextTick()
        bindings.bind('wf-draft', file.path)
        await workflows.closeWorkflow(workflows.getWorkflowByPath(file.path)!)
        await nextTick()
        serverDrafts.set('wf-draft', serverGraph)
        return { ...context, content, filePath: file.path }
      }

      it('opens the file with its chat', async () => {
        const { selection, workflows, panel, content, filePath } =
          await setupClosedFile()
        vi.spyOn(api, 'getUserData').mockImplementation(
          async () => new Response(content),
        )

        expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
          ready: true,
          committedWorkflowId: 'wf-draft',
        })

        expect(panel.selectedWorkflow?.path).toBe(filePath)
        expect(panel.selectedWorkflow?.isTemporary).toBe(false)
        expect(workflows.activeWorkflow?.path).toBe(filePath)
      })

      it('opens the file when the listing is incomplete and the server calls it out of sync', async () => {
        const {
          selection,
          panel,
          content,
          filePath,
          listCloudWorkflows,
          getWorkflowSidebarFile,
        } = await setupClosedFile()
        vi.spyOn(api, 'getUserData').mockImplementation(
          async () => new Response(content),
        )
        listCloudWorkflows.mockResolvedValue(listing([], false))
        getWorkflowSidebarFile.mockRejectedValue(
          new AgentApiError('out of sync', 409, undefined),
        )

        await selection.restoreTarget('wf-draft', () => true)

        expect(panel.selectedWorkflow?.path).toBe(filePath)
      })

      it('reports a failed file read and keeps the file for the next try', async () => {
        const {
          selection,
          panel,
          workflows,
          current,
          content,
          filePath,
          warnRestoreFailed,
        } = await setupClosedFile()
        const read = vi
          .spyOn(api, 'getUserData')
          .mockResolvedValueOnce(new Response(null, { status: 503 }))

        expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
          ready: false,
          committedWorkflowId: null,
        })
        expect(warnRestoreFailed).toHaveBeenCalledOnce()
        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_workflow_restore_failed',
            context: { workflowId: 'wf-draft' },
          }),
        )
        expect(workflows.activeWorkflow?.path).toBe(current.path)

        read.mockImplementation(async () => new Response(content))
        panel.beginWorkflowRestoration()
        await selection.restoreTarget('wf-draft', () => true)
        expect(panel.selectedWorkflow?.path).toBe(filePath)
      })

      it('does not give the chat to a document written over the file while it opens', async () => {
        const { selection, bindings, panel, content, filePath } =
          await setupClosedFile()
        const replacement = JSON.stringify({
          ...serverGraph,
          id: '5f0e1d2c-3b4a-4958-8677-665544332211',
        })
        vi.spyOn(api, 'getUserData')
          .mockResolvedValueOnce(new Response(content))
          .mockResolvedValue(new Response(replacement))

        const { committedWorkflowId } = await selection.restoreTarget(
          'wf-draft',
          () => true,
        )

        expect(committedWorkflowId).toBeNull()
        expect(bindings.workflowIdFor(filePath)).toBeUndefined()
        expect(panel.targetUnavailable).toBe(true)
      })
    })

    it('falls back to the newest saved version when the agent has no draft of it', async () => {
      const { selection, panel, bindings, listCloudWorkflows, savedContents } =
        setup()
      listCloudWorkflows.mockResolvedValue(listing([]))
      savedContents.set('wf-saved', serverGraph)

      expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
        ready: true,
        committedWorkflowId: 'wf-saved',
      })

      expect(panel.selectedWorkflow?.isTemporary).toBe(true)
      expect(panel.selectedWorkflow?.path).toBe('workflows/saved.json')
      expect(bindings.tabPathFor('wf-saved')).toBe('workflows/saved.json')
      expect(trackAgentTargetUnavailable).not.toHaveBeenCalled()
    })

    it('still calls the target unavailable when the server has no content for it', async () => {
      const { selection, panel, current, workflows, getWorkflowDraft } = setup()

      expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
        ready: true,
        committedWorkflowId: null,
      })

      expect(getWorkflowDraft).toHaveBeenCalledExactlyOnceWith('wf-draft')
      expect(panel.targetUnavailable).toBe(true)
      expect(workflows.activeWorkflow?.path).toBe(current.path)
      expect(trackAgentTargetUnavailable).toHaveBeenCalledExactlyOnceWith({
        cause: 'restore_not_listed',
        workflow_id: 'wf-draft',
        startup_tab_restore_settled: true,
      })
    })

    it('calls the target unavailable when the server copy is not a workflow', async () => {
      const { selection, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', { nodes: 'not a graph' })

      expect(
        (await selection.restoreTarget('wf-draft', () => true))
          .committedWorkflowId,
      ).toBeNull()

      expect(panel.targetUnavailable).toBe(true)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_workflow_rebuild_invalid',
        }),
      )
    })

    const sparseNode = {
      id: 1,
      type: 'KSampler',
      pos: [0, 0],
      size: [200, 100],
    }
    const sparseDraft = {
      version: 0.4,
      last_node_id: 1,
      last_link_id: 0,
      nodes: [sparseNode],
      links: [],
    }

    it.for([
      ['groups is not an array', { ...sparseDraft, groups: {} }],
      ['a link is null', { ...sparseDraft, links: [null] }],
      [
        'node inputs is not an array',
        { ...sparseDraft, nodes: [{ ...sparseNode, inputs: {} }] },
      ],
    ] as const)('calls a sparse draft invalid when %s', async ([, draft]) => {
      const { selection, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', draft)

      expect(
        (await selection.restoreTarget('wf-draft', () => true))
          .committedWorkflowId,
      ).toBeNull()

      expect(panel.targetUnavailable).toBe(true)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_workflow_rebuild_invalid',
        }),
      )
    })

    it('rebuilds from a sparse agent projection the canvas can load', async () => {
      const { selection, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', {
        version: 0.4,
        last_node_id: 1,
        last_link_id: 0,
        nodes: [{ id: 1, type: 'KSampler', pos: [0, 0], size: [200, 100] }],
        links: [],
      })

      expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
        ready: true,
        committedWorkflowId: 'wf-draft',
      })

      expect(panel.selectedWorkflow?.isTemporary).toBe(true)
      expect(panel.targetUnavailable).toBe(false)
      expect(trackAgentTargetUnavailable).not.toHaveBeenCalled()
      expect(reportError).not.toHaveBeenCalled()
    })

    it('rebuilds an agent draft whose node slots carry a null slot_index', async () => {
      const { selection, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', {
        ...sparseDraft,
        nodes: [
          {
            ...sparseNode,
            inputs: [
              { name: 'model', type: 'MODEL', link: null, slot_index: null },
            ],
            outputs: [
              { name: 'LATENT', type: 'LATENT', links: [], slot_index: null },
            ],
          },
        ],
      })

      expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
        ready: true,
        committedWorkflowId: 'wf-draft',
      })

      expect(panel.targetUnavailable).toBe(false)
      expect(reportError).not.toHaveBeenCalled()
      const node = panel.selectedWorkflow?.activeState?.nodes[0]
      expect(node?.inputs?.[0]).not.toHaveProperty('slot_index')
      expect(node?.outputs?.[0]).not.toHaveProperty('slot_index')
    })

    it.for(['inputs', 'outputs'] as const)(
      'rebuilds an agent draft whose top-level subgraph instance %s carry a null slot_index',
      async (side) => {
        const { selection, panel, serverDrafts } = setup()
        serverDrafts.set('wf-draft', {
          version: 1,
          state: {
            lastGroupId: 0,
            lastNodeId: 1,
            lastLinkId: 0,
            lastRerouteId: 0,
          },
          nodes: [sparseNode],
          links: [],
          subgraphs: [
            {
              id: 2,
              type: '4c6f2d1a-8b3e-4f5a-9c7d-1e2f3a4b5c6d',
              pos: [0, 0],
              size: [10, 10],
              flags: {},
              order: 0,
              mode: 0,
              [side]: [
                {
                  id: '7d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6',
                  name: 'image',
                  type: 'IMAGE',
                  slot_index: null,
                },
              ],
            },
          ],
        })

        expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
          ready: true,
          committedWorkflowId: 'wf-draft',
        })

        expect(panel.targetUnavailable).toBe(false)
        expect(reportError).not.toHaveBeenCalled()
      },
    )

    it('rebuilds an agent draft whose subgraph node declares a model without a url, keeping the declaration', async () => {
      const declared = [
        {
          name: 'remote.safetensors',
          url: 'https://example.com/remote.safetensors',
          directory: 'checkpoints',
        },
        { name: 'model.safetensors', directory: 'checkpoints', note: 'kept' },
      ]
      const { selection, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', {
        version: 1,
        state: {
          lastGroupId: 0,
          lastNodeId: 1,
          lastLinkId: 0,
          lastRerouteId: 0,
        },
        nodes: [{ ...sparseNode, properties: { models: declared } }],
        links: [],
        models: declared,
        definitions: {
          subgraphs: [
            {
              id: '4c6f2d1a-8b3e-4f5a-9c7d-1e2f3a4b5c6d',
              revision: 0,
              name: 'Blueprint',
              version: 1,
              state: {
                lastGroupId: 0,
                lastNodeId: 1,
                lastLinkId: 0,
                lastRerouteId: 0,
              },
              inputNode: { id: -10, bounding: [0, 0, 10, 10] },
              outputNode: { id: -20, bounding: [0, 0, 10, 10] },
              inputs: [
                {
                  id: '7d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6',
                  name: 'image',
                  type: 'IMAGE',
                  slot_index: null,
                },
              ],
              nodes: [
                {
                  ...sparseNode,
                  outputs: [
                    {
                      name: 'IMAGE',
                      type: 'IMAGE',
                      links: [],
                      slot_index: null,
                    },
                  ],
                  properties: { models: declared },
                },
              ],
              links: [],
            },
          ],
        },
      })

      expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
        ready: true,
        committedWorkflowId: 'wf-draft',
      })

      expect(reportError).not.toHaveBeenCalled()
      expect(panel.selectedWorkflow?.activeState).toMatchObject({
        models: declared,
        nodes: [{ properties: { models: declared } }],
        definitions: {
          subgraphs: [{ nodes: [{ properties: { models: declared } }] }],
        },
      })
    })

    it('rebuilds an agent draft whose subgraph slots carry ids that are not GUIDs, keeping those ids', async () => {
      const { selection, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', {
        version: 1,
        state: {
          lastGroupId: 0,
          lastNodeId: 2,
          lastLinkId: 0,
          lastRerouteId: 0,
        },
        nodes: [sparseNode],
        links: [],
        subgraphs: [
          {
            id: 2,
            type: '4c6f2d1a-8b3e-4f5a-9c7d-1e2f3a4b5c6d',
            pos: [0, 0],
            size: [10, 10],
            flags: {},
            order: 0,
            mode: 0,
            inputs: [{ id: 'instance_in_0', name: 'image', type: 'IMAGE' }],
          },
        ],
        definitions: {
          subgraphs: [
            {
              id: '4c6f2d1a-8b3e-4f5a-9c7d-1e2f3a4b5c6d',
              revision: 0,
              name: 'Blueprint',
              version: 1,
              state: {
                lastGroupId: 0,
                lastNodeId: 1,
                lastLinkId: 0,
                lastRerouteId: 0,
              },
              inputNode: { id: -10, bounding: [0, 0, 10, 10] },
              outputNode: { id: -20, bounding: [0, 0, 10, 10] },
              inputs: [
                { id: 'input_0', name: 'image', type: 'IMAGE' },
                {
                  id: '7d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6',
                  name: 'mask',
                  type: 'MASK',
                },
              ],
              outputs: [{ id: 'output_0', name: 'IMAGE', type: 'IMAGE' }],
              nodes: [sparseNode],
              links: [],
            },
          ],
        },
      })

      expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
        ready: true,
        committedWorkflowId: 'wf-draft',
      })

      expect(panel.targetUnavailable).toBe(false)
      expect(reportError).not.toHaveBeenCalled()
      expect(panel.selectedWorkflow?.activeState).toMatchObject({
        subgraphs: [{ inputs: [{ id: 'instance_in_0' }] }],
        definitions: {
          subgraphs: [
            {
              inputs: [
                { id: 'input_0' },
                { id: '7d1e2f3a-4b5c-4d6e-8f70-8192a3b4c5d6' },
              ],
              outputs: [{ id: 'output_0' }],
            },
          ],
        },
      })
    })

    it('still calls a draft invalid when a subgraph slot id is not a string', async () => {
      const { selection, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', {
        version: 1,
        state: {
          lastGroupId: 0,
          lastNodeId: 1,
          lastLinkId: 0,
          lastRerouteId: 0,
        },
        nodes: [sparseNode],
        links: [],
        definitions: {
          subgraphs: [
            {
              id: '4c6f2d1a-8b3e-4f5a-9c7d-1e2f3a4b5c6d',
              revision: 0,
              name: 'Blueprint',
              version: 1,
              state: {
                lastGroupId: 0,
                lastNodeId: 1,
                lastLinkId: 0,
                lastRerouteId: 0,
              },
              inputNode: { id: -10, bounding: [0, 0, 10, 10] },
              outputNode: { id: -20, bounding: [0, 0, 10, 10] },
              inputs: [{ id: 7, name: 'image', type: 'IMAGE' }],
              nodes: [sparseNode],
              links: [],
            },
          ],
        },
      })

      expect(
        (await selection.restoreTarget('wf-draft', () => true))
          .committedWorkflowId,
      ).toBeNull()

      expect(panel.targetUnavailable).toBe(true)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_workflow_rebuild_invalid',
        }),
      )
    })

    const subgraphId = '4c6f2d1a-8b3e-4f5a-9c7d-1e2f3a4b5c6d'
    const stringifiedDraft = (definition: Record<string, unknown> = {}) => ({
      version: 1,
      state: { lastGroupId: 3, lastNodeId: 1, lastLinkId: 0, lastRerouteId: 0 },
      nodes: [sparseNode],
      links: [],
      definitions: {
        subgraphs: [
          {
            id: subgraphId,
            revision: 0,
            name: 'Blueprint',
            version: 1,
            state: {
              lastGroupId: 0,
              lastNodeId: 1,
              lastLinkId: 0,
              lastRerouteId: 0,
            },
            inputNode: { id: -10, bounding: [0, 0, 10, 10] },
            outputNode: { id: -20, bounding: [0, 0, 10, 10] },
            nodes: [sparseNode],
            links: [],
            ...definition,
          },
        ],
      },
    })
    const group = (id: unknown) => ({
      id,
      title: 'Group',
      bounding: [0, 0, 100, 100],
    })

    it.for([
      [
        'subgraph group ids are numeric strings',
        stringifiedDraft({ groups: [group('1'), group('2')] }),
        { definitions: { subgraphs: [{ groups: [{ id: 1 }, { id: 2 }] }] } },
      ],
      [
        'a subgraph state counter is a numeric string',
        stringifiedDraft({
          state: {
            lastGroupId: 0,
            lastNodeId: '12',
            lastLinkId: 0,
            lastRerouteId: 0,
            label: '7',
          },
        }),
        {
          definitions: {
            subgraphs: [{ state: { lastNodeId: 12, label: '7' } }],
          },
        },
      ],
      [
        'the graph id is not a GUID',
        { ...sparseDraft, id: 'workflow-1' },
        { id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-/) },
      ],
      [
        'a link has no fields set',
        {
          ...sparseDraft,
          links: [[null, null, null, null, null, null]],
        },
        { links: [] },
      ],
    ] as const)(
      'rebuilds an agent draft when %s',
      async ([, draft, restored]) => {
        const { selection, panel, serverDrafts } = setup()
        serverDrafts.set('wf-draft', draft)

        expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
          ready: true,
          committedWorkflowId: 'wf-draft',
        })

        expect(panel.targetUnavailable).toBe(false)
        expect(reportError).not.toHaveBeenCalled()
        expect(panel.selectedWorkflow?.activeState).toMatchObject(restored)
      },
    )

    it.for([
      [
        'a group id is not a number',
        stringifiedDraft({ groups: [group('first')] }),
      ],
      [
        'a link is only partly empty',
        { ...sparseDraft, links: [[1, null, 0, 2, 0, 'IMAGE']] },
      ],
    ] as const)('still calls a draft invalid when %s', async ([, draft]) => {
      const { selection, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', draft)

      expect(
        (await selection.restoreTarget('wf-draft', () => true))
          .committedWorkflowId,
      ).toBeNull()

      expect(panel.targetUnavailable).toBe(true)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          errorType: 'agent_workflow_rebuild_invalid',
        }),
      )
    })

    it.for([
      ['has no name', [{ url: 'https://example.com/m.safetensors' }]],
      ['has a url that is not a url', [{ name: 'm', url: 'not a url' }]],
    ] as const)(
      'still calls a draft invalid when a model entry %s',
      async ([, models]) => {
        const { selection, panel, serverDrafts } = setup()
        serverDrafts.set('wf-draft', {
          ...sparseDraft,
          nodes: [{ ...sparseNode, properties: { models } }],
        })

        expect(
          (await selection.restoreTarget('wf-draft', () => true))
            .committedWorkflowId,
        ).toBeNull()

        expect(panel.targetUnavailable).toBe(true)
        expect(reportError).toHaveBeenCalledWith(
          expect.any(Error),
          expect.objectContaining({
            errorType: 'agent_workflow_rebuild_invalid',
          }),
        )
      },
    )

    it('rebuilds an out-of-sync saved workflow from the server instead of calling it unavailable', async () => {
      const {
        selection,
        panel,
        bindings,
        getWorkflowSidebarFile,
        serverDrafts,
        warnRestoreFailed,
      } = setup()
      getWorkflowSidebarFile.mockRejectedValueOnce(
        new AgentApiError('workflow out of sync', 409, {
          code: 'WORKFLOW_OUT_OF_SYNC',
          details: { reason: 'file_missing' },
        }),
      )
      serverDrafts.set('wf-saved', serverGraph)

      expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
        ready: true,
        committedWorkflowId: 'wf-saved',
      })

      expect(panel.selectedWorkflow?.isTemporary).toBe(true)
      expect(bindings.tabPathFor('wf-saved')).toBe(panel.selectedWorkflow?.path)
      expect(panel.targetUnavailable).toBe(false)
      expect(warnRestoreFailed).not.toHaveBeenCalled()
      expect(trackAgentTargetUnavailable).not.toHaveBeenCalled()
    })

    it('opens the tab a reload restored while the row was being read instead of rebuilding', async () => {
      const {
        selection,
        workflows,
        bindings,
        panel,
        getCloudWorkflow,
        serverDrafts,
        getWorkflowDraft,
      } = setup()
      serverDrafts.set('wf-draft', serverGraph)
      let draftTab: ReturnType<typeof openDraftTab> | undefined
      const read = getCloudWorkflow.getMockImplementation()
      assert.exists(read)
      getCloudWorkflow.mockImplementationOnce(async (workflowId) => {
        draftTab = openDraftTab(workflows, bindings)
        return read(workflowId)
      })

      expect(
        (await selection.restoreTarget('wf-draft', () => true))
          .committedWorkflowId,
      ).toBe('wf-draft')

      assert.exists(draftTab)
      expect(panel.selectedWorkflow?.path).toBe(draftTab.path)
      expect(getWorkflowDraft).not.toHaveBeenCalled()
    })

    it('reports a failed server read as a failed restore, not as an unavailable workflow', async () => {
      const {
        selection,
        panel,
        workflows,
        current,
        getWorkflowDraft,
        warnRestoreFailed,
      } = setup()
      const error = new AgentApiError('upstream failed', 502, undefined)
      getWorkflowDraft.mockRejectedValueOnce(error)

      expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
        ready: false,
        committedWorkflowId: null,
      })

      expect(panel.targetUnavailable).toBe(false)
      expect(warnRestoreFailed).toHaveBeenCalledOnce()
      expect(workflows.activeWorkflow?.path).toBe(current.path)
      expect(trackAgentTargetUnavailable).not.toHaveBeenCalled()
      expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
        surface: 'agent',
        errorType: 'failure_reading_agent_workflow_draft',
      })
    })

    it('rebuilds once, without looping, when an open saved workflow keeps answering 409', async () => {
      const {
        selection,
        workflows,
        bindings,
        panel,
        getWorkflowSidebarFile,
        getWorkflowDraft,
        serverDrafts,
      } = setup()
      const saved = createMockLoadedWorkflow({
        path: 'workflows/saved.json',
        filename: 'saved',
        isTemporary: false,
      })
      saved.load = vi.fn(async () => saved)
      workflows.attachWorkflow(saved)
      workflows.openWorkflowsInBackground({ right: [saved.path] })
      bindings.bind('wf-saved', saved.path)
      getWorkflowSidebarFile.mockRejectedValue(
        new AgentApiError('workflow out of sync', 409, {
          code: 'WORKFLOW_OUT_OF_SYNC',
          details: { reason: 'content_mismatch' },
        }),
      )
      serverDrafts.set('wf-saved', serverGraph)

      expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
        ready: true,
        committedWorkflowId: 'wf-saved',
      })

      expect(getWorkflowSidebarFile).toHaveBeenCalledOnce()
      expect(getWorkflowDraft).toHaveBeenCalledOnce()
      expect(panel.selectedWorkflow?.isTemporary).toBe(true)
      expect(panel.selectedWorkflow?.path).not.toBe(saved.path)
      expect(bindings.tabPathFor('wf-saved')).toBe(panel.selectedWorkflow?.path)
    })

    it('opens the tab a reload restored while the server copy loaded instead of a second copy', async () => {
      const { selection, workflows, bindings, panel, getWorkflowDraft } =
        setup()
      let draftTab: ReturnType<typeof openDraftTab> | undefined
      getWorkflowDraft.mockImplementationOnce(async () => {
        draftTab = openDraftTab(workflows, bindings)
        return serverGraph
      })

      expect(
        (await selection.restoreTarget('wf-draft', () => true))
          .committedWorkflowId,
      ).toBe('wf-draft')

      assert.exists(draftTab)
      expect(panel.selectedWorkflow?.path).toBe(draftTab.path)
      expect(
        workflows.getWorkflowByPath('workflows/Agent draft.json'),
      ).toBeNull()
    })

    it('removes the rebuilt tab when it does not open', async () => {
      const { selection, workflows, panel, serverDrafts } = setup()
      serverDrafts.set('wf-draft', serverGraph)
      vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)

      expect(
        (await selection.restoreTarget('wf-draft', () => true))
          .committedWorkflowId,
      ).toBeNull()

      expect(panel.selectedWorkflow).toBeNull()
      expect(
        workflows.getWorkflowByPath('workflows/Agent draft.json'),
      ).toBeNull()
    })

    it('does not open a rebuilt tab when the restoration is superseded while the server copy loads', async () => {
      const { selection, panel, workflows, current, getWorkflowDraft } = setup()
      let sessionCurrent = true
      getWorkflowDraft.mockImplementationOnce(async () => {
        sessionCurrent = false
        return serverGraph
      })

      const restoration = await selection.restoreTarget(
        'wf-draft',
        () => sessionCurrent,
      )

      expect(getWorkflowDraft).toHaveBeenCalledOnce()
      expect(restoration.ready).toBe(false)
      expect(panel.selectedWorkflow).toBeNull()
      expect(panel.targetUnavailable).toBe(false)
      expect(workflows.activeWorkflow?.path).toBe(current.path)
    })

    it.for([
      {
        label: '409 no_sidebar_path',
        error: () =>
          new AgentApiError('workflow out of sync', 409, {
            code: 'WORKFLOW_OUT_OF_SYNC',
            details: { reason: 'no_sidebar_path' },
          }),
      },
      {
        label: '404 missing endpoint',
        error: () => new AgentApiError('not found', 404, undefined),
      },
    ])(
      'restores a saved tab still bound to its unpromoted draft without failing on sidebar-file $label',
      async ({ error }) => {
        const {
          selection,
          workflows,
          bindings,
          panel,
          listCloudWorkflows,
          getWorkflowSidebarFile,
          getWorkflowDraft,
          warnRestoreFailed,
        } = setup()
        const savedAfterDraft = createMockLoadedWorkflow({
          path: 'workflows/Saved by user.json',
          filename: 'Saved by user',
          isTemporary: false,
        })
        savedAfterDraft.load = vi.fn(async () => savedAfterDraft)
        workflows.attachWorkflow(savedAfterDraft)
        workflows.openWorkflowsInBackground({ right: [savedAfterDraft.path] })
        bindings.bind('wf-draft', savedAfterDraft.path)
        listCloudWorkflows.mockResolvedValueOnce(
          listing([{ id: 'wf-saved-new', name: 'Saved by user' }]),
        )
        getWorkflowSidebarFile.mockRejectedValue(error())

        expect(await selection.restoreTarget('wf-draft', () => true)).toEqual({
          ready: true,
          committedWorkflowId: 'wf-draft',
        })

        expect(getWorkflowSidebarFile).not.toHaveBeenCalled()
        expect(getWorkflowDraft).not.toHaveBeenCalled()
        expect(panel.targetUnavailable).toBe(false)
        expect(panel.selectedWorkflow?.path).toBe(savedAfterDraft.path)
        expect(workflows.activeWorkflow?.path).toBe(savedAfterDraft.path)
        expect(bindings.tabPathFor('wf-draft')).toBe(savedAfterDraft.path)
        expect(warnRestoreFailed).not.toHaveBeenCalled()
        expect(trackAgentTargetUnavailable).not.toHaveBeenCalled()
      },
    )
  })
})

describe('picking a workflow reference', () => {
  beforeEach(() => {
    localStorage.clear()
    distribution.isCloud = true
  })

  it('does not save a second copy when loading the tab finds it already saved', async () => {
    const { selection, workflows, listCloudWorkflows } = setup()
    const restored = workflows.createTemporary('Restored.json', {
      ...blankGraph,
      id: '0f7a3c52-0d55-4e43-9d1e-6a8d5c2b7e11',
    })
    workflows.openWorkflowsInBackground({ right: [restored.path] })
    let saved = false
    vi.spyOn(restored, 'isTemporary', 'get').mockImplementation(() => !saved)
    vi.mocked(
      useWorkflowService().loadWorkflowInBackground,
    ).mockImplementationOnce(async (workflow) => {
      const loaded = await workflow.load()
      saved = true
      return loaded
    })
    listCloudWorkflows.mockImplementation(async () =>
      listing([
        { id: 'wf-current', name: 'current' },
        ...(saved ? [{ id: 'wf-restored', name: 'Restored' }] : []),
      ]),
    )

    expect(
      await selection.selectReference(
        {
          name: 'Restored',
          tabPath: restored.path,
        },
        'thread:1',
      ),
    ).toMatchObject({ id: 'wf-restored' })

    expect(useWorkflowService().saveWorkflowAs).not.toHaveBeenCalled()
  })

  it('keeps the visible workflow when an unopened unsaved tab is picked as a reference', async () => {
    const { selection, workflows, current, listCloudWorkflows } = setup()
    const restored = workflows.createTemporary('Reference.json', {
      ...blankGraph,
      id: '4c6e8a0b-2d4f-4a6b-8c0d-1e2f3a4b5c6d',
    })
    workflows.openWorkflowsInBackground({ right: [restored.path] })
    let saved = false
    vi.spyOn(restored, 'isTemporary', 'get').mockImplementation(() => !saved)
    vi.mocked(useWorkflowService().saveWorkflowAs).mockImplementationOnce(
      async (tab) => {
        if (!tab.isLoaded)
          throw new Error('Cannot save a workflow before it is loaded')
        saved = true
        return true
      },
    )
    listCloudWorkflows.mockImplementation(async () =>
      listing([
        { id: 'wf-current', name: 'current' },
        ...(saved ? [{ id: 'wf-reference', name: 'Reference' }] : []),
      ]),
    )

    expect(
      await selection.selectReference(
        {
          name: 'Reference',
          tabPath: restored.path,
        },
        'thread:1',
      ),
    ).toMatchObject({ id: 'wf-reference' })

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalled()
  })

  it('picks a newly saved tab by its own name when the library listing stops at its page cap', async () => {
    const { selection, workflows, bindings, listCloudWorkflows } = setup()
    const scratch = workflows.createTemporary('Scratch.json', {
      ...blankGraph,
      id: '9f4d6a8b-3c5e-4d7f-8a0b-2c3d4e5f6a71',
    })
    workflows.openWorkflowsInBackground({ right: [scratch.path] })
    let saved = false
    vi.spyOn(scratch, 'isTemporary', 'get').mockImplementation(() => !saved)
    vi.mocked(useWorkflowService().saveWorkflowAs).mockImplementationOnce(
      async () => {
        saved = true
        return true
      },
    )
    listCloudWorkflows.mockImplementation(async (options) =>
      options?.name === 'Scratch'
        ? listing([
            { id: 'wf-scratch', name: 'Scratch' },
            { id: 'wf-scratch-copy', name: 'Scratch copy' },
          ])
        : listing([{ id: 'wf-current', name: 'current' }], false),
    )

    expect(
      await selection.selectReference(
        { name: 'Scratch', tabPath: scratch.path },
        'thread:a',
      ),
    ).toEqual({ id: 'wf-scratch', name: 'Scratch' })
    expect(bindings.tabPathFor('wf-scratch')).toBe(scratch.path)
  })

  it('tracks saving state per draft, allows already-saved picks, and rekeys when a blank chat becomes a thread', async () => {
    const { selection, workflows, listCloudWorkflows } = setup()
    const scratch = workflows.createTemporary('Scratch.json', {
      ...blankGraph,
      id: '7d2b4e6f-1a3c-4b5d-8e9f-0a1b2c3d4e5f',
    })
    const otherScratch = workflows.createTemporary('Other.json', {
      ...blankGraph,
      id: '8e3c5f7a-2b4d-5c6e-9f0a-1b2c3d4e5f60',
    })
    workflows.openWorkflowsInBackground({
      right: [scratch.path, otherScratch.path],
    })
    let finishSave!: () => void
    let saved = false
    vi.spyOn(scratch, 'isTemporary', 'get').mockImplementation(() => !saved)
    vi.mocked(useWorkflowService().saveWorkflowAs).mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          finishSave = () => {
            saved = true
            resolve(true)
          }
        }),
    )
    listCloudWorkflows.mockImplementation(async () =>
      listing([
        { id: 'wf-current', name: 'current' },
        { id: 'wf-saved', name: 'saved' },
        ...(saved ? [{ id: 'wf-scratch', name: 'Scratch' }] : []),
      ]),
    )

    const saving = selection.selectReference(
      { name: 'Scratch', tabPath: scratch.path },
      'blank:tab-a',
    )
    await waitFor(() => expect(finishSave).toBeTypeOf('function'))
    expect(selection.savingReferenceFor('blank:tab-a')).toBe(true)
    expect(selection.savingReferenceFor('thread:b')).toBe(false)

    expect(
      await selection.selectReference(
        { id: 'wf-saved', name: 'saved' },
        'thread:b',
      ),
    ).toEqual({ id: 'wf-saved', name: 'saved' })
    expect(selection.savingReferenceFor('blank:tab-a')).toBe(true)

    expect(
      await selection.selectReference(
        { name: 'Other', tabPath: otherScratch.path },
        'thread:b',
      ),
    ).toBeUndefined()
    expect(selection.savingReferenceFor('blank:tab-a')).toBe(true)

    selection.rekeySavingReference('blank:tab-a', 'thread:a')
    expect(selection.savingReferenceFor('blank:tab-a')).toBe(false)
    expect(selection.savingReferenceFor('thread:a')).toBe(true)

    finishSave()
    expect(await saving).toMatchObject({ id: 'wf-scratch' })
    expect(selection.savingReferenceFor('thread:a')).toBe(false)
  })
})

// FRONT-5476: the exact sidebar-path lookup is a Cloud endpoint. The
// Desktop/Local agent host serves only `/workflows` and `/workflows/{id}`, so
// that lookup answers 404 there and used to mark an open, bound chat target
// unavailable until the user switched tabs.
describe('restoring a chat target on Desktop/Local', () => {
  beforeEach(() => {
    localStorage.clear()
    distribution.isCloud = false
  })

  function openSaved(
    workflows: ReturnType<typeof useWorkflowStore>,
    path = 'workflows/saved.json',
  ) {
    const saved = createMockLoadedWorkflow({
      path,
      filename: 'saved',
      isTemporary: false,
    })
    saved.load = vi.fn(async () => saved)
    workflows.attachWorkflow(saved)
    workflows.openWorkflowsInBackground({ right: [saved.path] })
    return saved
  }

  it('returns to the tab bound to the chat without the Cloud-only path lookup', async () => {
    const {
      selection,
      workflows,
      bindings,
      panel,
      getWorkflowSidebarFile,
      warnRestoreFailed,
    } = setup()
    const saved = openSaved(workflows)
    bindings.bind('wf-saved', saved.path)
    getWorkflowSidebarFile.mockRejectedValue(
      new AgentApiError('Not Found', 404, undefined),
    )

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: 'wf-saved',
    })

    expect(getWorkflowSidebarFile).not.toHaveBeenCalled()
    expect(workflows.activeWorkflow?.path).toBe(saved.path)
    expect(panel.selectedWorkflow?.path).toBe(saved.path)
    expect(panel.targetUnavailable).toBe(false)
    expect(trackAgentTargetUnavailable).not.toHaveBeenCalled()
    expect(warnRestoreFailed).not.toHaveBeenCalled()
  })

  it.for([
    {
      loadedId: 'graph-a',
      committedWorkflowId: 'wf-saved',
      selectedPath: 'workflows/saved.json',
      unavailable: false,
      boundId: 'wf-saved',
    },
    {
      loadedId: 'graph-b',
      committedWorkflowId: null,
      selectedPath: null,
      unavailable: true,
      boundId: undefined,
    },
  ])(
    'checks the document a closed bound tab loads before binding it (loads $loadedId)',
    async ({
      loadedId,
      committedWorkflowId,
      selectedPath,
      unavailable,
      boundId,
    }) => {
      localStorage.setItem(
        StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
        JSON.stringify({
          'wf-saved': {
            tabPath: 'workflows/saved.json',
            graphId: 'graph-a',
            confirmedAt: Date.now(),
          },
        }),
      )
      const { selection, workflows, bindings, panel, getWorkflowSidebarFile } =
        setup()
      const saved = createMockLoadedWorkflow({
        path: 'workflows/saved.json',
        filename: 'saved',
        isTemporary: false,
      })
      saved.load = vi.fn(async () => {
        saved.activeState = { ...saved.activeState, id: loadedId }
        return saved
      })
      workflows.attachWorkflow(saved)

      expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
        ready: true,
        committedWorkflowId,
      })

      expect(getWorkflowSidebarFile).not.toHaveBeenCalled()
      expect(panel.selectedWorkflow?.path ?? null).toBe(selectedPath)
      expect(panel.targetUnavailable).toBe(unavailable)
      expect(bindings.workflowIdFor(saved.path)).toBe(boundId)
    },
  )

  const savedPath = 'workflows/saved.json'
  const listed = listing([{ id: 'wf-saved', name: 'saved' }])
  const matching = {
    id: 'graph-a',
    committed: 'wf-saved',
    openPath: savedPath,
    closedPath: undefined,
  }
  const replacement = {
    id: 'graph-b',
    committed: null,
    openPath: undefined,
    closedPath: savedPath,
  }
  it.for([
    { ...matching, kind: 'saved', version: 1, rows: listed },
    { ...replacement, kind: 'saved', version: 1, rows: listed },
    { ...matching, kind: 'copy', version: 1, rows: listed },
    { ...replacement, kind: 'copy', version: 1, rows: listed },
    { ...matching, kind: 'draft', version: 0, rows: listing([]) },
    { ...replacement, kind: 'draft', version: 0, rows: listing([]) },
  ])(
    'verifies an unloaded $kind background tab on restore and close (loads $id)',
    async (
      { kind, version, rows, id, committed, openPath, closedPath },
      { onTestFinished },
    ) => {
      const path = savedPath
      const key = StorageKeys.agentWorkflowTabBindings(getAccountStorageScope())
      const record = {
        tabPath: path,
        graphId: 'graph-a',
        ...(kind === 'copy' && {
          followsSaveAs: true,
          saveAsSource: {
            tabPath: 'workflows/source.json',
            graphId: 'graph-source',
          },
        }),
      }
      localStorage.setItem(
        key,
        JSON.stringify({ 'wf-saved': { ...record, confirmedAt: Date.now() } }),
      )
      const {
        selection,
        workflows,
        bindings,
        panel,
        cloudRows,
        listCloudWorkflows,
      } = setup()
      cloudRows.set('wf-saved', version)
      listCloudWorkflows.mockResolvedValue(rows)
      const saved = new ComfyWorkflow({ path, modified: 1, size: 1 })
      workflows.attachWorkflow(saved)
      workflows.openWorkflowsInBackground({ right: [path] })
      await nextTick()
      expect(saved.isLoaded).toBe(false)
      const read = vi
        .spyOn(api, 'getUserData')
        .mockResolvedValue(new Response(JSON.stringify({ ...blankGraph, id })))
      onTestFinished(() => {
        read.mockRestore()
      })
      const result = await selection.restoreTarget('wf-saved', () => true)
      expect(result.committedWorkflowId).toBe(committed)
      expect(panel.targetUnavailable).toBe(committed === null)
      expect(bindings.tabPathFor('wf-saved')).toBe(openPath)
      await workflows.closeWorkflow(saved)
      await nextTick()
      expect(bindings.tabPathFor('wf-saved')).toBe(closedPath)
    },
  )

  it('does not route an unbound chat to a same-named tab in another folder', async () => {
    const { selection, workflows, panel, current, getWorkflowSidebarFile } =
      setup()
    openSaved(workflows, 'workflows/other-folder/saved.json')
    getWorkflowSidebarFile.mockRejectedValue(
      new AgentApiError('Not Found', 404, undefined),
    )

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: null,
    })

    expect(workflows.activeWorkflow?.path).toBe(current.path)
    expect(panel.selectedWorkflow).toBeNull()
    expect(panel.targetUnavailable).toBe(true)
  })

  it('still checks the exact path on Cloud for a bound tab', async () => {
    distribution.isCloud = true
    const { selection, workflows, bindings, getWorkflowSidebarFile } = setup()
    const saved = openSaved(workflows)
    bindings.bind('wf-saved', saved.path)

    expect(await selection.restoreTarget('wf-saved', () => true)).toEqual({
      ready: true,
      committedWorkflowId: 'wf-saved',
    })

    expect(getWorkflowSidebarFile).toHaveBeenCalledWith('wf-saved')
  })
})
