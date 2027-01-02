import { reportError } from '@comfyorg/telemetry/reportError'
import { computed, getCurrentScope, onScopeDispose, ref } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  AgentApiError,
  rateLimitReporting,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type {
  AgentRestClient,
  CloudWorkflowRecord,
  OpenTabsSnapshot,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import type { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'
import type {
  WorkflowReferenceMetadata,
  WorkflowReferenceOption,
} from '@/workbench/extensions/agent/types/workflowReference'

type WorkflowResolverDeps = {
  workflows: Pick<
    ReturnType<typeof useWorkflowStore>,
    'openWorkflows' | 'workflows' | 'getWorkflowByPath'
  >
  bindings: Pick<
    ReturnType<typeof useAgentWorkflowTabBindingStore>,
    | 'workflowIdFor'
    | 'tabPathFor'
    | 'matchesWorkflow'
    | 'unbind'
    | 'followsSaveAs'
    | 'saveAsCopyTabFor'
  >
  listCloudWorkflows: AgentRestClient['listCloudWorkflows']
  getCloudWorkflow: AgentRestClient['getCloudWorkflow']
  getWorkflowDraft: AgentRestClient['getWorkflowDraft']
  getWorkflowContent: AgentRestClient['getWorkflowContent']
  getWorkflowSidebarFile: AgentRestClient['getWorkflowSidebarFile']
}

type CloudWorkflowLifecycle = 'live' | 'gone' | 'unknown'
export type CloudWorkflowRow = CloudWorkflowRecord | 'gone' | 'unknown'
export type ServerWorkflowContent =
  | { outcome: 'found'; content: Record<string, unknown> }
  | { outcome: 'none' }
  | { outcome: 'failed'; cause: unknown }
export type SidebarWorkflowResolution =
  | { outcome: 'found'; path: string; workflow: ComfyWorkflow | null }
  | { outcome: 'gone' }
  | { outcome: 'out_of_sync' }
  | { outcome: 'failed'; cause: unknown }

/** Past this age a walk is presumed stalled, so a send replaces it. */
const MAX_JOIN_AGE_MS = 15_000

const MAX_NAME_LOOKUP_MS = 15_000

/** How a refresh of the cloud workflow list ended: last page reached, stopped early, or no answer. */
export type CloudWorkflowRefreshOutcome = 'complete' | 'incomplete' | 'failed'

function updatedAmbiguousNames(
  current: ReadonlySet<string>,
  observed: ReadonlySet<string>,
  complete: boolean,
): ReadonlySet<string> {
  return complete ? observed : new Set([...current, ...observed])
}

function retainedConfirmations(
  confirmed: ReadonlyMap<string, string>,
  observed: readonly { id: string; name?: string }[],
): Map<string, string> {
  const nameById = new Map(observed.map(({ id, name }) => [id, name]))
  const idsByName = new Map<string, Set<string>>()
  for (const { id, name } of observed) {
    if (name === undefined) continue
    const ids = idsByName.get(name) ?? new Set<string>()
    ids.add(id)
    idsByName.set(name, ids)
  }
  return new Map(
    Array.from(confirmed).filter(([name, id]) => {
      if (nameById.has(id) && nameById.get(id) !== name) return false
      const ids = idsByName.get(name)
      return ids === undefined || (ids.size === 1 && ids.has(id))
    }),
  )
}

export function useAgentWorkflowResolver({
  workflows,
  bindings,
  listCloudWorkflows,
  getCloudWorkflow,
  getWorkflowDraft,
  getWorkflowContent,
  getWorkflowSidebarFile,
}: WorkflowResolverDeps) {
  const cloudIndex = ref<WorkflowReferenceMetadata[]>([])
  const listedCloudIds = ref<ReadonlySet<string>>(new Set())
  const ambiguousCloudNames = ref<ReadonlySet<string>>(new Set())
  const listingComplete = ref(false)
  const listingPartial = ref(false)
  const refusedCloudIds = new Set<string>()
  const nameLookups = new Set<AbortController>()
  const confirmedCloudIdsByName = ref<ReadonlyMap<string, string>>(new Map())
  // Allow one partial refresh per confirmation before requiring fresh evidence.
  const carriedNames = new Set<string>()
  let refreshGeneration = 0
  let publishedListings = 0
  let refreshController: AbortController | null = null
  let latestRefreshPromise: Promise<CloudWorkflowRefreshOutcome> | null = null
  /** The walk still running that a send may wait for, and what it began with. */
  let joinableWalk: {
    run: Promise<CloudWorkflowRefreshOutcome>
    startedAt: number
    saved: ReadonlyMap<string, ComfyWorkflow>
    refusals: number
  } | null = null
  let refusals = 0
  let disposed = false
  const cloudIdsByName = computed(
    () =>
      new Map(
        Array.from(confirmedCloudIdsByName.value).filter(
          ([name]) => !ambiguousCloudNames.value.has(name),
        ),
      ),
  )

  /**
   * A run that lost to a newer refresh reports the newer run's outcome. Once
   * the panel is gone there is no newer run, and waiting on the latest promise
   * could be waiting on itself, so a canceled run settles as `incomplete`.
   */
  async function supersededOutcome(): Promise<CloudWorkflowRefreshOutcome> {
    if (disposed) return 'incomplete'
    return await (latestRefreshPromise ?? Promise.resolve('failed'))
  }

  function refreshCloudWorkflowListing(): Promise<CloudWorkflowRefreshOutcome> {
    if (disposed) return Promise.resolve('incomplete')
    const generation = ++refreshGeneration
    // A newer refresh supersedes this one: stop walking its remaining pages.
    refreshController?.abort()
    const controller = new AbortController()
    refreshController = controller
    const run = (async (): Promise<CloudWorkflowRefreshOutcome> => {
      try {
        const { entries, complete } = await listCloudWorkflows({
          signal: controller.signal,
        })
        if (generation !== refreshGeneration) return await supersededOutcome()
        publishedListings++
        listedCloudIds.value = new Set(entries.map(({ id }) => id))
        listingComplete.value = complete
        listingPartial.value = !complete
        const nextIndex = entries.flatMap(({ id, name }) =>
          name === undefined ? [] : [{ id, name }],
        )
        const nameCounts = new Map<string, number>()
        for (const { name } of nextIndex)
          nameCounts.set(name, (nameCounts.get(name) ?? 0) + 1)
        const nextAmbiguousNames = new Set(
          Array.from(nameCounts.entries()).flatMap(([name, count]) =>
            count > 1 ? [name] : [],
          ),
        )
        ambiguousCloudNames.value = updatedAmbiguousNames(
          ambiguousCloudNames.value,
          nextAmbiguousNames,
          complete,
        )
        const confirmations = complete
          ? new Map(
              nextIndex.flatMap(({ id, name }) =>
                nameCounts.get(name) === 1 ? [[name, id] as const] : [],
              ),
            )
          : retainedConfirmations(confirmedCloudIdsByName.value, entries)
        if (!complete) {
          for (const name of carriedNames) confirmations.delete(name)
        }
        carriedNames.clear()
        if (!complete) {
          for (const name of confirmations.keys()) carriedNames.add(name)
        }
        confirmedCloudIdsByName.value = confirmations
        cloudIndex.value = nextIndex
        return complete ? 'complete' : 'incomplete'
      } catch (error) {
        if (generation !== refreshGeneration) return await supersededOutcome()
        reportError(error, {
          surface: 'agent',
          errorType: 'agent_cloud_workflow_ids_refresh_failed',
          ...rateLimitReporting(error),
        })
        return 'failed'
      }
    })()
    latestRefreshPromise = run
    joinableWalk = {
      run,
      startedAt: Date.now(),
      saved: new Map(
        workflows.workflows
          .filter(({ isTemporary }) => !isTemporary)
          .map((workflow) => [workflow.path, workflow]),
      ),
      refusals,
    }
    void run.finally(() => {
      if (joinableWalk?.run === run) joinableWalk = null
    })
    return run
  }

  /**
   * Whether a walk can still answer for the open tabs: it is recent, no id has
   * been refused since it began, and each saved tab is the one it began with.
   */
  function stillCovers(walk: NonNullable<typeof joinableWalk>): boolean {
    return (
      Date.now() - walk.startedAt < MAX_JOIN_AGE_MS &&
      walk.refusals === refusals &&
      workflows.openWorkflows.every(
        (workflow) =>
          workflow.isTemporary || walk.saved.get(workflow.path) === workflow,
      )
    )
  }

  /**
   * When the walk stops short, the send's saved tab is looked up by its exact
   * name, so a unique match can still be targeted.
   */
  async function cloudWorkflowListingForSend(
    target?: ComfyWorkflow,
  ): Promise<CloudWorkflowRefreshOutcome> {
    const outcome = await listingForSend()
    if (
      outcome === 'incomplete' &&
      target !== undefined &&
      ownCloudIdFor(target) === undefined
    )
      await lookUpSavedCloudId(target)
    return outcome
  }

  /**
   * Restarting a walk that is still paging a large library can push it past the
   * pre-send wait, so a send waits for one that still covers its tabs.
   */
  async function listingForSend(): Promise<CloudWorkflowRefreshOutcome> {
    const walk = joinableWalk
    if (walk && stillCovers(walk)) {
      // Coverage is judged again: tabs and refusals can change during the wait.
      if ((await walk.run) === 'complete' && stillCovers(walk))
        return 'complete'
      // Another caller may have replaced it already; do not abort that walk.
      const newer = joinableWalk
      if (newer && newer !== walk && stillCovers(newer)) {
        const outcome = await newer.run
        if (outcome !== 'complete' || stillCovers(newer)) return outcome
      }
    }
    return refreshCloudWorkflowListing()
  }

  // Closing the panel cancels its page walk. Known identities stay as they are.
  if (getCurrentScope())
    onScopeDispose(() => {
      disposed = true
      refreshGeneration++
      refreshController?.abort()
      refreshController = null
      latestRefreshPromise = null
      for (const lookup of nameLookups) lookup.abort()
    })

  async function refreshCloudWorkflowIds(): Promise<boolean> {
    return (await refreshCloudWorkflowListing()) !== 'failed'
  }

  /**
   * Drops a workflow the server has refused. `cloudIdFor` reads this index
   * ahead of the binding store, and `refreshCloudWorkflowIds` both swallows
   * its errors and races a timeout, so a stale entry would keep handing the
   * refused id back to the next turn however often the binding is released.
   */
  function forgetCloudWorkflowId(workflowId: string): void {
    // A walk already running may still list the refused id.
    refusals++
    refusedCloudIds.add(workflowId)
    cloudIndex.value = cloudIndex.value.filter(({ id }) => id !== workflowId)
    confirmedCloudIdsByName.value = new Map(
      Array.from(confirmedCloudIdsByName.value).filter(
        ([, id]) => id !== workflowId,
      ),
    )
  }

  function cloudWorkflowName(workflow: ComfyWorkflow): string {
    return workflow.suffix === 'app.json'
      ? `${workflow.filename}.app`
      : workflow.filename
  }

  function savedMatches(
    name: string,
    candidates: ComfyWorkflow[],
  ): ComfyWorkflow[] {
    return candidates.filter(
      (workflow) =>
        !workflow.isTemporary && cloudWorkflowName(workflow) === name,
    )
  }

  function boundCloudIdFor(workflow: ComfyWorkflow): string | undefined {
    const bound = bindings.workflowIdFor(workflow.path)
    return bound !== undefined && bindings.matchesWorkflow(bound, workflow)
      ? bound
      : undefined
  }

  function nonStaleBoundCloudIdFor(
    workflow: ComfyWorkflow,
  ): string | undefined {
    const bound = boundCloudIdFor(workflow)
    return bound !== undefined && !bindingIsStale(bound, workflow)
      ? bound
      : undefined
  }

  function uniqueSavedCloudIdFor(
    workflow: ComfyWorkflow,
    candidates: ComfyWorkflow[],
  ): string | undefined {
    if (workflow.isTemporary) return undefined
    const name = cloudWorkflowName(workflow)
    const matches = savedMatches(name, candidates)
    if (matches.length !== 1 || matches[0].path !== workflow.path)
      return undefined
    const id = cloudIdsByName.value.get(name)
    return id !== undefined && inheritsId(workflow, id) ? undefined : id
  }

  function inheritsId(workflow: ComfyWorkflow, id: string): boolean {
    return bindings.followsSaveAs(id) && boundCloudIdFor(workflow) === id
  }

  function cloudIdFor(workflow: ComfyWorkflow): string | undefined {
    return (
      uniqueSavedCloudIdFor(workflow, workflows.openWorkflows) ??
      boundCloudIdFor(workflow)
    )
  }

  function ownCloudIdFor(workflow: ComfyWorkflow): string | undefined {
    const saved = uniqueSavedCloudIdFor(workflow, workflows.openWorkflows)
    if (saved !== undefined) return saved
    const bound = boundCloudIdFor(workflow)
    return bound !== undefined && bindings.followsSaveAs(bound)
      ? undefined
      : bound
  }

  function authoritativeCloudIdFor(
    workflow: ComfyWorkflow,
  ): string | undefined {
    if (listingComplete.value) {
      const saved = uniqueSavedCloudIdFor(workflow, workflows.openWorkflows)
      if (saved !== undefined) return saved
    }
    return boundCloudIdFor(workflow)
  }

  function panelClosed(): boolean {
    return disposed
  }

  function isSoleSavedMatch(workflow: ComfyWorkflow, name: string): boolean {
    const matches = savedMatches(name, workflows.workflows)
    return matches.length === 1 && matches[0].path === workflow.path
  }

  function boundToAnotherTab(workflow: ComfyWorkflow, id: string): boolean {
    if (bindings.followsSaveAs(id)) return false
    const path = bindings.tabPathFor(id)
    if (path === undefined || path === workflow.path) return false
    const other = workflows.getWorkflowByPath(path)
    return other !== null && bindings.matchesWorkflow(id, other)
  }

  function nameLookupStillHolds(
    workflow: ComfyWorkflow,
    name: string,
    id: string,
  ): boolean {
    if (disposed || refusedCloudIds.has(id) || inheritsId(workflow, id))
      return false
    if (workflow.isTemporary || cloudWorkflowName(workflow) !== name)
      return false
    if (
      !isSoleSavedMatch(workflow, name) ||
      ambiguousCloudNames.value.has(name)
    )
      return false
    const known = ownCloudIdFor(workflow)
    return (
      (known === undefined || known === id) && !boundToAnotherTab(workflow, id)
    )
  }

  async function lookUpSavedCloudId(
    workflow: ComfyWorkflow,
  ): Promise<string | undefined> {
    if (disposed || workflow.isTemporary || !listingPartial.value)
      return undefined
    const name = cloudWorkflowName(workflow)
    if (!isSoleSavedMatch(workflow, name)) return undefined
    const controller = new AbortController()
    nameLookups.add(controller)
    const timer = setTimeout(() => controller.abort(), MAX_NAME_LOOKUP_MS)
    const listingsAtStart = publishedListings
    try {
      const { entries, complete } = await listCloudWorkflows({
        name,
        signal: controller.signal,
      })
      if (publishedListings !== listingsAtStart) return undefined
      const matches = entries.filter((entry) => entry.name === name)
      if (!complete || matches.length !== 1) return undefined
      const [{ id }] = matches
      if (!nameLookupStillHolds(workflow, name, id)) return undefined
      carriedNames.delete(name)
      confirmedCloudIdsByName.value = retainedConfirmations(
        confirmedCloudIdsByName.value,
        [{ id, name }],
      ).set(name, id)
      return id
    } catch (error) {
      if (!panelClosed())
        reportError(error, {
          surface: 'agent',
          errorType: 'agent_cloud_workflow_name_lookup_failed',
        })
      return undefined
    } finally {
      clearTimeout(timer)
      nameLookups.delete(controller)
    }
  }

  function cloudIdAmbiguous(workflow: ComfyWorkflow): boolean {
    if (workflow.isTemporary || ownCloudIdFor(workflow) !== undefined)
      return false
    if (cloudIdFor(workflow) !== undefined) return true
    if (listingPartial.value) return true
    const name = cloudWorkflowName(workflow)
    const cloudMatches = cloudIndex.value.filter(
      (entry) => entry.name === name,
    ).length
    return (
      ambiguousCloudNames.value.has(name) ||
      cloudMatches > 1 ||
      (cloudMatches > 0 &&
        savedMatches(name, workflows.openWorkflows).length > 1)
    )
  }

  function persistedCloudIdFor(workflow: ComfyWorkflow): string | undefined {
    if (listingComplete.value) {
      const saved = uniqueSavedCloudIdFor(workflow, workflows.workflows)
      if (saved !== undefined) return saved
    }
    const bound = boundCloudIdFor(workflow)
    return bound !== undefined && bindings.followsSaveAs(bound)
      ? undefined
      : bound
  }

  const indexedNameById = computed(() => {
    const names = new Map<string, string | undefined>()
    for (const { id, name } of cloudIndex.value) {
      if (!names.has(id)) names.set(id, name)
    }
    return names
  })

  function indexedNameFor(workflowId: string): string | undefined {
    return indexedNameById.value.get(workflowId)
  }

  function workflowNameFor(session: {
    workflowId?: string
  }): string | undefined {
    return session.workflowId === undefined
      ? undefined
      : indexedNameFor(session.workflowId)
  }

  /**
   * A persisted binding is stale when the cloud index says `workflowId` is
   * a different saved workflow than the tab it points at, and the tab's own
   * name resolves to another cloud id. Applying mutations through such a
   * binding would write one workflow's edits into another workflow's graph.
   */
  function bindingIsStale(workflowId: string, bound: ComfyWorkflow): boolean {
    if (bound.isTemporary || bindings.followsSaveAs(workflowId)) return false
    const indexedName = indexedNameFor(workflowId)
    const boundName = cloudWorkflowName(bound)
    if (indexedName === undefined || indexedName === boundName) return false
    const boundId = cloudIndex.value.find(({ name }) => name === boundName)?.id
    return boundId !== undefined && boundId !== workflowId
  }

  function resolveWorkflow(
    workflowId: string,
    nameCandidates: ComfyWorkflow[],
    followChat = false,
  ): ComfyWorkflow | null {
    const carriedOnly = !followChat && bindings.followsSaveAs(workflowId)
    const path = carriedOnly ? undefined : bindings.tabPathFor(workflowId)
    const bound = path === undefined ? null : workflows.getWorkflowByPath(path)
    if (bound && bindings.matchesWorkflow(workflowId, bound)) {
      if (!bindingIsStale(workflowId, bound)) return bound
      bindings.unbind(bound.path)
    }
    const copy = bindings.saveAsCopyTabFor(workflowId)
    if (copy !== undefined) return copy
    for (const [name, id] of cloudIdsByName.value) {
      if (id !== workflowId) continue
      const matches = savedMatches(name, nameCandidates)
      return matches.length === 1 &&
        !inheritsId(matches[0], workflowId) &&
        !boundElsewhere(matches[0], workflowId)
        ? matches[0]
        : null
    }
    return unconfirmedSaveAsSource(workflowId, carriedOnly)
  }

  /**
   * The original tab a Save As copy came from, while no listing has confirmed
   * its name. An unlisted source is trusted by identity alone; a source the
   * listing does name must still carry that name and be its only saved match.
   */
  function unconfirmedSaveAsSource(
    workflowId: string,
    carriedOnly: boolean,
  ): ComfyWorkflow | null {
    if (!carriedOnly) return null
    const path = bindings.tabPathFor(workflowId, 'document')
    const source = workflows.openWorkflows.find((tab) => tab.path === path)
    if (
      source === undefined ||
      boundElsewhere(source, workflowId) ||
      ownCloudIdFor(source) !== undefined
    )
      return null
    const indexedName = indexedNameFor(workflowId)
    if (indexedName === undefined) return source
    return cloudWorkflowName(source) === indexedName &&
      isSoleSavedMatch(source, indexedName)
      ? source
      : null
  }

  function boundElsewhere(
    workflow: ComfyWorkflow,
    workflowId: string,
  ): boolean {
    if (!workflows.openWorkflows.includes(workflow)) return false
    const bound = nonStaleBoundCloudIdFor(workflow)
    return (
      bound !== undefined &&
      bound !== workflowId &&
      !bindings.followsSaveAs(bound)
    )
  }

  function boundOrOpenWorkflowFor(workflowId: string): ComfyWorkflow | null {
    return resolveWorkflow(workflowId, workflows.openWorkflows)
  }

  function chatWorkflowFor(workflowId: string): ComfyWorkflow | null {
    return resolveWorkflow(workflowId, workflows.openWorkflows, true)
  }

  function cachedOpenWorkflowFor(workflowId: string): ComfyWorkflow | null {
    if (indexedNameFor(workflowId) === undefined) return null
    const target = chatWorkflowFor(workflowId)
    return target !== null && workflows.openWorkflows.includes(target)
      ? target
      : null
  }

  function cloudListingOmits(workflowId: string): boolean {
    return listingComplete.value && !listedCloudIds.value.has(workflowId)
  }

  /**
   * Only a 404 proves deletion. A 403 can come from auth middleware for reasons
   * unrelated to the workflow, so it stays `unknown` like every other failure.
   */
  async function cloudWorkflowRow(
    workflowId: string,
  ): Promise<CloudWorkflowRow> {
    try {
      return await getCloudWorkflow(workflowId)
    } catch (error) {
      if (error instanceof AgentApiError && error.status === 404) return 'gone'
      reportError(error, {
        surface: 'agent',
        errorType: 'failure_reading_agent_cloud_workflow',
      })
      return 'unknown'
    }
  }

  async function cloudWorkflowLifecycle(
    workflowId: string,
  ): Promise<CloudWorkflowLifecycle> {
    const row = await cloudWorkflowRow(workflowId)
    return typeof row === 'string' ? row : 'live'
  }

  async function serverWorkflowContent(
    row: CloudWorkflowRecord,
  ): Promise<ServerWorkflowContent> {
    let draftFailure: unknown
    try {
      return { outcome: 'found', content: await getWorkflowDraft(row.id) }
    } catch (error) {
      if (!(error instanceof AgentApiError && error.status === 404)) {
        draftFailure = error
        reportError(error, {
          surface: 'agent',
          errorType: 'failure_reading_agent_workflow_draft',
        })
      }
    }
    if (row.latest_version < 1)
      return draftFailure === undefined
        ? { outcome: 'none' }
        : { outcome: 'failed', cause: draftFailure }
    try {
      return { outcome: 'found', content: await getWorkflowContent(row.id) }
    } catch (error) {
      if (error instanceof AgentApiError && error.status === 404)
        return draftFailure === undefined
          ? { outcome: 'none' }
          : { outcome: 'failed', cause: draftFailure }
      reportError(error, {
        surface: 'agent',
        errorType: 'failure_reading_agent_workflow_content',
      })
      return { outcome: 'failed', cause: error }
    }
  }

  function storedWorkflowFor(workflowId: string): ComfyWorkflow | null {
    return resolveWorkflow(workflowId, workflows.workflows, true)
  }

  function storedDocumentWorkflowFor(workflowId: string): ComfyWorkflow | null {
    return resolveWorkflow(workflowId, workflows.workflows)
  }

  function savedWorkflowAtPath(path: string): ComfyWorkflow | null {
    const workflow = workflows.getWorkflowByPath(path)
    return workflow?.isTemporary ? null : workflow
  }

  async function storedWorkflowByCloudPath(
    workflowId: string,
  ): Promise<SidebarWorkflowResolution> {
    try {
      const { path } = await getWorkflowSidebarFile(workflowId)
      return {
        outcome: 'found',
        path,
        workflow: savedWorkflowAtPath(path),
      }
    } catch (cause) {
      if (cause instanceof AgentApiError) {
        if (cause.status === 404) return { outcome: 'gone' }
        if (cause.status === 409) return { outcome: 'out_of_sync' }
      }
      return { outcome: 'failed', cause }
    }
  }

  /** The folder holding a saved workflow, or undefined at the root. */
  function workflowFolder(path: string): string | undefined {
    const relative = path.startsWith('workflows/')
      ? path.slice('workflows/'.length)
      : path
    const slash = relative.lastIndexOf('/')
    return slash > 0 ? relative.slice(0, slash) : undefined
  }

  /**
   * The listed ID that can only be this saved copy's own: the sole listed entry
   * under its name, not the source ID it carries, and no other saved workflow
   * shares the name.
   */
  function listedOwnIdFor(
    workflow: ComfyWorkflow,
    name: string,
    carried: string,
  ): string | undefined {
    if (ambiguousCloudNames.value.has(name)) return undefined
    const listed = cloudIndex.value.filter((entry) => entry.name === name)
    if (listed.length !== 1 || listed[0].id === carried) return undefined
    return isSoleSavedMatch(workflow, name) ? listed[0].id : undefined
  }

  function openWorkflowFor(workflowId: string): ComfyWorkflow | null {
    return (
      workflows.openWorkflows.find(
        (workflow) => ownCloudIdFor(workflow) === workflowId,
      ) ?? null
    )
  }

  /**
   * The row for an open tab without its own ID: an unsaved tab, or a saved
   * Save As copy that still carries its source's ID. Undefined for any other.
   */
  function pathReferenceFor(
    workflow: ComfyWorkflow,
    name: string,
    seenIds: Set<string>,
  ): WorkflowReferenceOption | undefined {
    if (workflow.isTemporary) return { tabPath: workflow.path, name }
    const bound = boundCloudIdFor(workflow)
    if (!bound || !bindings.followsSaveAs(bound)) return undefined
    // The listing may already hold the copy without confirming its name, so
    // keep the path row and drop the duplicate listed row.
    const listedOwnId = listedOwnIdFor(workflow, name, bound)
    if (listedOwnId !== undefined) seenIds.add(listedOwnId)
    return { tabPath: workflow.path, name, saved: true }
  }

  function withFolder(
    option: WorkflowReferenceOption,
    names: string[],
  ): WorkflowReferenceOption {
    if (option.id !== undefined || !option.saved) return option
    if (names.filter((name) => name === option.name).length < 2) return option
    const location = workflowFolder(option.tabPath)
    return location === undefined ? option : { ...option, location }
  }

  const availableWorkflowReferences = computed<WorkflowReferenceOption[]>(
    () => {
      const seenIds = new Set<string>()
      const open: WorkflowReferenceOption[] = []
      for (const workflow of workflows.openWorkflows) {
        const id = ownCloudIdFor(workflow)
        const name = cloudWorkflowName(workflow)
        if (id === undefined) {
          const option = pathReferenceFor(workflow, name, seenIds)
          if (option) open.push(option)
        } else if (!seenIds.has(id)) {
          seenIds.add(id)
          open.push({ id, name })
        }
      }
      const saved = cloudIndex.value.filter(({ id }) => {
        if (seenIds.has(id)) return false
        seenIds.add(id)
        return true
      })
      const names = [...open, ...saved].map(({ name }) => name)
      return [
        ...open
          .map((option) => withFolder(option, names))
          .sort((a, b) => a.name.localeCompare(b.name)),
        ...[...saved].sort((a, b) => a.name.localeCompare(b.name)),
      ]
    },
  )

  function openTabsSnapshot(): OpenTabsSnapshot | undefined {
    const openTabs = workflows.openWorkflows.flatMap((workflow) => {
      const id = ownCloudIdFor(workflow)
      return id === undefined
        ? []
        : [{ workflow_id: id, name: cloudWorkflowName(workflow) }]
    })
    return openTabs.length > 0 ? { open_tabs: openTabs } : undefined
  }

  function nextSaveFilename(workflow: ComfyWorkflow): string {
    const names = new Set([
      ...cloudIndex.value.map(({ name }) => name),
      ...workflows.workflows
        .filter((candidate) => candidate.path !== workflow.path)
        .map(cloudWorkflowName),
    ])
    const appSuffix = workflow.initialMode === 'app' ? '.app' : ''
    const stem = workflow.filename.replace(/ \(\d+\)$/, '')
    let filename = workflow.filename
    let counter = 2
    while (names.has(`${filename}${appSuffix}`))
      filename = `${stem} (${counter++})`
    return filename
  }

  return {
    refreshCloudWorkflowIds,
    refreshCloudWorkflowListing,
    cloudWorkflowListingForSend,
    forgetCloudWorkflowId,
    cloudIdFor,
    ownCloudIdFor,
    authoritativeCloudIdFor,
    nonStaleBoundCloudIdFor,
    cloudIdAmbiguous,
    lookUpSavedCloudId,
    persistedCloudIdFor,
    cloudWorkflowName,
    workflowNameFor,
    boundOrOpenWorkflowFor,
    chatWorkflowFor,
    cachedOpenWorkflowFor,
    storedWorkflowFor,
    storedDocumentWorkflowFor,
    savedWorkflowAtPath,
    storedWorkflowByCloudPath,
    cloudListingOmits,
    cloudWorkflowLifecycle,
    cloudWorkflowRow,
    serverWorkflowContent,
    openWorkflowFor,
    availableWorkflowReferences,
    openTabsSnapshot,
    nextSaveFilename,
  }
}
