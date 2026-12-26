import { useEventListener } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, shallowReactive, toRaw, watch } from 'vue'

import { safeLocalStorage } from '@/base/storage/safeStorage'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import {
  lenientJsonSerializer,
  useSafeLocalStorage,
} from '@/platform/storage/useSafeStorage'
import { areWorkflowIdsEquivalent } from '@/platform/workflow/core/utils/workflowId'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { WorkflowSavedAsEvent } from '@/platform/workflow/management/stores/workflowStoreTypes'
import { clearLegacyAgentStorage } from '@/platform/workflow/persistence/base/storageIO'
import {
  getAccountStorageScope,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'

const BINDING_TTL_MS = 30 * 24 * 60 * 60 * 1000

interface PersistedBinding {
  tabPath: string
  graphId: string | null
  confirmedAt: number
  followsSaveAs?: true
  /** The original a Save As copy came from, so a reload can find it again. */
  saveAsSource?: SaveAsSource
}

interface SaveAsSource {
  tabPath: string
  graphId: string | null
}

type PersistedBindings = Record<string, PersistedBinding>

interface OpenTab {
  tab: ComfyWorkflow
  path: string
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0
}

function isSaveAsSource(value: unknown): value is SaveAsSource {
  if (typeof value !== 'object' || value === null) return false
  const { tabPath, graphId } = value as Record<string, unknown>
  return (
    isNonEmptyString(tabPath) && (graphId === null || isNonEmptyString(graphId))
  )
}

function isPersistedBinding(value: unknown): value is PersistedBinding {
  if (typeof value !== 'object' || value === null) return false
  const { tabPath, graphId, confirmedAt, followsSaveAs, saveAsSource } =
    value as Record<string, unknown>
  return (
    typeof tabPath === 'string' &&
    (graphId === null || isNonEmptyString(graphId)) &&
    typeof confirmedAt === 'number' &&
    (followsSaveAs === undefined || followsSaveAs === true) &&
    (saveAsSource === undefined ||
      (followsSaveAs === true && isSaveAsSource(saveAsSource)))
  )
}

function liveBindings(
  bindings: Record<string, unknown>,
  now: number,
): PersistedBindings {
  return Object.fromEntries(
    Object.entries(bindings).filter(
      (entry): entry is [string, PersistedBinding] =>
        isPersistedBinding(entry[1]) &&
        entry[1].confirmedAt + BINDING_TTL_MS >= now,
    ),
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStoredBindings(
  storage: Storage,
  key: string,
): string | null | undefined {
  try {
    return storage.getItem(key)
  } catch {
    return undefined
  }
}

function parseBindings(
  serialized: string | null | undefined,
): Record<string, unknown> | undefined {
  if (serialized === undefined) return undefined
  if (serialized === null) return {}
  try {
    const parsed: unknown = JSON.parse(serialized)
    return isRecord(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

function graphIdOf(tab: ComfyWorkflow): string | undefined {
  const activeId = tab.activeState?.id
  if (activeId !== undefined) return activeId
  if (typeof tab.originalContent !== 'string') return undefined
  try {
    const parsed: unknown = JSON.parse(tab.originalContent)
    return typeof parsed === 'object' &&
      parsed !== null &&
      'id' in parsed &&
      isNonEmptyString(parsed.id)
      ? parsed.id
      : undefined
  } catch {
    return undefined
  }
}

export const useAgentWorkflowTabBindingStore = defineStore(
  'agentWorkflowTabBinding',
  () => {
    clearLegacyAgentStorage()
    const storageKeyRef = computed(() =>
      StorageKeys.agentWorkflowTabBindings(getAccountStorageScope()),
    )
    const bindingsStorage = safeLocalStorage.asStorage()
    const tabByWorkflow = useSafeLocalStorage<PersistedBindings>(
      storageKeyRef,
      {},
      {
        listenToStorageChanges: false,
        serializer: lenientJsonSerializer<PersistedBindings>({}, isRecord),
      },
    )
    tabByWorkflow.value = liveBindings(tabByWorkflow.value, Date.now())
    const workflows = useWorkflowStore()
    const boundInstances = shallowReactive(new Map<string, ComfyWorkflow>())
    // Chat ownership moves to the copy. Document ownership stays with the
    // original instance, even if it is renamed before the index catches up.
    const saveAsSources = shallowReactive(new Map<string, ComfyWorkflow>())
    const refusedInstances = shallowReactive(new Map<string, ComfyWorkflow>())

    watch(storageKeyRef, () => {
      saveAsSources.clear()
      boundInstances.clear()
      refusedInstances.clear()
      tabByWorkflow.value = liveBindings(tabByWorkflow.value, Date.now())
      workflows.openWorkflows
        .map((tab) => ({ tab, path: tab.path }))
        .forEach((open) => adoptOpenTab(open, false))
      workflows.openWorkflows.forEach(restoreSaveAsSource)
    })

    function isStorageEventForBindings(event: StorageEvent): boolean {
      return (
        event.storageArea === bindingsStorage &&
        (event.key === null || event.key === storageKeyRef.value)
      )
    }

    function nextBindingsFrom(
      stored: Record<string, unknown>,
    ): PersistedBindings {
      const now = Date.now()
      const next = liveBindings(stored, now)
      for (const [workflowId, current] of Object.entries(tabByWorkflow.value)) {
        if (Object.hasOwn(next, workflowId) || !boundInstances.has(workflowId))
          continue
        const incoming = stored[workflowId]
        if (
          isPersistedBinding(incoming) &&
          incoming.tabPath === current.tabPath &&
          incoming.graphId === current.graphId
        )
          next[workflowId] = {
            ...incoming,
            confirmedAt: Math.max(incoming.confirmedAt, current.confirmedAt),
          }
      }
      return next
    }

    function dropChangedOwners(next: PersistedBindings): void {
      for (const [workflowId, current] of Object.entries(tabByWorkflow.value)) {
        const incoming = Object.hasOwn(next, workflowId)
          ? next[workflowId]
          : undefined
        if (
          incoming?.tabPath === current.tabPath &&
          incoming.graphId === current.graphId
        )
          continue
        boundInstances.delete(workflowId)
        refusedInstances.delete(workflowId)
      }
    }

    // Another tab moved the original. This tab's instance still sits at the
    // old path, so keeping it would write that path back on the next change.
    function dropMovedSaveAsSources(next: PersistedBindings): void {
      for (const [workflowId, tab] of saveAsSources) {
        const source = Object.hasOwn(next, workflowId)
          ? next[workflowId].saveAsSource
          : undefined
        if (source?.tabPath !== tab.path) saveAsSources.delete(workflowId)
      }
    }

    function syncFromStorage(event: StorageEvent): void {
      if (!isStorageEventForBindings(event)) return
      const serialized = readStoredBindings(
        bindingsStorage,
        storageKeyRef.value,
      )
      if (serialized === JSON.stringify(tabByWorkflow.value)) return
      const stored = parseBindings(serialized)
      if (stored === undefined) return
      const next = nextBindingsFrom(stored)
      dropChangedOwners(next)
      dropMovedSaveAsSources(next)
      tabByWorkflow.value = next
      workflows.openWorkflows
        .map((tab) => ({ tab, path: tab.path }))
        .forEach((open) => adoptOpenTab(open, false))
      workflows.openWorkflows.forEach(restoreSaveAsSource)
    }
    useEventListener(window, 'storage', syncFromStorage)

    function recordFor(workflowId: string): PersistedBinding | undefined {
      return Object.hasOwn(tabByWorkflow.value, workflowId)
        ? tabByWorkflow.value[workflowId]
        : undefined
    }

    function recordIdFor(tabPath: string): string | undefined {
      for (const [workflowId, record] of Object.entries(tabByWorkflow.value)) {
        if (record.tabPath === tabPath) return workflowId
      }
      return undefined
    }

    function isVerifiedOwner(workflowId: string, tab: ComfyWorkflow): boolean {
      return boundInstances.get(workflowId) === toRaw(tab)
    }

    // The document id is the proof. A saved workflow may still claim a record
    // that predates ids, and a tab refused as a draft does not become the owner
    // by being saved in place at the record's path.
    function claimable(
      workflowId: string,
      record: PersistedBinding,
      tab: ComfyWorkflow,
    ): boolean {
      if (refusedInstances.get(workflowId) === toRaw(tab)) return false
      const graphId = graphIdOf(tab)
      if (record.graphId === null || graphId === undefined)
        return !tab.isTemporary
      return areWorkflowIdsEquivalent(graphId, record.graphId, tab.legacyId)
    }

    function blockedByOccupant(
      workflowId: string,
      record: PersistedBinding,
    ): boolean {
      const occupant = workflows.openWorkflows.find(
        (tab) => tab.path === record.tabPath,
      )
      return (
        occupant !== undefined &&
        !isVerifiedOwner(workflowId, occupant) &&
        !claimable(workflowId, record, occupant)
      )
    }

    function unbind(tabPath: string): void {
      for (const [workflowId, record] of Object.entries(tabByWorkflow.value)) {
        if (record.tabPath === tabPath) {
          delete tabByWorkflow.value[workflowId]
          boundInstances.delete(workflowId)
          refusedInstances.delete(workflowId)
        }
      }
    }

    /**
     * Drops one workflow's record wherever it sits. Path-keyed `unbind` would
     * take whichever workflow occupies the path now, which is the wrong one
     * once the tab has been rebound.
     */
    function unbindWorkflow(workflowId: string): void {
      if (!Object.hasOwn(tabByWorkflow.value, workflowId)) return
      delete tabByWorkflow.value[workflowId]
      boundInstances.delete(workflowId)
      refusedInstances.delete(workflowId)
    }

    function releaseClosedTab({ tab, path }: OpenTab): void {
      for (const [id, source] of saveAsSources) {
        if (source !== toRaw(tab)) continue
        saveAsSources.delete(id)
        forgetSaveAsSource(id)
      }
      const workflowId = recordIdFor(path)
      if (workflowId === undefined) return
      if (refusedInstances.get(workflowId) === toRaw(tab))
        refusedInstances.delete(workflowId)
      if (isVerifiedOwner(workflowId, tab)) unbind(path)
    }

    function adoptOpenTab({ tab, path }: OpenTab, restamp = true): void {
      const workflowId = recordIdFor(path)
      if (workflowId === undefined || boundInstances.has(workflowId)) return
      const record = tabByWorkflow.value[workflowId]
      if (!claimable(workflowId, record, tab)) {
        refusedInstances.set(workflowId, toRaw(tab))
        return
      }
      boundInstances.set(workflowId, toRaw(tab))
      if (restamp)
        tabByWorkflow.value[workflowId] = { ...record, confirmedAt: Date.now() }
    }

    function forgetSaveAsSource(workflowId: string): void {
      const record = recordFor(workflowId)
      if (record?.saveAsSource === undefined) return
      const { saveAsSource: _dropped, ...rest } = record
      tabByWorkflow.value = { ...tabByWorkflow.value, [workflowId]: rest }
    }

    // After a reload only the persisted path and graph id remain, so the
    // original is matched the way a chat binding is: same path, same document,
    // and never the copy that now holds the chat.
    function restoreSaveAsSource(tab: ComfyWorkflow): void {
      for (const [workflowId, record] of Object.entries(tabByWorkflow.value)) {
        const source = record.saveAsSource
        if (
          !record.followsSaveAs ||
          source === undefined ||
          saveAsSources.has(workflowId) ||
          source.tabPath !== tab.path ||
          record.tabPath === tab.path ||
          tab.isTemporary
        )
          continue
        // An unloaded tab only proves the path. Read its document first, so a
        // file that replaced the original there is never taken for it.
        const graphId = graphIdOf(tab)
        if (source.graphId !== null && graphId === undefined) {
          void tab.load().catch(() => {})
          continue
        }
        if (
          source.graphId !== null &&
          graphId !== undefined &&
          !areWorkflowIdsEquivalent(graphId, source.graphId, tab.legacyId)
        )
          continue
        saveAsSources.set(workflowId, toRaw(tab))
      }
    }

    function persistSaveAsSourcePaths(): void {
      let next: PersistedBindings | undefined
      for (const [workflowId, tab] of saveAsSources) {
        const record = recordFor(workflowId)
        if (
          record?.saveAsSource === undefined ||
          record.saveAsSource.tabPath === tab.path
        )
          continue
        next ??= { ...tabByWorkflow.value }
        next[workflowId] = {
          ...record,
          saveAsSource: { ...record.saveAsSource, tabPath: tab.path },
        }
      }
      if (next !== undefined) tabByWorkflow.value = next
    }

    function followRenamedTabs(open: OpenTab[], previous: OpenTab[]): void {
      const moves = open.flatMap(({ tab, path }) => {
        const before = previous.find((entry) => entry.tab === tab)
        if (before === undefined || before.path === path) return []
        const workflowId = recordIdFor(before.path)
        if (workflowId === undefined || !isVerifiedOwner(workflowId, tab))
          return []
        const record = tabByWorkflow.value[workflowId]
        const graphId = graphIdOf(tab)
        const sameDocument =
          graphId === undefined ||
          record.graphId === null ||
          areWorkflowIdsEquivalent(graphId, record.graphId, tab.legacyId)
        if (sameDocument) return [{ workflowId, tab, path, record }]
        boundInstances.delete(workflowId)
        refusedInstances.set(workflowId, toRaw(tab))
        return []
      })
      if (moves.length === 0) return
      const moving = new Set(moves.map(({ workflowId }) => workflowId))
      const next = Object.fromEntries(
        Object.entries(tabByWorkflow.value).filter(
          ([workflowId, record]) =>
            moving.has(workflowId) ||
            !moves.some(({ path }) => path === record.tabPath),
        ),
      )
      for (const workflowId of Object.keys(tabByWorkflow.value)) {
        if (Object.hasOwn(next, workflowId)) continue
        boundInstances.delete(workflowId)
        refusedInstances.delete(workflowId)
      }
      for (const { workflowId, tab, path, record } of moves) {
        boundInstances.set(workflowId, toRaw(tab))
        next[workflowId] = {
          tabPath: path,
          graphId: graphIdOf(tab) ?? record.graphId,
          confirmedAt: Date.now(),
          ...(record.followsSaveAs && { followsSaveAs: true }),
          ...(record.saveAsSource && { saveAsSource: record.saveAsSource }),
        }
      }
      tabByWorkflow.value = next
    }

    function refuseDestinationRecord(
      open: OpenTab[],
      previous: OpenTab[],
    ): void {
      for (const { tab, path } of open) {
        const before = previous.find((entry) => entry.tab === tab)
        if (before === undefined || before.path === path) continue
        const workflowId = recordIdFor(path)
        if (workflowId === undefined || isVerifiedOwner(workflowId, tab))
          continue
        if (open.some((entry) => isVerifiedOwner(workflowId, entry.tab)))
          refusedInstances.set(workflowId, toRaw(tab))
        else unbindWorkflow(workflowId)
      }
    }

    watch(
      (): OpenTab[] =>
        workflows.openWorkflows.map((tab) => ({ tab, path: tab.path })),
      (open, previous = []) => {
        previous
          .filter(({ tab }) => !open.some((entry) => entry.tab === tab))
          .forEach(releaseClosedTab)
        followRenamedTabs(open, previous)
        refuseDestinationRecord(open, previous)
        open.forEach((entry) => adoptOpenTab(entry))
        open.forEach(({ tab }) => restoreSaveAsSource(tab))
        persistSaveAsSourcePaths()
      },
      { immediate: true },
    )

    watch(
      (): string =>
        workflows.openWorkflows
          .map((tab) => `${tab.path}\u0000${graphIdOf(tab) ?? ''}`)
          .join('\n'),
      () => workflows.openWorkflows.forEach(restoreSaveAsSource),
    )

    function followSavedAs({ source, target }: WorkflowSavedAsEvent): void {
      const workflowId = recordIdFor(source.path)
      if (workflowId === undefined || !isVerifiedOwner(workflowId, source))
        return
      const record = tabByWorkflow.value[workflowId]
      const sourceGraphId = graphIdOf(source)
      if (
        sourceGraphId !== undefined &&
        record.graphId !== null &&
        !areWorkflowIdsEquivalent(
          sourceGraphId,
          record.graphId,
          source.legacyId,
        )
      )
        return
      const occupant = recordIdFor(target.path)
      if (occupant !== undefined && occupant !== workflowId)
        unbindWorkflow(occupant)
      refusedInstances.delete(workflowId)
      if (!record.followsSaveAs) saveAsSources.set(workflowId, toRaw(source))
      const saveAsSource: SaveAsSource | undefined = record.followsSaveAs
        ? record.saveAsSource
        : { tabPath: source.path, graphId: sourceGraphId ?? record.graphId }
      boundInstances.set(workflowId, toRaw(target))
      tabByWorkflow.value = {
        ...tabByWorkflow.value,
        [workflowId]: {
          tabPath: target.path,
          graphId: graphIdOf(target) ?? null,
          confirmedAt: Date.now(),
          followsSaveAs: true,
          ...(saveAsSource && { saveAsSource }),
        },
      }
    }
    onScopeDispose(workflows.onWorkflowSavedAs(followSavedAs).off)

    function followsSaveAs(workflowId: string): boolean {
      return recordFor(workflowId)?.followsSaveAs === true
    }

    function matchesWorkflow(
      workflowId: string,
      workflow: ComfyWorkflow,
    ): boolean {
      return !workflow.isTemporary || isVerifiedOwner(workflowId, workflow)
    }

    function bind(workflowId: string, tabPath: string): void {
      const current = recordFor(workflowId)
      const keepsSaveAs =
        current?.followsSaveAs === true && current.tabPath === tabPath
      unbind(tabPath)
      refusedInstances.delete(workflowId)
      const workflow = workflows.getWorkflowByPath(tabPath)
      if (workflow) boundInstances.set(workflowId, toRaw(workflow))
      else boundInstances.delete(workflowId)
      tabByWorkflow.value = {
        ...tabByWorkflow.value,
        [workflowId]: {
          tabPath,
          graphId: workflow ? (graphIdOf(workflow) ?? null) : null,
          confirmedAt: Date.now(),
          ...(keepsSaveAs && { followsSaveAs: true }),
          ...(keepsSaveAs &&
            current.saveAsSource && { saveAsSource: current.saveAsSource }),
        },
      }
    }

    function tabPathFor(
      workflowId: string,
      owner: 'chat' | 'document' = 'chat',
    ): string | undefined {
      if (owner === 'document' && followsSaveAs(workflowId)) {
        const source = saveAsSources.get(workflowId)
        return workflows.openWorkflows.find((tab) => toRaw(tab) === source)
          ?.path
      }
      const record = recordFor(workflowId)
      return record !== undefined && !blockedByOccupant(workflowId, record)
        ? record.tabPath
        : undefined
    }

    function workflowIdFor(tabPath: string): string | undefined {
      const workflowId = recordIdFor(tabPath)
      return workflowId !== undefined &&
        !blockedByOccupant(workflowId, tabByWorkflow.value[workflowId])
        ? workflowId
        : undefined
    }

    function workflowIdForGraph(rootGraph: LGraph): string | undefined {
      const exactOwners = workflows.openWorkflows.filter(
        (tab) => tab.graph === rootGraph,
      )
      if (exactOwners.length !== 0)
        return exactOwners.length === 1
          ? workflowIdFor(exactOwners[0].path)
          : undefined
      const identityOwners = workflows.openWorkflows.filter((tab) => {
        const graphId = graphIdOf(tab)
        return (
          graphId !== undefined &&
          areWorkflowIdsEquivalent(graphId, rootGraph.id, tab.legacyId)
        )
      })
      return identityOwners.length === 1
        ? workflowIdFor(identityOwners[0].path)
        : undefined
    }

    return {
      bind,
      followsSaveAs,
      unbind,
      unbindWorkflow,
      matchesWorkflow,
      tabPathFor,
      workflowIdFor,
      workflowIdForGraph,
    }
  },
)
