import { zeroUuid } from '@comfyorg/graph-model/uuid'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, nextTick, toRaw } from 'vue'

import { LGraph } from '@/lib/litegraph/src/LGraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  setStorageAccountSubject,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { useWorkflowDraftStoreV2 } from '@/platform/workflow/persistence/stores/workflowDraftStoreV2'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { api } from '@/scripts/api'
import { ChangeTracker } from '@/scripts/changeTracker'
import { blankGraph } from '@/scripts/defaultGraph'

import { useAgentWorkflowTabBindingStore } from './agentWorkflowTabBindingStore'

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

const LEGACY_KEY = 'Comfy.Agent.WorkflowTabBindings'
const UNSCOPED_STORAGE_KEY = 'Comfy.Agent.WorkflowTabBindings.v2'
const STORAGE_KEY = StorageKeys.agentWorkflowTabBindings('personal')
const DEFAULT_PATH = 'workflows/Unsaved Workflow.json'
const SUFFIXED_PATH = 'workflows/Unsaved Workflow (2).json'
const DRAFT_GRAPH_ID = '3d4d7f1e-3c8b-4a0a-9a3c-1d2e3f4a5b6c'
const OTHER_GRAPH_ID = '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d'
const DAY_MS = 24 * 60 * 60 * 1000

interface PersistedBinding {
  tabPath: string
  graphId: string | null
  confirmedAt: number
}

function seedBindings(records: Record<string, PersistedBinding>): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records))
}

function storedBindings(): unknown {
  return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
}

function graphWithId(id: string): LGraph {
  const graph = new LGraph()
  graph.id = id
  return graph
}

describe('agentWorkflowTabBindingStore', () => {
  beforeEach(() => {
    localStorage.clear()
    sessionStorage.clear()
  })

  it.for(['before', 'after'])(
    'reconnects a restored draft when bindings initialize %s tab restoration',
    async (timing) => {
      const path = 'workflows/Agent draft.json'
      seedBindings({
        'wf-minted': {
          tabPath: path,
          graphId: DRAFT_GRAPH_ID,
          confirmedAt: Date.now(),
        },
      })
      const workflows = useWorkflowStore()
      if (timing === 'before') useAgentWorkflowTabBindingStore()
      const restored = workflows.createTemporary('Agent draft.json', {
        ...blankGraph,
        id: DRAFT_GRAPH_ID,
      })
      workflows.openWorkflowsInBackground({ right: [restored.path] })
      const bindings = useAgentWorkflowTabBindingStore()
      await nextTick()

      expect(bindings.tabPathFor('wf-minted')).toBe(restored.path)
      expect(bindings.matchesWorkflow('wf-minted', restored)).toBe(true)

      await workflows.closeWorkflow(restored)
      const replacement = workflows.createTemporary('Agent draft.json')
      workflows.openWorkflowsInBackground({ right: [replacement.path] })
      await nextTick()

      expect(replacement.path).toBe(restored.path)
      expect(bindings.workflowIdFor(replacement.path)).toBeUndefined()
      expect(bindings.matchesWorkflow('wf-minted', replacement)).toBe(false)
    },
  )

  it("does not hand one Cloud account's binding to the next account on the browser", async () => {
    onTestFinished(() => setStorageAccountSubject(undefined))
    const binding = (tabPath: string, graphId: string) => ({
      tabPath,
      graphId,
      confirmedAt: Date.now(),
    })
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings('personal'),
      JSON.stringify({
        'wf-account-a': binding('workflows/A draft.json', DRAFT_GRAPH_ID),
      }),
    )
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings('account-b:personal'),
      JSON.stringify({
        'wf-account-b': binding('workflows/B draft.json', OTHER_GRAPH_ID),
      }),
    )
    setStorageAccountSubject('account-b')
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const inherited = workflows.createTemporary('A draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    const own = workflows.createTemporary('B draft.json', {
      ...blankGraph,
      id: OTHER_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [inherited.path, own.path] })
    await nextTick()

    expect(bindings.matchesWorkflow('wf-account-a', inherited)).toBe(false)
    expect(bindings.tabPathFor('wf-account-a')).toBeUndefined()
    expect(bindings.matchesWorkflow('wf-account-b', own)).toBe(true)
  })

  it('rebinds a mounted store when the account changes in the page', async () => {
    onTestFinished(() => setStorageAccountSubject(undefined))
    setStorageAccountSubject('account-a')
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const tab = workflows.createTemporary('A draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [tab.path] })
    await nextTick()
    bindings.bind('wf-account-a', tab.path)
    await nextTick()
    expect(bindings.matchesWorkflow('wf-account-a', tab)).toBe(true)

    setStorageAccountSubject('account-b')
    await nextTick()

    expect(bindings.tabPathFor('wf-account-a')).toBeUndefined()
    expect(bindings.matchesWorkflow('wf-account-a', tab)).toBe(false)

    setStorageAccountSubject('account-a')
    await nextTick()

    expect(bindings.tabPathFor('wf-account-a')).toBe(tab.path)
  })

  it("does not keep the previous account's bindings when the next account's stored value is unreadable", async () => {
    onTestFinished(() => setStorageAccountSubject(undefined))
    setStorageAccountSubject('account-a')
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const tab = workflows.createTemporary('A draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [tab.path] })
    await nextTick()
    bindings.bind('wf-account-a', tab.path)
    await nextTick()
    const keyB = StorageKeys.agentWorkflowTabBindings('account-b:personal')
    localStorage.setItem(keyB, '{')

    setStorageAccountSubject('account-b')
    await nextTick()
    await nextTick()

    expect(bindings.tabPathFor('wf-account-a')).toBeUndefined()
    expect(bindings.matchesWorkflow('wf-account-a', tab)).toBe(false)
    expect(localStorage.getItem(keyB) ?? '').not.toContain('wf-account-a')
  })

  it("adopts the next account's bindings when its stored value is JSON null", async () => {
    onTestFinished(() => setStorageAccountSubject(undefined))
    setStorageAccountSubject('account-a')
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const tab = workflows.createTemporary('A draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [tab.path] })
    await nextTick()
    bindings.bind('wf-account-a', tab.path)
    await nextTick()
    const keyB = StorageKeys.agentWorkflowTabBindings('account-b:personal')
    localStorage.setItem(keyB, 'null')

    setStorageAccountSubject('account-b')
    await nextTick()

    expect(bindings.tabPathFor('wf-account-a')).toBeUndefined()
    bindings.bind('wf-account-b', tab.path)
    await nextTick()
    expect(bindings.matchesWorkflow('wf-account-b', tab)).toBe(true)
    expect(JSON.parse(localStorage.getItem(keyB) ?? 'null')).toMatchObject({
      'wf-account-b': { tabPath: tab.path, graphId: DRAFT_GRAPH_ID },
    })
  })

  it('resolves a binding by document identity, not by path', async () => {
    seedBindings({
      'wf-without-graph': {
        tabPath: 'workflows/unassigned.json',
        graphId: null,
        confirmedAt: Date.now(),
      },
      'wf-abandoned': {
        tabPath: DEFAULT_PATH,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const fresh = workflows.createTemporary()
    workflows.openWorkflowsInBackground({ right: [fresh.path] })
    await nextTick()

    expect(fresh.path).toBe(DEFAULT_PATH)
    expect(bindings.matchesWorkflow('wf-abandoned', fresh)).toBe(false)
    expect(bindings.tabPathFor('wf-abandoned')).toBeUndefined()
    expect(bindings.workflowIdFor(DEFAULT_PATH)).toBeUndefined()
    const abandonedGraph = new LGraph()
    abandonedGraph.id = DRAFT_GRAPH_ID
    expect(bindings.workflowIdForGraph(abandonedGraph)).toBeUndefined()

    await workflows.closeWorkflow(fresh)
    const restored = workflows.createTemporary('Unsaved Workflow.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [restored.path] })
    await nextTick()

    expect(restored.path).toBe(DEFAULT_PATH)
    expect(bindings.tabPathFor('wf-abandoned')).toBe(DEFAULT_PATH)
    expect(bindings.workflowIdFor(DEFAULT_PATH)).toBe('wf-abandoned')
    expect(bindings.workflowIdForGraph(abandonedGraph)).toBe('wf-abandoned')
    expect(bindings.matchesWorkflow('wf-abandoned', restored)).toBe(true)
  })

  it('resolves only the owning tab across null, duplicate, and legacy graph records', async () => {
    const nullPath = 'workflows/null-id.json'
    const visiblePath = 'workflows/visible.json'
    const legacyGraphId = 'legacy-visible-graph'
    seedBindings({
      'wf-null': {
        tabPath: nullPath,
        graphId: null,
        confirmedAt: Date.now(),
      },
      'wf-stale-duplicate': {
        tabPath: 'workflows/closed.json',
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
      'wf-visible': {
        tabPath: visiblePath,
        graphId: legacyGraphId,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const nullIdRecord = new ComfyWorkflow({
      path: nullPath,
      modified: 1,
      size: 1,
    })
    nullIdRecord.originalContent = JSON.stringify({
      ...blankGraph,
      id: OTHER_GRAPH_ID,
    })
    const visible = new ComfyWorkflow({
      path: visiblePath,
      modified: 1,
      size: 1,
    })
    visible.originalContent = JSON.stringify({
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    visible.legacyId = legacyGraphId
    const nullGraph = graphWithId(OTHER_GRAPH_ID)
    const visibleGraph = graphWithId(DRAFT_GRAPH_ID)
    nullIdRecord.adoptGraph(nullGraph)
    visible.adoptGraph(visibleGraph)
    workflows.attachWorkflow(nullIdRecord, 0)
    workflows.attachWorkflow(visible, 1)
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(bindings.workflowIdForGraph(nullGraph)).toBe('wf-null')
    expect(bindings.workflowIdForGraph(visibleGraph)).toBe('wf-visible')
    expect(bindings.workflowIdForGraph(new LGraph())).toBeUndefined()
  })

  it('uses a unique graph identity while its owning tab is still loading', async () => {
    const loadingPath = 'workflows/loading.json'
    seedBindings({
      'wf-active': {
        tabPath: 'workflows/active.json',
        graphId: OTHER_GRAPH_ID,
        confirmedAt: Date.now(),
      },
      'wf-loading': {
        tabPath: loadingPath,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const loading = new ComfyWorkflow({
      path: loadingPath,
      modified: 1,
      size: 1,
    })
    loading.originalContent = JSON.stringify({
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.attachWorkflow(loading, 0)
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(bindings.workflowIdForGraph(graphWithId(DRAFT_GRAPH_ID))).toBe(
      'wf-loading',
    )
  })

  it('does not replace an exact unbound owner with a duplicate-id binding', async () => {
    const boundPath = 'workflows/bound-duplicate.json'
    const unboundPath = 'workflows/unbound-owner.json'
    seedBindings({
      'wf-bound': {
        tabPath: boundPath,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const bound = new ComfyWorkflow({
      path: boundPath,
      modified: 1,
      size: 1,
    })
    bound.originalContent = JSON.stringify({
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    const unbound = new ComfyWorkflow({
      path: unboundPath,
      modified: 1,
      size: 1,
    })
    unbound.originalContent = JSON.stringify({
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    const exactGraph = graphWithId(DRAFT_GRAPH_ID)
    unbound.adoptGraph(exactGraph)
    workflows.attachWorkflow(bound, 0)
    workflows.attachWorkflow(unbound, 1)
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(bindings.workflowIdForGraph(exactGraph)).toBeUndefined()
    unbound.releaseGraph()
    expect(
      bindings.workflowIdForGraph(graphWithId(DRAFT_GRAPH_ID)),
    ).toBeUndefined()
  })

  it('does not treat an unrelated root as a legacy graph alias', async () => {
    const path = 'workflows/legacy.json'
    const legacyGraphId = 'legacy-graph-id'
    seedBindings({
      'wf-legacy': {
        tabPath: path,
        graphId: legacyGraphId,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const legacy = new ComfyWorkflow({ path, modified: 1, size: 1 })
    legacy.originalContent = JSON.stringify({
      ...blankGraph,
      id: legacyGraphId,
    })
    legacy.legacyId = legacyGraphId
    workflows.attachWorkflow(legacy, 0)
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(
      bindings.workflowIdForGraph(graphWithId('unrelated-root')),
    ).toBeUndefined()
    expect(bindings.workflowIdForGraph(graphWithId(legacyGraphId))).toBe(
      'wf-legacy',
    )
  })

  it('does not let an empty document id claim a restored draft binding', async () => {
    seedBindings({
      'wf-abandoned': {
        tabPath: DEFAULT_PATH,
        graphId: '',
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const impostor = workflows.createTemporary('Unsaved Workflow.json', {
      ...blankGraph,
      id: '',
    })
    workflows.openWorkflowsInBackground({ right: [impostor.path] })
    await nextTick()

    expect(bindings.tabPathFor('wf-abandoned')).toBeUndefined()
    expect(bindings.workflowIdFor(DEFAULT_PATH)).toBeUndefined()
    expect(bindings.matchesWorkflow('wf-abandoned', impostor)).toBe(false)
  })

  it('adopts two restored drafts that share a base name independently', async () => {
    seedBindings({
      'wf-first': {
        tabPath: DEFAULT_PATH,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
      'wf-second': {
        tabPath: SUFFIXED_PATH,
        graphId: OTHER_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const first = workflows.createTemporary('Unsaved Workflow.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    const second = workflows.createTemporary('Unsaved Workflow (2).json', {
      ...blankGraph,
      id: OTHER_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [first.path, second.path] })
    await nextTick()

    expect([first.path, second.path]).toEqual([DEFAULT_PATH, SUFFIXED_PATH])
    expect([
      bindings.tabPathFor('wf-first'),
      bindings.tabPathFor('wf-second'),
    ]).toEqual([DEFAULT_PATH, SUFFIXED_PATH])
    expect(bindings.matchesWorkflow('wf-first', first)).toBe(true)
    expect(bindings.matchesWorkflow('wf-second', second)).toBe(true)
  })

  it('refuses both bindings when a blank tab shifts a restored draft to a new suffix', async () => {
    seedBindings({
      'wf-first': {
        tabPath: DEFAULT_PATH,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
      'wf-second': {
        tabPath: SUFFIXED_PATH,
        graphId: OTHER_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const blank = workflows.createTemporary()
    const shifted = workflows.createTemporary('Unsaved Workflow.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [blank.path, shifted.path] })
    await nextTick()

    expect([blank.path, shifted.path]).toEqual([DEFAULT_PATH, SUFFIXED_PATH])
    expect([
      bindings.tabPathFor('wf-first'),
      bindings.tabPathFor('wf-second'),
    ]).toEqual([undefined, undefined])
    expect(bindings.matchesWorkflow('wf-first', blank)).toBe(false)
    expect(bindings.matchesWorkflow('wf-second', shifted)).toBe(false)

    await workflows.closeWorkflow(blank)
    await nextTick()

    expect([
      bindings.tabPathFor('wf-first'),
      bindings.tabPathFor('wf-second'),
    ]).toEqual([DEFAULT_PATH, undefined])
  })

  it('releases a closed temporary tab binding before its path is reused', async () => {
    const workflows = useWorkflowStore()
    const first = workflows.createTemporary()
    workflows.openWorkflowsInBackground({ right: [first.path] })
    const bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('wf-first', first.path)
    expect(bindings.matchesWorkflow('wf-first', first)).toBe(true)
    await workflows.closeWorkflow(first)
    const replacement = workflows.createTemporary()
    expect(replacement.path).toBe(first.path)
    expect(bindings.tabPathFor('wf-first')).toBeUndefined()
    expect(bindings.workflowIdFor(replacement.path)).toBeUndefined()
    expect(bindings.matchesWorkflow('wf-first', replacement)).toBe(false)
  })

  describe('a saved file whose tab closed', () => {
    const filePath = 'workflows/Portrait.json'

    async function closeBoundFile() {
      const workflows = useWorkflowStore()
      const bindings = useAgentWorkflowTabBindingStore()
      const file = savedTab(filePath, DRAFT_GRAPH_ID)
      workflows.attachWorkflow(file, 0)
      await nextTick()
      bindings.bind('wf-draft', filePath)
      await workflows.closeWorkflow(workflows.getWorkflowByPath(filePath)!)
      await nextTick()
      return { workflows, bindings }
    }

    function serveFile(graphId: string): void {
      vi.spyOn(api, 'getUserData').mockResolvedValue(
        new Response(JSON.stringify({ ...blankGraph, id: graphId })),
      )
    }

    it('is found for its chat while no tab claims to hold it', async () => {
      const { bindings } = await closeBoundFile()
      serveFile(DRAFT_GRAPH_ID)

      expect(bindings.tabPathFor('wf-draft')).toBeUndefined()
      expect(bindings.workflowIdFor(filePath)).toBeUndefined()
      expect(await bindings.closedFileFor('wf-draft')).toMatchObject({
        outcome: 'found',
        file: { path: filePath },
      })
    })

    it('is found after a reload', async () => {
      const { bindings } = await closeBoundFile()
      serveFile(DRAFT_GRAPH_ID)
      bindings.$dispose()
      const reloaded = useAgentWorkflowTabBindingStore()

      expect(reloaded.tabPathFor('wf-draft')).toBeUndefined()
      expect(await reloaded.closedFileFor('wf-draft')).toMatchObject({
        outcome: 'found',
        file: { path: filePath },
      })
    })

    it('is not found once another document was written over it', async () => {
      const { bindings } = await closeBoundFile()
      serveFile(OTHER_GRAPH_ID)

      expect(await bindings.closedFileFor('wf-draft')).toEqual({
        outcome: 'none',
      })
    })

    it('reports a read that failed apart from a file that is gone', async () => {
      const { bindings } = await closeBoundFile()
      const read = vi.spyOn(api, 'getUserData')

      read.mockResolvedValueOnce(new Response(null, { status: 503 }))
      expect(await bindings.closedFileFor('wf-draft')).toMatchObject({
        outcome: 'failed',
      })
      read.mockResolvedValueOnce(new Response(null, { status: 404 }))
      expect(await bindings.closedFileFor('wf-draft')).toEqual({
        outcome: 'none',
      })
    })

    it('is not found when the chat is bound again while its file is read', async () => {
      const { bindings } = await closeBoundFile()
      vi.spyOn(api, 'getUserData').mockImplementation(async () => {
        bindings.bind('wf-draft', 'workflows/Elsewhere.json')
        return new Response(
          JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID }),
        )
      })

      expect(await bindings.closedFileFor('wf-draft')).toEqual({
        outcome: 'none',
      })
    })

    it('is not read from user data when it belongs to a project', async () => {
      const { workflows, bindings } = await closeBoundFile()
      onTestFinished(clearProjectWorkflowMeta)
      setProjectWorkflowMeta(
        workflows.getWorkflowByPath(filePath)!.instanceId,
        { id: 'wf-project', projectId: 'project-1', latestVersion: 1 },
      )
      serveFile(DRAFT_GRAPH_ID)

      expect(await bindings.closedFileFor('wf-draft')).toEqual({
        outcome: 'none',
      })
      expect(api.getUserData).not.toHaveBeenCalled()
    })

    it('leaves its chat behind when the tab shows a draft of another document', async () => {
      const { workflows, bindings } = await closeBoundFile()
      const tab = savedTab(filePath, DRAFT_GRAPH_ID)
      const draft = { ...blankGraph, id: OTHER_GRAPH_ID }
      tab.changeTracker = new ChangeTracker(tab, draft)
      workflows.attachWorkflow(tab, 0)
      await nextTick()

      expect(tab.activeState?.id).toBe(OTHER_GRAPH_ID)
      expect(bindings.workflowIdFor(filePath)).toBeUndefined()
      expect(bindings.holdsRecordedDocument('wf-draft', tab)).toBe(false)
    })

    it('leaves its chat behind when another tab is renamed onto its path', async () => {
      const { workflows, bindings } = await closeBoundFile()
      const other = savedTab('workflows/Other.json', DRAFT_GRAPH_ID)
      workflows.attachWorkflow(other, 0)
      await nextTick()
      workflows.getWorkflowByPath(other.path)!.path = filePath
      await nextTick()

      expect(bindings.workflowIdFor(filePath)).toBeUndefined()
      expect(storedBindings()).not.toHaveProperty('wf-draft')
    })

    it('takes its chat back when it opens again', async () => {
      const { workflows, bindings } = await closeBoundFile()
      workflows.attachWorkflow(savedTab(filePath, DRAFT_GRAPH_ID), 0)
      await nextTick()

      expect(bindings.workflowIdFor(filePath)).toBe('wf-draft')
      expect(bindings.tabPathFor('wf-draft')).toBe(filePath)
    })

    it.for([OTHER_GRAPH_ID, '', zeroUuid])(
      'leaves its chat behind when the file that opens has the id "%s"',
      async (graphId) => {
        const { workflows, bindings } = await closeBoundFile()
        workflows.attachWorkflow(savedTab(filePath, graphId), 0)
        await nextTick()

        expect(bindings.workflowIdFor(filePath)).toBeUndefined()
        expect(bindings.tabPathFor('wf-draft')).toBeUndefined()
      },
    )
  })

  it('keeps in-session binds for saved drafts that share a default name', async () => {
    const workflows = useWorkflowStore()
    const first = workflows.createTemporary()
    const second = workflows.createTemporary('Unsaved Workflow (2).json')
    const third = workflows.createTemporary('Unsaved Workflow (3).json')
    workflows.openWorkflowsInBackground({
      right: [first.path, second.path, third.path],
    })
    first.size = 1
    second.size = 1
    third.size = 1
    const bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('wf-1', first.path)
    bindings.bind('wf-2', second.path)
    bindings.bind('wf-3', third.path)
    await nextTick()

    expect([
      bindings.tabPathFor('wf-1'),
      bindings.tabPathFor('wf-2'),
      bindings.tabPathFor('wf-3'),
    ]).toEqual([first.path, second.path, third.path])
    expect(bindings.matchesWorkflow('wf-1', first)).toBe(true)
    expect(bindings.matchesWorkflow('wf-2', second)).toBe(true)
    expect(bindings.matchesWorkflow('wf-3', third)).toBe(true)
  })

  it('moves the binding with its draft when Save As renames the tab', async () => {
    const savedPath = 'workflows/Saved by user.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const draft = workflows.createTemporary('Unsaved Workflow.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [draft.path] })
    await nextTick()
    bindings.bind('wf-draft', draft.path)
    await nextTick()

    await workflows.renameWorkflow(
      workflows.getWorkflowByPath(draft.path)!,
      savedPath,
    )
    await nextTick()

    expect(bindings.tabPathFor('wf-draft')).toBe(savedPath)
    expect(bindings.workflowIdFor(savedPath)).toBe('wf-draft')
    expect(bindings.workflowIdFor(DEFAULT_PATH)).toBeUndefined()
    expect(storedBindings()).toMatchObject({
      'wf-draft': { tabPath: savedPath, graphId: DRAFT_GRAPH_ID },
    })

    bindings.$dispose()
    const reloaded = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(reloaded.tabPathFor('wf-draft')).toBe(savedPath)
    expect(reloaded.matchesWorkflow('wf-draft', draft)).toBe(true)

    await workflows.closeWorkflow(workflows.getWorkflowByPath(savedPath)!)
    await nextTick()

    expect(storedBindings()).not.toHaveProperty('wf-draft')
  })

  async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await Promise.resolve()
    await nextTick()
  }

  function savedTab(path: string, graphId: string): ComfyWorkflow {
    const tab = new ComfyWorkflow({ path, modified: 1, size: 1 })
    tab.originalContent = JSON.stringify({ ...blankGraph, id: graphId })
    return tab
  }

  it('moves the chat to the copy when Save As forks a saved workflow', async () => {
    const sourcePath = 'workflows/Agent auto name.json'
    const copyPath = 'workflows/My name.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const source = savedTab(sourcePath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    bindings.bind('wf-source', sourcePath)

    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()

    expect(bindings.tabPathFor('wf-source')).toBe(copyPath)
    expect(bindings.workflowIdFor(copyPath)).toBe('wf-source')
    expect(bindings.workflowIdFor(sourcePath)).toBeUndefined()
    expect(bindings.followsSaveAs('wf-source')).toBe(true)
    expect(bindings.documentWorkflowIdFor(sourcePath)).toBe('wf-source')
    expect(bindings.documentWorkflowIdFor(copyPath)).toBeUndefined()
    expect(storedBindings()).toEqual({
      'wf-source': {
        tabPath: copyPath,
        graphId: OTHER_GRAPH_ID,
        confirmedAt: expect.any(Number),
        followsSaveAs: true,
        saveAsSource: { tabPath: sourcePath, graphId: DRAFT_GRAPH_ID },
      },
    })

    bindings.$dispose()
    const reloaded = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(reloaded.tabPathFor('wf-source', 'document')).toBe(sourcePath)
    expect(reloaded.tabPathFor('wf-source')).toBe(copyPath)
    expect(reloaded.matchesWorkflow('wf-source', copy)).toBe(true)
    expect(reloaded.followsSaveAs('wf-source')).toBe(true)

    reloaded.bind('wf-source', copyPath)
    await nextTick()

    expect(reloaded.followsSaveAs('wf-source')).toBe(true)
    expect(storedBindings()).toMatchObject({
      'wf-source': { tabPath: copyPath, followsSaveAs: true },
    })

    reloaded.bind('wf-copy', copyPath)
    await nextTick()

    expect(reloaded.followsSaveAs('wf-source')).toBe(false)
    expect(storedBindings()).not.toHaveProperty('wf-source')
    expect(reloaded.workflowIdFor(copyPath)).toBe('wf-copy')
  })

  it('gives the copy and the original their own records once the original takes another chat', async () => {
    const sourcePath = 'workflows/Original.json'
    const copyPath = 'workflows/Original copy.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const source = savedTab(sourcePath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    bindings.bind('wf-source', sourcePath)
    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()

    bindings.settleSaveAs('wf-source', 'wf-copy', 'chat-first')
    await nextTick()
    bindings.$dispose()
    const reloaded = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(reloaded.tabPathFor('wf-source')).toBe(sourcePath)
    expect(reloaded.followsSaveAs('wf-source')).toBe(false)
    expect(reloaded.tabPathFor('wf-copy')).toBe(copyPath)
    expect(reloaded.carriedChatFor('wf-copy')).toBe('chat-first')
  })

  it('routes the copy id to the Save As copy without moving the chat', async () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5065152296
    const sourcePath = 'workflows/Source.json'
    const copyPath = 'workflows/Source copy.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const source = savedTab(sourcePath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    bindings.bind('wf-source', sourcePath)
    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()

    expect(bindings.saveAsCopyTabFor('wf-copy')).toBeUndefined()
    bindings.routeSaveAsCopy(copy, 'wf-copy')
    bindings.routeSaveAsCopy(source, 'wf-elsewhere')
    await nextTick()

    expect(toRaw(bindings.saveAsCopyTabFor('wf-copy'))).toBe(copy)
    expect(bindings.saveAsCopyTabFor('wf-elsewhere')).toBeUndefined()
    expect(bindings.tabPathFor('wf-copy')).toBeUndefined()
    expect(bindings.workflowIdFor(copyPath)).toBe('wf-source')
    expect(bindings.followsSaveAs('wf-source')).toBe(true)
    expect(storedBindings()).toEqual({
      'wf-source': {
        tabPath: copyPath,
        graphId: OTHER_GRAPH_ID,
        confirmedAt: expect.any(Number),
        followsSaveAs: true,
        saveAsSource: { tabPath: sourcePath, graphId: DRAFT_GRAPH_ID },
        copyId: 'wf-copy',
      },
    })

    bindings.$dispose()
    const reloaded = useAgentWorkflowTabBindingStore()
    await nextTick()
    expect(toRaw(reloaded.saveAsCopyTabFor('wf-copy'))).toBe(copy)

    // Rebinding the same document keeps the route.
    reloaded.bind('wf-source', copyPath)
    await nextTick()
    expect(toRaw(reloaded.saveAsCopyTabFor('wf-copy'))).toBe(copy)
    expect(storedBindings()).toMatchObject({
      'wf-source': { copyId: 'wf-copy' },
    })

    copy.originalContent = JSON.stringify({
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    expect(reloaded.saveAsCopyTabFor('wf-copy')).toBeUndefined()

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5066093775
    // Rebinding the tab after its document changed must not carry the old
    // copy's route onto the replacement document.
    reloaded.bind('wf-source', copyPath)
    await nextTick()
    expect(reloaded.saveAsCopyTabFor('wf-copy')).toBeUndefined()
    expect(storedBindings()).toEqual({
      'wf-source': {
        tabPath: copyPath,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: expect.any(Number),
        followsSaveAs: true,
        saveAsSource: { tabPath: sourcePath, graphId: DRAFT_GRAPH_ID },
      },
    })

    reloaded.$dispose()
    const again = useAgentWorkflowTabBindingStore()
    await nextTick()
    expect(again.saveAsCopyTabFor('wf-copy')).toBeUndefined()
  })

  it('binds the routed copy id to the copy once a second Save As takes the chat', async () => {
    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26119#discussion_r5065152296
    const sourcePath = 'workflows/Source.json'
    const copyPath = 'workflows/Source copy.json'
    const secondPath = 'workflows/Source second.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const source = savedTab(sourcePath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    bindings.bind('wf-source', sourcePath)
    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    bindings.routeSaveAsCopy(copy, 'wf-copy')
    const second = savedTab(secondPath, '5c4b3a29-1807-4f6e-9d5c-4b3a29180716')
    workflows.attachWorkflow(second, 2)
    await nextTick()
    workflows.reportSavedAs(copy, second)
    await nextTick()

    expect(bindings.workflowIdFor(secondPath)).toBe('wf-source')
    expect(bindings.workflowIdFor(copyPath)).toBe('wf-copy')
    expect(bindings.tabPathFor('wf-copy')).toBe(copyPath)
    expect(bindings.saveAsCopyTabFor('wf-copy')).toBeUndefined()
    expect(storedBindings()).toEqual({
      'wf-source': {
        tabPath: secondPath,
        graphId: '5c4b3a29-1807-4f6e-9d5c-4b3a29180716',
        confirmedAt: expect.any(Number),
        followsSaveAs: true,
        saveAsSource: { tabPath: sourcePath, graphId: DRAFT_GRAPH_ID },
      },
      'wf-copy': {
        tabPath: copyPath,
        graphId: OTHER_GRAPH_ID,
        confirmedAt: expect.any(Number),
      },
    })

    // A different document at the copy's path shares only its label.
    bindings.$dispose()
    copy.originalContent = JSON.stringify({
      ...blankGraph,
      id: '0f1e2d3c-4b5a-4968-8776-655443322110',
    })
    const reloaded = useAgentWorkflowTabBindingStore()
    await nextTick()
    expect(reloaded.tabPathFor('wf-copy')).toBeUndefined()
    expect(reloaded.workflowIdFor(copyPath)).toBeUndefined()
    expect(reloaded.workflowIdFor(secondPath)).toBe('wf-source')
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5061645063
  it('forgets the Save As original once it closes, also after a reload', async () => {
    const sourcePath = 'workflows/Original.json'
    const copyPath = 'workflows/Original copy.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const source = savedTab(sourcePath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    bindings.bind('wf-source', sourcePath)
    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()

    bindings.$dispose()
    const reloaded = useAgentWorkflowTabBindingStore()
    await nextTick()
    expect(reloaded.tabPathFor('wf-source', 'document')).toBe(sourcePath)

    await workflows.closeWorkflow(workflows.getWorkflowByPath(sourcePath)!)
    await nextTick()

    expect(reloaded.tabPathFor('wf-source', 'document')).toBeUndefined()
    expect(reloaded.tabPathFor('wf-source')).toBe(copyPath)
    expect(storedBindings()).toMatchObject({
      'wf-source': { tabPath: copyPath, followsSaveAs: true },
    })
    expect(storedBindings()).not.toHaveProperty('wf-source.saveAsSource')
  })

  it('does not restore a Save As original whose tab now holds another document', async () => {
    const sourcePath = 'workflows/Original.json'
    const copyPath = 'workflows/Original copy.json'
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        'wf-source': {
          tabPath: copyPath,
          graphId: OTHER_GRAPH_ID,
          confirmedAt: Date.now(),
          followsSaveAs: true,
          saveAsSource: { tabPath: sourcePath, graphId: DRAFT_GRAPH_ID },
        },
      }),
    )
    const workflows = useWorkflowStore()
    workflows.attachWorkflow(
      savedTab(sourcePath, '0f1e2d3c-4b5a-4968-8776-655443322110'),
      0,
    )
    workflows.attachWorkflow(savedTab(copyPath, OTHER_GRAPH_ID), 1)
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()
    expect(bindings.tabPathFor('wf-source')).toBe(copyPath)
  })

  describe('a Save As original restored as an unread tab', () => {
    const sourcePath = 'workflows/Original.json'
    const copyPath = 'workflows/Original copy.json'
    const record = {
      tabPath: copyPath,
      graphId: OTHER_GRAPH_ID,
      confirmedAt: Date.now(),
      followsSaveAs: true,
      saveAsSource: { tabPath: sourcePath, graphId: DRAFT_GRAPH_ID },
    }

    function storedFile(graphId: string) {
      return vi
        .spyOn(api, 'getUserData')
        .mockImplementation(
          async () =>
            new Response(JSON.stringify({ ...blankGraph, id: graphId })),
        )
    }

    function restore() {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ 'wf-source': { ...record, confirmedAt: Date.now() } }),
      )
      const workflows = useWorkflowStore()
      const source = new ComfyWorkflow({
        path: sourcePath,
        modified: 1,
        size: 1,
      })
      workflows.attachWorkflow(source, 0)
      workflows.attachWorkflow(savedTab(copyPath, OTHER_GRAPH_ID), 1)
      const bindings = useAgentWorkflowTabBindingStore()
      return { workflows, source, bindings }
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5062697906
    it('reads its document without marking the tab loaded', async () => {
      const read = storedFile(DRAFT_GRAPH_ID)
      const loadSpy = vi.spyOn(ComfyWorkflow.prototype, 'load')
      const { source, bindings } = restore()

      await vi.waitFor(() =>
        expect(bindings.tabPathFor('wf-source', 'document')).toBe(sourcePath),
      )
      expect(read).toHaveBeenCalledWith(sourcePath)
      expect(loadSpy).not.toHaveBeenCalled()
      expect(source.isLoaded).toBe(false)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063003182
    it('does not take a file that replaced the original for it', async () => {
      let bodyRead: Promise<string> | undefined
      const read = vi.spyOn(api, 'getUserData').mockImplementation(async () => {
        const response = new Response(
          JSON.stringify({
            ...blankGraph,
            id: '0f1e2d3c-4b5a-4968-8776-655443322110',
          }),
        )
        const text = response.text.bind(response)
        response.text = () => (bodyRead = text())
        return response
      })
      const { source, bindings } = restore()

      await vi.waitFor(() => expect(bodyRead).toBeDefined())
      await bodyRead
      await settle()
      expect(read).toHaveBeenCalledTimes(1)
      expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()
      expect(source.isLoaded).toBe(false)
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063003193
    it.for([
      ['rejected', () => Promise.reject(new TypeError('Failed to fetch'))],
      ['answered 503', async () => new Response(null, { status: 503 })],
    ] as const)(
      'reads its document again after the first read %s',
      async ([, firstRead]) => {
        const read = vi
          .spyOn(api, 'getUserData')
          .mockImplementationOnce(firstRead)
          .mockImplementation(
            async () =>
              new Response(
                JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID }),
              ),
          )
        const { source, bindings } = restore()

        await vi.waitFor(
          () =>
            expect(bindings.tabPathFor('wf-source', 'document')).toBe(
              sourcePath,
            ),
          { timeout: 3000 },
        )
        expect(read).toHaveBeenCalledTimes(2)
        expect(source.isLoaded).toBe(false)
      },
    )

    it('does not read a missing file again', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const read = vi
        .spyOn(api, 'getUserData')
        .mockImplementation(async () => new Response(null, { status: 404 }))
      const { bindings } = restore()

      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
      await settle()
      await vi.advanceTimersByTimeAsync(10_000)
      await settle()
      expect(read).toHaveBeenCalledTimes(1)
      expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()
    })

    it('stops retrying a read that keeps failing', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      onTestFinished(() => {
        vi.useRealTimers()
      })
      const read = vi
        .spyOn(api, 'getUserData')
        .mockImplementation(async () => new Response(null, { status: 503 }))
      const { bindings } = restore()

      await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(1))
      await vi.advanceTimersByTimeAsync(60_000)
      await settle()
      expect(read).toHaveBeenCalledTimes(4)
      expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()
    })

    // Holds each read of the original's file open; other user data, such as
    // the bookmarks index, is absent.
    function workflowRead(
      path: string,
      finishReads: Array<(response: Response) => void>,
    ): Promise<Response> {
      if (!path.startsWith('workflows/Original'))
        return Promise.resolve(new Response(null, { status: 404 }))
      return new Promise((resolve) => finishReads.push(resolve))
    }

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063003196
    it('finds the original at its new path when it is renamed during the read', async () => {
      const renamedPath = 'workflows/Original renamed.json'
      const finishReads: Array<(response: Response) => void> = []
      const read = vi
        .spyOn(api, 'getUserData')
        .mockImplementation((path) => workflowRead(path, finishReads))
      vi.spyOn(api, 'moveUserData').mockImplementation(
        async () => new Response(JSON.stringify(renamedPath)),
      )
      const { workflows, bindings } = restore()
      await vi.waitFor(() => expect(finishReads).toHaveLength(1))

      await workflows.renameWorkflow(
        workflows.getWorkflowByPath(sourcePath)!,
        renamedPath,
      )
      await nextTick()
      expect(storedBindings()).toMatchObject({
        'wf-source': { saveAsSource: { tabPath: renamedPath } },
      })
      finishReads[0](
        new Response(JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID })),
      )
      await vi.waitFor(() => expect(finishReads).toHaveLength(2))
      expect(read).toHaveBeenCalledWith(renamedPath)
      expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()

      finishReads[1](
        new Response(JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID })),
      )
      await vi.waitFor(() =>
        expect(bindings.tabPathFor('wf-source', 'document')).toBe(renamedPath),
      )
    })

    it('does not take the renamed tab for the original when its new file is another document', async () => {
      const renamedPath = 'workflows/Original renamed.json'
      const finishReads: Array<(response: Response) => void> = []
      vi.spyOn(api, 'getUserData').mockImplementation((path) =>
        workflowRead(path, finishReads),
      )
      vi.spyOn(api, 'moveUserData').mockImplementation(
        async () => new Response(JSON.stringify(renamedPath)),
      )
      const { workflows, bindings } = restore()
      await vi.waitFor(() => expect(finishReads).toHaveLength(1))

      await workflows.renameWorkflow(
        workflows.getWorkflowByPath(sourcePath)!,
        renamedPath,
      )
      await nextTick()
      finishReads[0](
        new Response(JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID })),
      )
      await vi.waitFor(() => expect(finishReads).toHaveLength(2))
      finishReads[1](
        new Response(
          JSON.stringify({
            ...blankGraph,
            id: '0f1e2d3c-4b5a-4968-8776-655443322110',
          }),
        ),
      )
      await settle()
      expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5062679923
    it('forgets the original when it closes before its document is read', async () => {
      let finishRead = (_response: Response) => {}
      vi.spyOn(api, 'getUserData').mockImplementation(
        () => new Promise((resolve) => (finishRead = resolve)),
      )
      const { workflows, source, bindings } = restore()
      await nextTick()

      await workflows.closeWorkflow(source)
      await nextTick()
      finishRead(
        new Response(JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID })),
      )
      await nextTick()

      expect(storedBindings()).not.toHaveProperty('wf-source.saveAsSource')
      workflows.attachWorkflow(savedTab(sourcePath, DRAFT_GRAPH_ID), 0)
      await nextTick()
      expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()
    })

    // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5062679919
    it('stops standing for the original once it reloads another document', async () => {
      storedFile(DRAFT_GRAPH_ID)
      const { source, bindings } = restore()
      await vi.waitFor(() =>
        expect(bindings.tabPathFor('wf-source', 'document')).toBe(sourcePath),
      )

      source.originalContent = JSON.stringify({
        ...blankGraph,
        id: '0f1e2d3c-4b5a-4968-8776-655443322110',
      })
      await nextTick()

      expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()
      source.originalContent = JSON.stringify({
        ...blankGraph,
        id: DRAFT_GRAPH_ID,
      })
      await nextTick()
      expect(bindings.tabPathFor('wf-source', 'document')).toBe(sourcePath)
    })
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5062697912
  it('keeps its open Save As original when another tab closes its own', async () => {
    const sourcePath = 'workflows/Original.json'
    const copyPath = 'workflows/Original copy.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const source = savedTab(sourcePath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    bindings.bind('wf-source', sourcePath)
    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    expect(bindings.tabPathFor('wf-source', 'document')).toBe(sourcePath)

    const { saveAsSource: _closed, ...elsewhere } = (
      storedBindings() as Record<string, Record<string, unknown>>
    )['wf-source']
    const closedElsewhere = JSON.stringify({ 'wf-source': elsewhere })
    localStorage.setItem(STORAGE_KEY, closedElsewhere)
    storageEvent(STORAGE_KEY, closedElsewhere)
    await nextTick()

    expect(bindings.tabPathFor('wf-source', 'document')).toBe(sourcePath)
    expect(bindings.tabPathFor('wf-source')).toBe(copyPath)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26102#discussion_r5063003189
  it('does not take a retained original for its document once it loads another file', async () => {
    const sourcePath = 'workflows/Original.json'
    const copyPath = 'workflows/Original copy.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const source = savedTab(sourcePath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    bindings.bind('wf-source', sourcePath)
    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()

    const { saveAsSource: _closed, ...elsewhere } = (
      storedBindings() as Record<string, Record<string, unknown>>
    )['wf-source']
    const closedElsewhere = JSON.stringify({ 'wf-source': elsewhere })
    localStorage.setItem(STORAGE_KEY, closedElsewhere)
    storageEvent(STORAGE_KEY, closedElsewhere)
    await nextTick()
    expect(bindings.tabPathFor('wf-source', 'document')).toBe(sourcePath)

    workflows.getWorkflowByPath(sourcePath)!.originalContent = JSON.stringify({
      ...blankGraph,
      id: '0f1e2d3c-4b5a-4968-8776-655443322110',
    })
    await nextTick()

    expect(bindings.tabPathFor('wf-source', 'document')).toBeUndefined()
    expect(bindings.tabPathFor('wf-source')).toBe(copyPath)
  })

  it('leaves the chat in place when the source tab loaded another document', async () => {
    const sourcePath = 'workflows/Source.json'
    const copyPath = 'workflows/Source copy.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const source = savedTab(sourcePath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(source, 0)
    await nextTick()
    bindings.bind('wf-source', sourcePath)
    source.originalContent = JSON.stringify({
      ...blankGraph,
      id: '0f1e2d3c-4b5a-4968-8776-655443322110',
    })

    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 1)
    await nextTick()
    workflows.reportSavedAs(source, copy)
    await nextTick()

    expect(storedBindings()).toMatchObject({
      'wf-source': { tabPath: sourcePath, graphId: DRAFT_GRAPH_ID },
    })
    expect(bindings.followsSaveAs('wf-source')).toBe(false)
  })

  it('leaves the chat in place when Save As forks a tab that does not own it', async () => {
    const boundPath = 'workflows/Bound.json'
    const otherPath = 'workflows/Other.json'
    const copyPath = 'workflows/Other copy.json'
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    workflows.attachWorkflow(savedTab(boundPath, DRAFT_GRAPH_ID), 0)
    const other = savedTab(otherPath, DRAFT_GRAPH_ID)
    workflows.attachWorkflow(other, 1)
    await nextTick()
    bindings.bind('wf-bound', boundPath)

    const copy = savedTab(copyPath, OTHER_GRAPH_ID)
    workflows.attachWorkflow(copy, 2)
    await nextTick()
    workflows.reportSavedAs(other, copy)
    await nextTick()

    expect(bindings.tabPathFor('wf-bound')).toBe(boundPath)
    expect(bindings.workflowIdFor(copyPath)).toBeUndefined()
    expect(bindings.followsSaveAs('wf-bound')).toBe(false)
  })

  it('leaves a binding in place when a tab that does not own it is renamed', async () => {
    seedBindings({
      'wf-abandoned': {
        tabPath: DEFAULT_PATH,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const fresh = workflows.createTemporary()
    workflows.openWorkflowsInBackground({ right: [fresh.path] })
    await nextTick()
    expect(fresh.path).toBe(DEFAULT_PATH)

    await workflows.renameWorkflow(
      workflows.getWorkflowByPath(fresh.path)!,
      'workflows/Renamed.json',
    )
    await nextTick()

    expect(workflows.openWorkflows.map((tab) => tab.path)).toEqual([
      'workflows/Renamed.json',
    ])
    expect(bindings.workflowIdFor('workflows/Renamed.json')).toBeUndefined()
    expect(storedBindings()).toMatchObject({
      'wf-abandoned': { tabPath: DEFAULT_PATH, graphId: DRAFT_GRAPH_ID },
    })
  })

  it('does not let a newly saved unbound temporary tab inherit a stale binding with matching graph id at its destination path', async () => {
    const savedPath = 'workflows/Imported Flow.json'
    seedBindings({
      'wf-old': {
        tabPath: savedPath,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const imported = workflows.createTemporary('Unsaved Workflow.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [imported.path] })
    await nextTick()

    const liveImported = workflows.getWorkflowByPath(imported.path)!
    await workflows.renameWorkflow(liveImported, savedPath)
    liveImported.size = 1
    await nextTick()

    expect(bindings.workflowIdFor(savedPath)).toBeUndefined()
    expect(bindings.tabPathFor('wf-old')).toBeUndefined()
  })

  it('does not let a renamed unbound saved tab inherit a stale null-graphId binding at its destination path', async () => {
    const savedPath = 'workflows/Imported Flow.json'
    seedBindings({
      'wf-old': {
        tabPath: savedPath,
        graphId: null,
        confirmedAt: Date.now(),
      },
    })
    vi.spyOn(api, 'moveUserData').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ path: savedPath, size: 1, modified: Date.now() }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const saved = new ComfyWorkflow({
      path: 'workflows/Other.json',
      modified: 1,
      size: 1,
    })
    workflows.attachWorkflow(saved, 0)
    await nextTick()

    await workflows.renameWorkflow(
      workflows.getWorkflowByPath('workflows/Other.json')!,
      savedPath,
    )
    await nextTick()

    expect(bindings.workflowIdFor(savedPath)).toBeUndefined()
    expect(bindings.tabPathFor('wf-old')).toBeUndefined()
  })

  it('does not re-adopt a refused stale null-graphId binding when the overwritten file is closed and reopened', async () => {
    const savedPath = 'workflows/Imported Flow.json'
    seedBindings({
      'wf-old': {
        tabPath: savedPath,
        graphId: null,
        confirmedAt: Date.now(),
      },
    })
    vi.spyOn(api, 'moveUserData').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ path: savedPath, size: 1, modified: Date.now() }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    )
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const saved = new ComfyWorkflow({
      path: 'workflows/Other.json',
      modified: 1,
      size: 1,
    })
    workflows.attachWorkflow(saved, 0)
    await nextTick()

    await workflows.renameWorkflow(
      workflows.getWorkflowByPath('workflows/Other.json')!,
      savedPath,
    )
    await nextTick()
    expect(bindings.workflowIdFor(savedPath)).toBeUndefined()

    await workflows.closeWorkflow(workflows.getWorkflowByPath(savedPath)!)
    await nextTick()
    const reopened = new ComfyWorkflow({
      path: savedPath,
      modified: 2,
      size: 1,
    })
    workflows.attachWorkflow(reopened, 0)
    await nextTick()

    expect(bindings.workflowIdFor(savedPath)).toBeUndefined()
    expect(bindings.tabPathFor('wf-old')).toBeUndefined()
    expect(storedBindings()).not.toHaveProperty('wf-old')
  })

  it('invalidates computed matchesWorkflow when boundInstances changes without modifying tabByWorkflow', async () => {
    const path = 'workflows/Agent draft.json'
    seedBindings({
      'wf-draft': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const draft = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [draft.path] })

    const matches = computed(() => bindings.matchesWorkflow('wf-draft', draft))
    expect(matches.value).toBe(false)

    await nextTick()
    expect(matches.value).toBe(true)

    const liveDraft = workflows.getWorkflowByPath(path)!
    liveDraft.originalContent = JSON.stringify({
      ...blankGraph,
      id: OTHER_GRAPH_ID,
    })
    await workflows.renameWorkflow(liveDraft, 'workflows/Renamed.json')
    await nextTick()

    expect(bindings.matchesWorkflow('wf-draft', draft)).toBe(false)
    expect(matches.value).toBe(false)
  })

  it('moves two bound tabs that rename in the same tick along one path', async () => {
    const [first, second, third] = [
      'workflows/First.json',
      'workflows/Second.json',
      'workflows/Third.json',
    ]
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const tabA = workflows.createTemporary('First.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    const tabB = workflows.createTemporary('Second.json', {
      ...blankGraph,
      id: OTHER_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [tabA.path, tabB.path] })
    await nextTick()
    bindings.bind('wf-a', first)
    bindings.bind('wf-b', second)
    await nextTick()

    const reactiveA = workflows.getWorkflowByPath(first)!
    const reactiveB = workflows.getWorkflowByPath(second)!
    await Promise.all([
      workflows.renameWorkflow(reactiveB, third),
      workflows.renameWorkflow(reactiveA, second),
    ])
    await nextTick()

    expect(bindings.tabPathFor('wf-a')).toBe(second)
    expect(bindings.tabPathFor('wf-b')).toBe(third)
  })

  it('keeps the stored graph id when a renamed owner has no readable id', async () => {
    const path = 'workflows/Saved.json'
    seedBindings({
      'wf-saved': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    workflows.attachWorkflow(
      new ComfyWorkflow({ path, modified: 1, size: 1 }),
      0,
    )
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()
    expect(bindings.tabPathFor('wf-saved')).toBe(path)
    vi.spyOn(api, 'moveUserData').mockResolvedValue(
      new Response(JSON.stringify('workflows/Renamed.json'), { status: 200 }),
    )

    await workflows.renameWorkflow(
      workflows.getWorkflowByPath(path)!,
      'workflows/Renamed.json',
    )
    await nextTick()

    expect(bindings.tabPathFor('wf-saved')).toBe('workflows/Renamed.json')
    expect(storedBindings()).toMatchObject({
      'wf-saved': {
        tabPath: 'workflows/Renamed.json',
        graphId: DRAFT_GRAPH_ID,
      },
    })
  })

  function openUnreadTab(path: string) {
    const workflows = useWorkflowStore()
    workflows.provideChangeTracker(ChangeTracker)
    const bindings = useAgentWorkflowTabBindingStore()
    workflows.attachWorkflow(
      new ComfyWorkflow({ path, modified: 1, size: 1 }),
      0,
    )
    const tab = workflows.getWorkflowByPath(path)!
    const read = vi.spyOn(api, 'getUserData')
    onTestFinished(() => {
      read.mockRestore()
    })
    return { workflows, bindings, tab, read }
  }

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'keeps a draft reopened before first binding to %s across two restores and rename',
    async (id) => {
      const path = 'workflows/Drafted.json'
      useSettingStore().settingsById['Comfy.Workflow.Persist'] = {
        id: 'Comfy.Workflow.Persist',
        name: 'Persist workflow state',
        type: 'boolean',
        defaultValue: true,
      }
      useWorkflowDraftStoreV2().saveDraft(
        path,
        JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID }),
        { name: 'Drafted.json', isTemporary: false },
      )
      const { workflows, bindings, tab, read } = openUnreadTab(path)
      async function reopen(revision = 0) {
        read.mockResolvedValueOnce(
          new Response(JSON.stringify({ ...blankGraph, id, revision })),
        )
        await tab.load()
        await nextTick()
      }
      await reopen()
      expect(tab.activeState?.id).toBe(DRAFT_GRAPH_ID)
      expect(bindings.workflowIdFor(path)).toBeUndefined()
      bindings.bind('wf-saved', path)
      await nextTick()
      let current = bindings
      async function restoreBinding() {
        current.$dispose()
        tab.unload()
        await reopen()
        current = useAgentWorkflowTabBindingStore()
        expect(current.workflowIdFor(path)).toBe('wf-saved')
        expect(current.tabPathFor('wf-saved')).toBe(path)
      }
      await restoreBinding()
      await restoreBinding()
      const renamed = 'workflows/Renamed.json'
      vi.spyOn(api, 'moveUserData').mockResolvedValue(
        new Response(JSON.stringify(renamed)),
      )
      await workflows.renameWorkflow(tab, renamed)
      await nextTick()
      current.$dispose()
      tab.unload()
      await reopen()
      const restored = useAgentWorkflowTabBindingStore()
      expect(restored.workflowIdFor(renamed)).toBe('wf-saved')
      expect(restored.workflowIdFor(path)).toBeUndefined()
      tab.unload()
      await reopen(1)
      expect(restored.workflowIdFor(renamed)).toBeUndefined()
    },
  )

  it('waits for the matching draft before deciding who owns a legacy file', async () => {
    const path = 'workflows/Drafted.json'
    seedBindings({
      'wf-saved': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    useSettingStore().settingsById['Comfy.Workflow.Persist'] = {
      id: 'Comfy.Workflow.Persist',
      name: 'Persist workflow state',
      type: 'boolean',
      defaultValue: true,
    }
    useWorkflowDraftStoreV2().saveDraft(
      path,
      JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID }),
      { name: 'Drafted.json', isTemporary: false },
    )
    const { workflows, bindings, tab, read } = openUnreadTab(path)
    await nextTick()
    read.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...blankGraph, id: 'legacy-x' })),
    )
    await tab.load()
    await nextTick()
    expect(tab.activeState?.id).toBe(DRAFT_GRAPH_ID)
    expect(bindings.tabPathFor('wf-saved')).toBe(path)
    await workflows.closeWorkflow(tab)
    await nextTick()
    expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
  })

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'keeps the verified UUID across background rename and rebind of %s',
    async (id) => {
      const path = 'workflows/Portrait.json'
      const { workflows, bindings, tab, read } = openUnreadTab(path)
      async function load(revision: number) {
        read.mockResolvedValueOnce(
          Response.json({ ...blankGraph, id, revision }),
        )
        return tab.load()
      }
      const loaded = await load(0)
      loaded.changeTracker.reset({ ...blankGraph, id: DRAFT_GRAPH_ID })
      bindings.bind('wf-saved', path)
      await nextTick()
      tab.unload()
      await load(0)
      await nextTick()
      bindings.bind('wf-saved', path)
      await nextTick()
      expect.soft(storedBindings()).toMatchObject({
        'wf-saved': { graphId: DRAFT_GRAPH_ID },
      })
      const renamed = 'workflows/Renamed.json'
      vi.spyOn(api, 'moveUserData').mockResolvedValue(Response.json(renamed))
      await workflows.renameWorkflow(tab, renamed)
      await nextTick()
      expect.soft(storedBindings()).toMatchObject({
        'wf-saved': { graphId: DRAFT_GRAPH_ID, tabPath: renamed },
      })
      tab.unload()
      await load(1)
      await nextTick()
      expect(bindings.workflowIdFor(renamed)).toBeUndefined()
    },
  )

  it('follows a zero UUID bound before rotation through rename and reload', async () => {
    const path = 'workflows/Portrait.json'
    const { workflows, bindings, tab, read } = openUnreadTab(path)
    const file = { ...blankGraph, id: '00000000-0000-0000-0000-000000000000' }
    read.mockResolvedValueOnce(Response.json(file))
    const loaded = await tab.load()
    bindings.bind('wf-saved', path)
    await nextTick()
    loaded.changeTracker.reset({ ...blankGraph, id: DRAFT_GRAPH_ID })
    await nextTick()
    const renamed = 'workflows/Renamed.json'
    vi.spyOn(api, 'moveUserData').mockResolvedValue(Response.json(renamed))
    await workflows.renameWorkflow(tab, renamed)
    await nextTick()
    bindings.$dispose()
    tab.unload()
    read.mockResolvedValueOnce(Response.json(file))
    await tab.load()
    expect(useAgentWorkflowTabBindingStore().workflowIdFor(renamed)).toBe(
      'wf-saved',
    )
  })

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'accepts an edit made with the panel closed on the same %s file',
    async (id) => {
      const path = 'workflows/Portrait.json'
      useSettingStore().settingsById['Comfy.Workflow.Persist'] = {
        id: 'Comfy.Workflow.Persist',
        name: 'Persist workflow state',
        type: 'boolean',
        defaultValue: true,
      }
      const { bindings, tab, read } = openUnreadTab(path)
      const baseContent = JSON.stringify({ ...blankGraph, id })
      read.mockResolvedValueOnce(new Response(baseContent))
      const loaded = await tab.load()
      loaded.changeTracker.reset({ ...blankGraph, id: DRAFT_GRAPH_ID })
      bindings.bind('wf-saved', path)
      await nextTick()
      bindings.$dispose()
      tab.unload()
      useWorkflowDraftStoreV2().saveDraft(
        path,
        JSON.stringify({ ...blankGraph, id: OTHER_GRAPH_ID, revision: 2 }),
        { name: 'Portrait.json', isTemporary: false },
        { baseContent },
      )
      read.mockResolvedValueOnce(new Response(baseContent))
      await tab.load()
      expect(tab.activeState?.id).toBe(OTHER_GRAPH_ID)
      expect(useAgentWorkflowTabBindingStore().workflowIdFor(path)).toBe(
        'wf-saved',
      )
    },
  )

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'never promotes the background placeholder %s to a saved identity',
    async (id) => {
      const path = 'workflows/Portrait.json'
      const { workflows, bindings, tab, read } = openUnreadTab(path)
      async function load(revision: number) {
        read.mockResolvedValueOnce(
          new Response(JSON.stringify({ ...blankGraph, id, revision })),
        )
        return tab.load()
      }
      const loaded = await load(0)
      loaded.changeTracker.reset({ ...blankGraph, id: DRAFT_GRAPH_ID })
      bindings.bind('wf-saved', path)
      tab.unload()
      await load(0)
      await nextTick()
      const other = workflows.createTemporary('Other.json')
      workflows.openWorkflowsInBackground({ right: [other.path] })
      await nextTick()
      expect(storedBindings()).toMatchObject({
        'wf-saved': { graphId: DRAFT_GRAPH_ID },
      })
      tab.unload()
      await load(1)
      await nextTick()
      expect(bindings.documentWorkflowIdFor(path)).toBeUndefined()
      expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
    },
  )

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'restores %s in fresh stores and remembers the verified draft UUID',
    async (id) => {
      const path = 'workflows/Portrait.json'
      const file = JSON.stringify({ ...blankGraph, id, revision: 12 })
      const { bindings, tab, read } = openUnreadTab(path)
      async function load(runtime: string) {
        read.mockResolvedValueOnce(new Response(file))
        const loaded = await tab.load()
        loaded.changeTracker.reset({ ...blankGraph, id: runtime })
        await nextTick()
      }
      await load(DRAFT_GRAPH_ID)
      bindings.bind('wf-saved', path)
      await nextTick()
      bindings.$dispose()
      tab.unload()
      await load(OTHER_GRAPH_ID)
      const restored = useAgentWorkflowTabBindingStore()
      expect(restored.workflowIdFor(path)).toBe('wf-saved')
      await nextTick()
      expect(storedBindings()).toMatchObject({
        'wf-saved': { graphId: OTHER_GRAPH_ID },
      })
      expect(localStorage.getItem(STORAGE_KEY)).not.toContain('revision')
      restored.$dispose()
      tab.content = JSON.stringify({
        ...blankGraph,
        id: OTHER_GRAPH_ID,
        revision: 13,
      })
      tab.isModified = true
      expect(useAgentWorkflowTabBindingStore().workflowIdFor(path)).toBe(
        'wf-saved',
      )
    },
  )

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'keeps both lookups after the canvas re-identifies %s',
    async (id) => {
      const path = 'workflows/Portrait.json'
      const { bindings, tab, read } = openUnreadTab(path)
      read.mockResolvedValueOnce(
        new Response(JSON.stringify({ ...blankGraph, id })),
      )
      const loaded = await tab.load()
      loaded.changeTracker.reset({ ...blankGraph, id: DRAFT_GRAPH_ID })
      bindings.bind('wf-saved', path)
      await nextTick()
      expect(bindings.tabPathFor('wf-saved')).toBe(path)
      expect(bindings.workflowIdFor(path)).toBe('wf-saved')
    },
  )

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'recognizes unchanged %s across fresh trackers and rejects replacement content',
    async (id) => {
      const path = 'workflows/Portrait.json'
      const { bindings, tab, read } = openUnreadTab(path)
      async function reload(runtimeId: string, revision = 0) {
        tab.unload()
        read.mockResolvedValueOnce(
          new Response(JSON.stringify({ ...blankGraph, id, revision })),
        )
        const loaded = await tab.load()
        loaded.changeTracker.reset({ ...blankGraph, id: runtimeId, revision })
        await nextTick()
      }
      await reload(DRAFT_GRAPH_ID)
      bindings.bind('wf-saved', path)
      await reload(OTHER_GRAPH_ID)
      expect(bindings.tabPathFor('wf-saved')).toBe(path)
      expect(bindings.workflowIdFor(path)).toBe('wf-saved')
      await reload(OTHER_GRAPH_ID, 1)
      expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
      expect(bindings.workflowIdFor(path)).toBeUndefined()
      await reload(OTHER_GRAPH_ID)
      expect(bindings.workflowIdFor(path)).toBe('wf-saved')

      const renamed = 'workflows/Renamed.json'
      vi.spyOn(api, 'moveUserData').mockResolvedValue(
        new Response(JSON.stringify(renamed), { status: 200 }),
      )
      await useWorkflowStore().renameWorkflow(tab, renamed)
      await nextTick()
      await reload(OTHER_GRAPH_ID)
      expect(bindings.workflowIdFor(renamed)).toBe('wf-saved')
      expect(bindings.workflowIdFor(path)).toBeUndefined()
    },
  )

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'keeps the chat when a reloaded %s file is saved and reloaded again',
    async (id) => {
      const path = 'workflows/Portrait.json'
      const { bindings, tab, read } = openUnreadTab(path)
      async function reload(fileId: string, runtimeId: string) {
        tab.unload()
        read.mockResolvedValueOnce(
          new Response(JSON.stringify({ ...blankGraph, id: fileId })),
        )
        const loaded = await tab.load()
        loaded.changeTracker.reset({ ...blankGraph, id: runtimeId })
        await nextTick()
      }
      await reload(id, DRAFT_GRAPH_ID)
      bindings.bind('wf-saved', path)
      await reload(id, OTHER_GRAPH_ID)
      tab.originalContent = JSON.stringify({
        ...blankGraph,
        id: OTHER_GRAPH_ID,
      })
      await nextTick()
      await reload(OTHER_GRAPH_ID, OTHER_GRAPH_ID)
      expect(bindings.tabPathFor('wf-saved')).toBe(path)
      expect(bindings.workflowIdFor(path)).toBe('wf-saved')
    },
  )

  it.for(['legacy-x', '00000000-0000-0000-0000-000000000000'])(
    'keeps the saved %s identity when the same verified owner is rebound',
    async (id) => {
      const path = 'workflows/Portrait.json'
      const { bindings, tab, read } = openUnreadTab(path)
      async function reload(runtimeId: string) {
        tab.unload()
        read.mockResolvedValueOnce(
          new Response(JSON.stringify({ ...blankGraph, id })),
        )
        const loaded = await tab.load()
        loaded.changeTracker.reset({ ...blankGraph, id: runtimeId })
        await nextTick()
      }
      await reload(DRAFT_GRAPH_ID)
      bindings.bind('wf-saved', path)
      await reload(OTHER_GRAPH_ID)
      expect(storedBindings()).toMatchObject({
        'wf-saved': { legacyFingerprint: expect.any(String) },
      })
      bindings.bind('wf-saved', path)
      await nextTick()
      expect(storedBindings()).toMatchObject({
        'wf-saved': { legacyFingerprint: expect.any(String) },
      })
      await reload(DRAFT_GRAPH_ID)
      expect(bindings.workflowIdFor(path)).toBe('wf-saved')
    },
  )

  it('keeps the binding when a replacement closes before the watcher runs', async () => {
    const path = 'workflows/Portrait.json'
    const { workflows, bindings, tab } = openUnreadTab(path)
    tab.originalContent = JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID })
    bindings.bind('wf-saved', path)
    await nextTick()
    tab.originalContent = JSON.stringify({ ...blankGraph, id: OTHER_GRAPH_ID })
    await workflows.closeWorkflow(tab)
    await nextTick()
    expect(storedBindings()).toMatchObject({
      'wf-saved': { graphId: DRAFT_GRAPH_ID },
    })
  })

  it('requires a file id before persisting the tracker id as a save', async () => {
    const path = 'workflows/Portrait.json'
    const { bindings, tab, read } = openUnreadTab(path)
    read.mockResolvedValueOnce(
      new Response(JSON.stringify({ ...blankGraph, id: DRAFT_GRAPH_ID })),
    )
    const loaded = await tab.load()
    bindings.bind('wf-saved', path)
    await nextTick()
    loaded.changeTracker.reset({ ...blankGraph, id: OTHER_GRAPH_ID })
    tab.originalContent = JSON.stringify({ ...blankGraph, id: undefined })
    await nextTick()
    expect(storedBindings()).toMatchObject({
      'wf-saved': { graphId: DRAFT_GRAPH_ID },
    })
    tab.originalContent = JSON.stringify({ ...blankGraph, id: OTHER_GRAPH_ID })
    await nextTick()
    expect(storedBindings()).toMatchObject({
      'wf-saved': { graphId: OTHER_GRAPH_ID },
    })
  })

  it('reclaims a reloaded document before close', async () => {
    const path = 'workflows/Reloaded.json'
    const { workflows, bindings, tab, read } = openUnreadTab(path)
    async function load(id: string) {
      read.mockResolvedValueOnce(
        new Response(JSON.stringify({ ...blankGraph, id })),
      )
      await tab.load({ force: true })
      await nextTick()
    }
    await load(DRAFT_GRAPH_ID)
    bindings.bind('wf-saved', path)
    await load(OTHER_GRAPH_ID)
    workflows.attachWorkflow(
      savedTab('workflows/Other.json', OTHER_GRAPH_ID),
      1,
    )
    await nextTick()
    expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
    await load(DRAFT_GRAPH_ID)
    expect(bindings.tabPathFor('wf-saved')).toBe(path)
    await workflows.closeWorkflow(tab)
    await nextTick()
    expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
  })

  it('does not move a record when the renamed owner now holds another document', async () => {
    const path = 'workflows/Saved.json'
    seedBindings({
      'wf-saved': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    workflows.attachWorkflow(
      new ComfyWorkflow({ path, modified: 1, size: 1 }),
      0,
    )
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()
    expect(bindings.tabPathFor('wf-saved')).toBe(path)
    const tab = workflows.getWorkflowByPath(path)!
    tab.originalContent = JSON.stringify({ ...blankGraph, id: OTHER_GRAPH_ID })
    expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
    vi.spyOn(api, 'moveUserData').mockImplementation(
      async (_from, to) => new Response(JSON.stringify(to), { status: 200 }),
    )

    await workflows.renameWorkflow(tab, 'workflows/Renamed.json')
    await nextTick()

    expect(workflows.openWorkflows.map((open) => open.path)).toEqual([
      'workflows/Renamed.json',
    ])
    expect(bindings.workflowIdFor('workflows/Renamed.json')).toBeUndefined()
    expect(storedBindings()).toMatchObject({
      'wf-saved': { tabPath: path, graphId: DRAFT_GRAPH_ID },
    })

    await workflows.renameWorkflow(tab, path)
    await nextTick()

    expect(bindings.tabPathFor('wf-saved')).toBeUndefined()
  })

  it('prunes bindings not confirmed within the TTL at store creation', () => {
    seedBindings({
      'wf-expired': {
        tabPath: 'workflows/a.json',
        graphId: null,
        confirmedAt: Date.now() - 31 * DAY_MS,
      },
      'wf-kept': {
        tabPath: 'workflows/b.json',
        graphId: null,
        confirmedAt: Date.now() - 29 * DAY_MS,
      },
    })

    const bindings = useAgentWorkflowTabBindingStore()

    expect(bindings.tabPathFor('wf-expired')).toBeUndefined()
    expect(bindings.tabPathFor('wf-kept')).toBe('workflows/b.json')
  })

  it('lets a saved tab whose stored content is not JSON claim its binding', async () => {
    const path = 'workflows/saved.json'
    seedBindings({
      'wf-saved': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const saved = new ComfyWorkflow({ path, modified: 1, size: 1 })
    saved.originalContent = '{not json'
    workflows.attachWorkflow(saved, 0)

    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(bindings.tabPathFor('wf-saved')).toBe(path)
    expect(bindings.matchesWorkflow('wf-saved', saved)).toBe(true)
  })

  it('treats an empty id in saved content as missing identity', async () => {
    const path = 'workflows/saved.json'
    seedBindings({
      'wf-saved': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    const workflows = useWorkflowStore()
    const saved = new ComfyWorkflow({ path, modified: 1, size: 1 })
    saved.originalContent = JSON.stringify({ ...blankGraph, id: '' })
    workflows.attachWorkflow(saved, 0)

    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(bindings.tabPathFor('wf-saved')).toBe(path)
    expect(bindings.matchesWorkflow('wf-saved', saved)).toBe(true)
  })

  it('bind records the tab graph id and a fresh confirmedAt', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const workflows = useWorkflowStore()
    const tab = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [tab.path] })

    useAgentWorkflowTabBindingStore().bind('wf-1', tab.path)
    await nextTick()

    expect(storedBindings()).toEqual({
      'wf-1': {
        tabPath: tab.path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
  })

  it('re-stamps confirmedAt on a verified adoption', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const path = 'workflows/Agent draft.json'
    seedBindings({
      'wf-minted': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now() - 10 * DAY_MS,
      },
    })
    const workflows = useWorkflowStore()
    const restored = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [restored.path] })

    useAgentWorkflowTabBindingStore()
    await nextTick()

    expect(storedBindings()).toEqual({
      'wf-minted': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
  })

  it('unbindWorkflow drops only the named workflow, wherever it now sits', () => {
    const store = useAgentWorkflowTabBindingStore()
    store.bind('wf-1', 'workflows/a.json')
    store.bind('wf-2', 'workflows/b.json')

    store.bind('wf-3', 'workflows/a.json')
    store.unbindWorkflow('wf-1')

    expect(store.tabPathFor('wf-3')).toBe('workflows/a.json')
    expect(store.workflowIdFor('workflows/a.json')).toBe('wf-3')
    expect(store.tabPathFor('wf-2')).toBe('workflows/b.json')
    expect(store.tabPathFor('wf-1')).toBeUndefined()

    store.unbindWorkflow('wf-unknown')
    expect(store.tabPathFor('wf-3')).toBe('workflows/a.json')
  })

  it('persists a binding change made in the same flush as another write', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const path = 'workflows/Agent draft.json'
    const staleConfirmedAt = Date.now() - DAY_MS
    seedBindings({
      'wf-restored': {
        tabPath: path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: staleConfirmedAt,
      },
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()

    bindings.bind('wf-new', 'workflows/a.json')
    const restored = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [restored.path] })
    await nextTick()
    await nextTick()

    expect(storedBindings()).toMatchObject({
      'wf-new': { tabPath: 'workflows/a.json' },
      'wf-restored': { tabPath: path, confirmedAt: Date.now() },
    })
  })

  function storageEvent(key: string | null, newValue: string | null) {
    window.dispatchEvent(
      new StorageEvent('storage', { key, newValue, storageArea: localStorage }),
    )
  }

  it('applies the bindings in storage, not a stale event value, from another tab', async () => {
    const bindings = useAgentWorkflowTabBindingStore()
    await nextTick()
    const record = (tabPath: string) => ({
      tabPath,
      graphId: null,
      confirmedAt: Date.now(),
    })
    const older = JSON.stringify({ 'wf-other': record('workflows/old.json') })
    seedBindings({ 'wf-other': record('workflows/new.json') })

    storageEvent(STORAGE_KEY, older)
    await nextTick()

    expect(bindings.tabPathFor('wf-other')).toBe('workflows/new.json')
    expect(storedBindings()).toMatchObject({
      'wf-other': { tabPath: 'workflows/new.json' },
    })
  })

  it('drops its bindings when another tab clears storage', async () => {
    const bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('wf-1', 'workflows/a.json')
    await nextTick()

    localStorage.clear()
    storageEvent(null, null)
    await nextTick()

    expect(bindings.tabPathFor('wf-1')).toBeUndefined()
    expect(storedBindings()).not.toHaveProperty('wf-1')
  })

  it('re-adopts an open draft when another tab binds it again after a clear', async () => {
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const draft = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [draft.path] })
    await nextTick()
    bindings.bind('wf-draft', draft.path)
    await nextTick()

    localStorage.clear()
    storageEvent(null, null)
    await nextTick()
    expect(bindings.matchesWorkflow('wf-draft', draft)).toBe(false)

    seedBindings({
      'wf-draft': {
        tabPath: draft.path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    storageEvent(STORAGE_KEY, localStorage.getItem(STORAGE_KEY))
    await nextTick()

    expect(bindings.tabPathFor('wf-draft')).toBe(draft.path)
    expect(bindings.matchesWorkflow('wf-draft', draft)).toBe(true)
  })

  it('drops a draft owner when another tab rebinds its workflow to another document', async () => {
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const draft = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [draft.path] })
    await nextTick()
    bindings.bind('wf-draft', draft.path)
    await nextTick()

    seedBindings({
      'wf-draft': {
        tabPath: draft.path,
        graphId: OTHER_GRAPH_ID,
        confirmedAt: Date.now(),
      },
    })
    storageEvent(STORAGE_KEY, localStorage.getItem(STORAGE_KEY))
    await nextTick()

    expect(bindings.matchesWorkflow('wf-draft', draft)).toBe(false)
  })

  it('keeps an open draft bound past the TTL when this tab writes another binding', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const draft = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [draft.path] })
    await nextTick()
    bindings.bind('wf-draft', draft.path)
    await nextTick()

    vi.setSystemTime(Date.now() + 31 * DAY_MS)
    bindings.bind('wf-other', 'workflows/other.json')
    await nextTick()

    expect(bindings.matchesWorkflow('wf-draft', draft)).toBe(true)
  })

  it('keeps its bindings when another tab writes unreadable data', async () => {
    const bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('wf-1', 'workflows/a.json')
    await nextTick()

    localStorage.setItem(STORAGE_KEY, '{')
    storageEvent(STORAGE_KEY, '{')
    await nextTick()

    expect(bindings.tabPathFor('wf-1')).toBe('workflows/a.json')
  })

  it('keeps a verified open draft when another tab publishes its expired record', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const draft = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [draft.path] })
    await nextTick()
    bindings.bind('wf-draft', draft.path)
    await nextTick()
    const confirmedAt = Date.now()

    vi.setSystemTime(confirmedAt + 31 * DAY_MS)
    seedBindings({
      'wf-draft': { tabPath: draft.path, graphId: DRAFT_GRAPH_ID, confirmedAt },
      'wf-other': {
        tabPath: 'workflows/other.json',
        graphId: null,
        confirmedAt: Date.now(),
      },
    })
    storageEvent(STORAGE_KEY, localStorage.getItem(STORAGE_KEY))
    await nextTick()

    expect(bindings.matchesWorkflow('wf-draft', draft)).toBe(true)
    expect(bindings.tabPathFor('wf-other')).toBe('workflows/other.json')
  })

  it('keeps the later confirmation time when another tab publishes an expired record for a verified draft', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const draft = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [draft.path] })
    await nextTick()
    bindings.bind('wf-draft', draft.path)
    await nextTick()
    const theirConfirmedAt = Date.now() + DAY_MS

    vi.setSystemTime(theirConfirmedAt + 40 * DAY_MS)
    const seeded = {
      'wf-draft': {
        tabPath: draft.path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: theirConfirmedAt,
      },
    }
    seedBindings(seeded)
    storageEvent(STORAGE_KEY, localStorage.getItem(STORAGE_KEY))
    await nextTick()

    expect(bindings.matchesWorkflow('wf-draft', draft)).toBe(true)
    expect(storedBindings()).toEqual(seeded)
  })

  it('does not rewrite storage when adopting open drafts from another tab', async () => {
    const workflows = useWorkflowStore()
    const bindings = useAgentWorkflowTabBindingStore()
    const draft = workflows.createTemporary('Agent draft.json', {
      ...blankGraph,
      id: DRAFT_GRAPH_ID,
    })
    workflows.openWorkflowsInBackground({ right: [draft.path] })
    await nextTick()
    const seeded = {
      'wf-draft': {
        tabPath: draft.path,
        graphId: DRAFT_GRAPH_ID,
        confirmedAt: Date.now() - DAY_MS,
      },
    }
    seedBindings(seeded)
    storageEvent(STORAGE_KEY, localStorage.getItem(STORAGE_KEY))
    await nextTick()

    expect(bindings.matchesWorkflow('wf-draft', draft)).toBe(true)
    expect(storedBindings()).toEqual(seeded)
  })

  it('keeps its bindings when storage access throws during a storage event', async () => {
    const bindings = useAgentWorkflowTabBindingStore()
    bindings.bind('wf-1', 'workflows/a.json')
    await nextTick()

    const event = new StorageEvent('storage', {
      key: STORAGE_KEY,
      storageArea: localStorage,
    })
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError')
    })
    expect(() => window.dispatchEvent(event)).not.toThrow()
    vi.restoreAllMocks()
    await nextTick()

    expect(bindings.tabPathFor('wf-1')).toBe('workflows/a.json')
  })

  it('resolves both directions after a bind', () => {
    const store = useAgentWorkflowTabBindingStore()
    store.bind('wf-1', 'workflows/a.json')
    expect(store.tabPathFor('wf-1')).toBe('workflows/a.json')
    expect(store.workflowIdFor('workflows/a.json')).toBe('wf-1')
  })

  it('rebinding a workflow to a new tab releases the old tab', () => {
    const store = useAgentWorkflowTabBindingStore()
    store.bind('wf-1', 'workflows/a.json')
    store.bind('wf-1', 'workflows/b.json')
    expect(store.tabPathFor('wf-1')).toBe('workflows/b.json')
    expect(store.workflowIdFor('workflows/a.json')).toBeUndefined()
    expect(store.workflowIdFor('workflows/b.json')).toBe('wf-1')
  })

  it('binding another workflow to an occupied tab steals it', () => {
    const store = useAgentWorkflowTabBindingStore()
    store.bind('wf-1', 'workflows/a.json')
    store.bind('wf-2', 'workflows/a.json')
    expect(store.workflowIdFor('workflows/a.json')).toBe('wf-2')
    expect(store.tabPathFor('wf-1')).toBeUndefined()
    expect(store.tabPathFor('wf-2')).toBe('workflows/a.json')
  })

  it('T-18 / PM-664 / FE-1290 keeps sidebar context bound to the active workflow across reload', async () => {
    useAgentWorkflowTabBindingStore().bind('wf-1', 'workflows/a.json')
    await nextTick()
    useAgentWorkflowTabBindingStore().$dispose()

    const reloaded = useAgentWorkflowTabBindingStore()

    expect(reloaded.tabPathFor('wf-1')).toBe('workflows/a.json')
    expect(reloaded.workflowIdFor('workflows/a.json')).toBe('wf-1')
  })

  it('ignores legacy unscoped bindings', () => {
    localStorage.setItem(
      LEGACY_KEY,
      JSON.stringify({ 'wf-other-account': 'workflows/private.json' }),
    )
    localStorage.setItem(
      UNSCOPED_STORAGE_KEY,
      JSON.stringify({
        'wf-v2-other-account': {
          tabPath: 'workflows/private-v2.json',
          graphId: null,
          confirmedAt: Date.now(),
        },
      }),
    )

    const store = useAgentWorkflowTabBindingStore()

    expect(store.tabPathFor('wf-other-account')).toBeUndefined()
    expect(store.tabPathFor('wf-v2-other-account')).toBeUndefined()
    expect(localStorage.getItem(LEGACY_KEY)).toBeNull()
    expect(localStorage.getItem(UNSCOPED_STORAGE_KEY)).toBeNull()
  })

  it('restores bindings only from the active team workspace', () => {
    sessionStorage.setItem(
      'Comfy.Workspace.Current',
      JSON.stringify({ type: 'team', id: 'workspace-b' }),
    )
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings('workspace-a'),
      JSON.stringify({
        'wf-a': {
          tabPath: 'workflows/a.json',
          graphId: null,
          confirmedAt: Date.now(),
        },
      }),
    )
    localStorage.setItem(
      StorageKeys.agentWorkflowTabBindings('workspace-b'),
      JSON.stringify({
        'wf-b': {
          tabPath: 'workflows/b.json',
          graphId: null,
          confirmedAt: Date.now(),
        },
      }),
    )

    const store = useAgentWorkflowTabBindingStore()

    expect(store.tabPathFor('wf-a')).toBeUndefined()
    expect(store.tabPathFor('wf-b')).toBe('workflows/b.json')
    expect(
      localStorage.getItem(StorageKeys.agentWorkflowTabBindings('workspace-a')),
    ).not.toBeNull()
  })

  it('does not resolve prototype-inherited names as bindings', () => {
    const store = useAgentWorkflowTabBindingStore()
    expect(store.tabPathFor('constructor')).toBeUndefined()
    expect(store.workflowIdFor('workflows/missing.json')).toBeUndefined()
  })
})
