import type { ExecutedWsMessage } from '@comfyorg/api-client/executionTypes'
import type { AppMode } from '@comfyorg/graph-model/appMode'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { getLegacyWorkflowId } from '@comfyorg/graph-model/workflowId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { withTimeout } from 'es-toolkit'
import { v5 as uuidv5 } from 'uuid'
import { markRaw, shallowRef, toRaw } from 'vue'
import type { Raw, ShallowRef } from 'vue'

import { assert } from '@/base/assert'
import { releaseRootGraph } from '@/core/graph/rootGraphRelease'
import { withGraphIntentSourceForRootGraph } from '@/lib/litegraph/src/graphIntents'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import {
  bindCanvasTracker,
  isCanvasOwner,
} from '@/platform/workflow/core/canvasTrackerOwnership'
import {
  readUserFileContent,
  UserFile,
} from '@/platform/workflow/management/stores/userFile'
import type { UserFileSaveOptions } from '@/platform/workflow/management/stores/userFile'
import { getValidWorkflowViewState } from '@/platform/workflow/persistence/base/workflowViewState'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { generateUUID, isValidUuid } from '@/utils/formatUtil'

const ownedGraphs = new WeakMap<ComfyWorkflow, ShallowRef<Raw<LGraph> | null>>()

function ownedGraphOf(workflow: ComfyWorkflow): ShallowRef<Raw<LGraph> | null> {
  const raw = toRaw(workflow)
  const existing = ownedGraphs.get(raw)
  if (existing) return existing
  const owned = shallowRef<Raw<LGraph> | null>(null)
  ownedGraphs.set(raw, owned)
  return owned
}
interface SharedLoad {
  readonly workflow: ComfyWorkflow
  promise: Promise<LoadedComfyWorkflow>
  settled: boolean
  waiting: number
  abandoned: boolean
}
const pendingLoads = new WeakMap<ComfyWorkflow, SharedLoad>()

function abandonIfUnwanted(load: SharedLoad): void {
  if (--load.waiting > 0 || load.settled) return
  load.abandoned = true
  if (pendingLoads.get(load.workflow) === load) {
    pendingLoads.delete(load.workflow)
  }
}

function awaitSharedLoad(
  load: SharedLoad,
  contentTimeoutMs: number | undefined,
): Promise<LoadedComfyWorkflow> {
  load.waiting++
  if (contentTimeoutMs === undefined) return load.promise
  return withTimeout(() => load.promise, contentTimeoutMs).catch(
    (error: unknown) => {
      if (!load.settled) abandonIfUnwanted(load)
      return Promise.reject(error)
    },
  )
}

function startSharedLoad(workflow: ComfyWorkflow, force: boolean): SharedLoad {
  const key = toRaw(workflow)
  const load: SharedLoad = {
    workflow: key,
    promise: Promise.resolve(workflow as LoadedComfyWorkflow),
    settled: false,
    waiting: 0,
    abandoned: false,
  }
  const loading = (async () => {
    if (!force && workflow.isLoaded && workflow.changeTracker) {
      return workflow as LoadedComfyWorkflow
    }

    const runtime = workflowRuntime()
    const draft =
      !force && runtime.isDraftPersistenceEnabled()
        ? readUsableDraft(runtime, workflow)
        : null

    const published = await loadStoredWorkflowContent(
      workflow,
      runtime,
      force,
      () => !load.abandoned,
    )
    if (!published)
      return Promise.reject(
        new DOMException('Workflow read was abandoned', 'AbortError'),
      )

    const initialState = parseStoredWorkflow(workflow)
    const previousTracker = workflow.changeTracker
    workflow.changeTracker = markRaw(
      runtime.createChangeTracker(workflow, initialState),
    )
    if (previousTracker && isCanvasOwner(previousTracker))
      bindCanvasTracker(workflow.changeTracker)
    applyLoadedDraft(workflow, runtime, initialState, draft)
    return workflow as LoadedComfyWorkflow
  })()
  load.promise = loading.finally(() => {
    load.settled = true
    if (pendingLoads.get(key) === load) pendingLoads.delete(key)
  })
  if (!force) pendingLoads.set(key, load)
  return load
}

/** Releases `graph`'s per-root state and clears it. */
export function disposeRootGraph(graph: LGraph): void {
  releaseRootGraph(toRootGraphId(graph.id))
  try {
    withGraphIntentSourceForRootGraph('load', graph, () => graph.clear())
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_disposing_workflow_graph',
    })
  }
}

export interface PendingWarnings {
  missingNodeTypes?: MissingNodeType[]
  missingModelCandidates?: MissingModelCandidate[]
  missingMediaCandidates?: MissingMediaCandidate[]
}

/**
 * Undo/redo history of a loaded workflow. Implemented by
 * `ChangeTracker` in `@/scripts/changeTracker`; declared here so the
 * workflow model stays independent of the canvas runtime.
 */
export interface WorkflowChangeTracker {
  workflow: ComfyWorkflow
  initialState: ComfyWorkflowJSON
  activeState: ComfyWorkflowJSON
  undoQueue: ComfyWorkflowJSON[]
  redoQueue: ComfyWorkflowJSON[]
  changeCount: number
  readonly hasPreview: boolean
  _restoringState: boolean
  ds?: { scale: number; offset: [number, number] }
  /** Whether the graph had no nodes when the view was last stored. */
  leftEmpty: boolean
  nodeOutputs?: Partial<Record<string, ExecutedWsMessage['output']>>
  reset(state?: ComfyWorkflowJSON): void
  store(): void
  deactivate(): void
  prepareForSave(): boolean
  restore(): void
  updateModified(previousState?: ComfyWorkflowJSON): void
  captureCanvasState(): boolean
  squashState(): Promise<void>
  markModified(): void
  beginPreview(interrupt: () => void, rollback?: () => void): () => void
  checkState(): void
  updateState(
    source: ComfyWorkflowJSON[],
    target: ComfyWorkflowJSON[],
  ): Promise<void>
  undo(): Promise<void>
  redo(): Promise<void>
  undoRedo(e: KeyboardEvent, selectOnly?: boolean): Promise<true | undefined>
  beforeChange(): void
  afterChange(): void
}

export interface ChangeTrackerConstructor {
  new (
    workflow: ComfyWorkflow,
    initialState: ComfyWorkflowJSON,
  ): WorkflowChangeTracker
  graphEqual(
    a: ComfyWorkflowJSON | null | undefined,
    b: ComfyWorkflowJSON | null | undefined,
  ): boolean
}

interface WorkflowDraft {
  baseFingerprint?: string
  data: string
  updatedAt: number
  isModified?: boolean
}

/**
 * Runtime services a workflow needs while loading and saving. Registered by
 * the workflow store so this module does not depend on the change tracker,
 * draft persistence, or settings.
 */
export interface WorkflowRuntime {
  createChangeTracker(
    workflow: ComfyWorkflow,
    initialState: ComfyWorkflowJSON,
  ): WorkflowChangeTracker
  /** `ChangeTracker.graphEqual`: the comparison that decides unsaved changes. */
  graphEqual(a: ComfyWorkflowJSON, b: ComfyWorkflowJSON): boolean
  getDraftScope(): string
  getDraftKey(workflow: ComfyWorkflow): string
  getDraft(path: string): WorkflowDraft | null
  saveDraft(workflow: ComfyWorkflow, state: ComfyWorkflowJSON): boolean
  removeDraft(path: string): void
  markDraftUsed(path: string): void
  isDraftPersistenceEnabled(): boolean
  promptSave(workflow: ComfyWorkflow): Promise<string | null>
  forgetNodeHistories(rootGraphId: string): void
  loadRemote?(
    workflow: ComfyWorkflow,
    read: { isCurrent: () => boolean },
  ): Promise<{
    content: string
    lastModified: number
    applyMetadata: () => void
  } | null>
  saveRemote?(
    workflow: ComfyWorkflow,
    state: ComfyWorkflowJSON,
    content: string,
  ): Promise<{ lastModified: number; size: number } | null>
  renameRemote?(
    workflow: ComfyWorkflow,
    newPath: string,
  ): Promise<{ lastModified: number } | null>
  deleteRemote?(workflow: ComfyWorkflow): Promise<boolean>
}

let registeredRuntime: WorkflowRuntime | null = null

export function registerWorkflowRuntime(runtime: WorkflowRuntime): void {
  registeredRuntime = runtime
}

function workflowRuntime(): WorkflowRuntime {
  assert(
    registeredRuntime,
    'Workflow runtime not registered; create workflows through the workflow store',
  )
  return registeredRuntime
}

/**
 * Coarse shape of a workflow file's stored text. Never includes the content.
 * - `unavailable`: the text was never loaded (`null` / `undefined`)
 * - `empty`: only whitespace
 * - `null`: parses to JSON `null`
 * - `object`: parses to a plain JSON object (the healthy case)
 * - `other`: parses to an array, string, number or boolean
 * - `unparseable`: not valid JSON
 */
export type OriginalContentKind =
  | 'unavailable'
  | 'empty'
  | 'null'
  | 'object'
  | 'other'
  | 'unparseable'

export function classifyWorkflowContent(
  content: string | null | undefined,
): OriginalContentKind {
  if (content == null) return 'unavailable'
  if (content.trim().length === 0) return 'empty'
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return 'unparseable'
  }
  if (parsed === null) return 'null'
  if (typeof parsed === 'object' && !Array.isArray(parsed)) return 'object'
  return 'other'
}

/** The slice of a `ComfyWorkflow` that is safe to describe in telemetry. */
interface WorkflowStateProbe {
  path: string
  isLoaded: boolean
  isPersisted: boolean
  isTemporary: boolean
  changeTracker: unknown
  initialState: unknown
  activeState: unknown
  originalContent: string | null
}

const reportedAnomalies = new Set<string>()

/** @internal Test-only: forgets which anomalies were already reported. */
export function resetReportedWorkflowStateAnomaliesForTests(): void {
  reportedAnomalies.clear()
}

/**
 * Reports a workflow whose in-memory state was not what the caller assumed
 * (for example an active workflow with no change tracker). Each call site
 * recovers locally; this only makes the occurrence visible so the real trigger
 * can be found.
 *
 * `message` must be a static description: reporters forward it to telemetry
 * and group on it. Diagnostic values go in the context, which carries only
 * booleans and enum-like strings and never workflow names, paths or content.
 * Reports are deduplicated per call site and workflow.
 *
 * @param method Stable name of the call site, e.g. `ComfyWorkflow.save`.
 * @param workflow The workflow involved, when there is one.
 * @param extra Further booleans/enums, e.g. `{ isActive: true }`.
 */
export function reportWorkflowStateAnomaly(
  message: string,
  method: string,
  workflow?: WorkflowStateProbe,
  extra: Record<string, boolean | number | string | undefined> = {},
): void {
  const key = `${method}:${workflow?.path ?? ''}`
  if (reportedAnomalies.has(key)) return
  reportedAnomalies.add(key)

  assert(false, message, {
    method,
    ...(workflow && {
      isLoaded: workflow.isLoaded,
      hasChangeTracker: workflow.changeTracker != null,
      hasInitialState: workflow.initialState != null,
      hasActiveState: workflow.activeState != null,
      isPersisted: workflow.isPersisted,
      isTemporary: workflow.isTemporary,
      originalContentKind: classifyWorkflowContent(workflow.originalContent),
    }),
    ...extra,
  })
}

/**
 * The saved draft to overlay on a freshly loaded workflow, if there is a usable
 * one. A stale or unparseable draft is removed.
 */
interface DraftViewStateOverlay {
  state: ComfyWorkflowJSON | null
  content: string | null
}

function applySavedViewStateFallback(
  initialState: ComfyWorkflowJSON,
  draftState: ComfyWorkflowJSON | null,
  draftContent: string | null,
): DraftViewStateOverlay {
  if (!Array.isArray(draftState?.nodes)) {
    return { state: draftState, content: draftContent }
  }
  const savedViewState = getValidWorkflowViewState(initialState.extra?.ds)
  const draftViewState = getValidWorkflowViewState(draftState.extra?.ds)
  if (draftViewState || !savedViewState) {
    return { state: draftState, content: draftContent }
  }
  const state = {
    ...draftState,
    extra: { ...draftState.extra, ds: savedViewState },
  }
  return { state, content: JSON.stringify(state) }
}

function readUsableDraft(
  runtime: WorkflowRuntime,
  workflow: ComfyWorkflow,
): {
  state: ComfyWorkflowJSON
  content: string
  isModified?: boolean
  baseFingerprint?: string
} | null {
  const draftKey = runtime.getDraftKey(workflow)
  const draft = runtime.getDraft(draftKey)
  if (!draft) return null
  if (!workflow.isTemporary && draft.updatedAt < workflow.lastModified) {
    runtime.removeDraft(draftKey)
    return null
  }
  try {
    return {
      state: JSON.parse(draft.data),
      content: draft.data,
      baseFingerprint: draft.baseFingerprint,
      isModified: draft.isModified,
    }
  } catch (err) {
    console.warn('Failed to parse workflow draft, clearing it', err)
    runtime.removeDraft(draftKey)
    return null
  }
}

function withTabId(
  draft: ComfyWorkflowJSON,
  tab: ComfyWorkflowJSON,
): ComfyWorkflowJSON {
  const value: unknown = draft
  return typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !isValidUuid(draft.id) &&
    isValidUuid(tab.id)
    ? { ...draft, id: tab.id }
    : draft
}

function draftMatchesSavedFile(
  runtime: WorkflowRuntime,
  saved: ComfyWorkflowJSON,
  draft: ComfyWorkflowJSON,
): boolean {
  return (
    Array.isArray(saved.nodes) &&
    Array.isArray(draft.nodes) &&
    runtime.graphEqual(saved, draft)
  )
}

/**
 * Stored workflow content is empty, not valid JSON, or not a JSON object, so it
 * can never open. The message is static; the path is on `workflowPath`.
 */
export class UnreadableWorkflowError extends Error {
  override readonly name = 'UnreadableWorkflowError'

  constructor(
    readonly reason: 'empty' | 'unparseable' | 'not-object',
    readonly workflowPath: string,
  ) {
    super(UNREADABLE_WORKFLOW_MESSAGES[reason])
  }
}

const UNREADABLE_WORKFLOW_MESSAGES: Record<
  UnreadableWorkflowError['reason'],
  string
> = {
  empty: 'Workflow content is missing or empty',
  unparseable: 'Workflow content is not valid JSON',
  'not-object': 'Workflow content is not a JSON object',
}

function parseStoredWorkflow(workflow: ComfyWorkflow): ComfyWorkflowJSON {
  const content = workflow.originalContent
  const parsed = content?.trim() ? parseContent(content, workflow) : undefined
  if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
    return parsed as ComfyWorkflowJSON
  }
  throw unreadable(parsed === undefined ? 'empty' : 'not-object', workflow)
}

function parseContent(content: string, workflow: ComfyWorkflow): unknown {
  try {
    return JSON.parse(content)
  } catch {
    throw unreadable('unparseable', workflow)
  }
}

function unreadable(
  reason: UnreadableWorkflowError['reason'],
  workflow: ComfyWorkflow,
): UnreadableWorkflowError {
  const error = new UnreadableWorkflowError(reason, workflow.path)
  reportUnreadableContent(error, workflow)
  return error
}

function reportUnreadableContent(
  error: UnreadableWorkflowError,
  workflow: ComfyWorkflow,
): void {
  try {
    reportWorkflowStateAnomaly(error.message, 'ComfyWorkflow.load', workflow)
  } catch (devAssertion) {
    console.warn('Unreadable stored workflow', devAssertion)
  }
}

/** i18n keys for the dialog shown when a workflow is saved without a name. */
export interface SaveNamePrompt {
  title: string
  message: string
}

/**
 * The serialized state to persist. An unloaded workflow has no state, and
 * `JSON.stringify(null)` would overwrite the stored file with `null`.
 */
function requireActiveStateForSave(
  workflow: ComfyWorkflow,
  method: string,
): ComfyWorkflowJSON {
  const state = workflow.activeState
  if (state) return state
  reportWorkflowStateAnomaly(
    'Workflow saved without an active state',
    method,
    workflow,
  )
  throw new Error('Cannot save a workflow before it is loaded')
}

async function loadStoredWorkflowContent(
  workflow: ComfyWorkflow,
  runtime: WorkflowRuntime,
  force: boolean,
  isCurrent: () => boolean,
): Promise<boolean> {
  if (workflow.isTemporary || (!force && workflow.isLoaded)) return true

  workflow.isLoading = true
  try {
    const remote = await runtime.loadRemote?.(workflow, { isCurrent })
    const content =
      remote?.content ?? (await readUserFileContent(workflow.path))
    if (!isCurrent()) return false
    workflow.content = content
    workflow.originalContent = content
    if (remote) {
      workflow.lastModified = remote.lastModified
      remote.applyMetadata()
    }
    return true
  } finally {
    workflow.isLoading = false
  }
}

function applyLoadedDraft(
  workflow: ComfyWorkflow,
  runtime: WorkflowRuntime,
  initialState: ComfyWorkflowJSON,
  draft: ReturnType<typeof readUsableDraft>,
): void {
  workflow.hasForeignDraft = false
  workflow.loadedDraftBaseFingerprint = undefined
  if (!draft?.state || !draft.content || !workflow.changeTracker) return
  if (
    (getLegacyWorkflowId(initialState.id) ||
      initialState.id === '00000000-0000-0000-0000-000000000000') &&
    draft.baseFingerprint &&
    workflow.originalContent &&
    uuidv5(workflow.originalContent, uuidv5.URL) !== draft.baseFingerprint
  ) {
    workflow.hasForeignDraft = true
    return
  }
  workflow.loadedDraftBaseFingerprint = draft.baseFingerprint
  const overlay = applySavedViewStateFallback(
    initialState,
    draft.state,
    draft.content,
  )
  if (!overlay.state || !overlay.content) return
  const state = withTabId(overlay.state, initialState)
  const draftId: unknown = overlay.state.id
  if (state !== overlay.state && typeof draftId === 'string') {
    workflow.legacyId ??= getLegacyWorkflowId(draftId)
  }
  workflow.changeTracker.activeState = state
  workflow.content =
    state === overlay.state ? overlay.content : JSON.stringify(state)
  workflow._isModified =
    draft.isModified ?? !draftMatchesSavedFile(runtime, initialState, state)
  runtime.markDraftUsed(runtime.getDraftKey(workflow))
}

function reconcilePostSaveDraft(
  workflow: ComfyWorkflow,
  runtime: WorkflowRuntime,
  tracker: WorkflowChangeTracker,
  draftScope: string,
  preSaveDraftKey: string,
): void {
  if (draftScope !== runtime.getDraftScope()) return
  const postSaveDraftKey = runtime.getDraftKey(workflow)
  if (!workflow.isModified) {
    runtime.removeDraft(postSaveDraftKey)
    workflow.hasForeignDraft = false
    if (preSaveDraftKey !== postSaveDraftKey) {
      runtime.removeDraft(preSaveDraftKey)
    }
    return
  }
  if (!runtime.isDraftPersistenceEnabled()) return
  const saved = runtime.saveDraft(workflow, tracker.activeState)
  if (saved) workflow.hasForeignDraft = false
  if (saved && preSaveDraftKey !== postSaveDraftKey) {
    runtime.removeDraft(preSaveDraftKey)
  }
}

export class ComfyWorkflow extends UserFile {
  static readonly basePath: string = 'workflows/'
  readonly tintCanvasBg?: string
  /** Unique, stable identity for this workflow instance in the current session. */
  readonly instanceId = generateUUID()

  /**
   * The change tracker for the workflow. Non-reactive raw object.
   */
  changeTracker: WorkflowChangeTracker | null = null

  get graph(): Raw<LGraph> | null {
    return ownedGraphOf(this).value
  }
  /**
   * Whether the workflow has been modified comparing to the initial state.
   */
  _isModified: boolean = false
  /**
   * Warnings deferred from load time, shown when the workflow is first focused.
   */
  pendingWarnings: PendingWarnings | null = null
  /**
   * Initial app mode derived from the serialized workflow (extra.linearMode).
   * - `undefined`: not yet resolved (first load hasn't happened)
   * - `null`: resolved, but no mode was set (never builder-saved)
   * - `AppMode`: resolved to a specific mode
   */
  initialMode: AppMode | null | undefined = undefined
  /**
   * Current app mode set by the user during the session.
   * Takes precedence over initialMode when present.
   */
  activeMode: AppMode | null = null
  shareId?: string
  searchId?: string
  searchSessionId?: string
  templateName?: string
  legacyId?: string
  hasForeignDraft = false
  loadedDraftBaseFingerprint?: string
  readonly saveNamePrompt: SaveNamePrompt = {
    title: 'workflowService.saveWorkflow',
    message: 'workflowService.enterFilenamePrompt',
  }
  /**
   * @param options The path, modified, and size of the workflow.
   * Note: path is the full path, including the 'workflows/' prefix.
   */
  constructor(options: { path: string; modified: number; size: number }) {
    super(options.path, options.modified, options.size)
  }

  override get key() {
    return this.path.substring(ComfyWorkflow.basePath.length)
  }

  get activeState(): ComfyWorkflowJSON | null {
    return this.changeTracker?.activeState ?? null
  }

  get initialState(): ComfyWorkflowJSON | null {
    return this.changeTracker?.initialState ?? null
  }

  get insertionState(): ComfyWorkflowJSON | null {
    return this.initialState
  }

  override get isLoaded(): boolean {
    return this.changeTracker !== null
  }

  override get isModified(): boolean {
    return this._isModified
  }

  override set isModified(value: boolean) {
    this._isModified = value
  }

  /**
   * Load the workflow content from remote storage. Directly returns the loaded
   * workflow if the content is already loaded.
   *
   * @param force Whether to force loading the content even if it is already loaded.
   * @returns this
   */
  override load({
    force = false,
    contentTimeoutMs,
  }: { force?: boolean; contentTimeoutMs?: number } = {}): Promise<
    this & LoadedComfyWorkflow
  > {
    const key = toRaw(this)
    const load =
      (!force && pendingLoads.get(key)) || startSharedLoad(this, force)
    return awaitSharedLoad(load, contentTimeoutMs) as Promise<
      this & LoadedComfyWorkflow
    >
  }

  /** Take ownership of `graph`, disposing any previously owned instance. */
  adoptGraph(graph: LGraph): void {
    const owned = ownedGraphOf(this)
    if (owned.value === graph) return
    const previous = owned.value
    owned.value = markRaw(graph)
    if (previous) disposeRootGraph(previous)
  }

  /** Dispose the owned graph instance and its per-root store state. */
  releaseGraph(): void {
    const owned = ownedGraphOf(this)
    const graph = owned.value
    owned.value = null
    if (graph) disposeRootGraph(graph)
  }

  override unload(): void {
    pendingLoads.delete(toRaw(this))
    const rootGraphId = this.changeTracker?.activeState.id
    if (rootGraphId) workflowRuntime().forgetNodeHistories(rootGraphId)
    try {
      this.releaseGraph()
    } finally {
      this.changeTracker = null
      this.activeMode = null
      this.searchId = undefined
      this.searchSessionId = undefined
      this.templateName = undefined
      super.unload()
    }
  }

  override async save({
    overwrite,
  }: Pick<UserFileSaveOptions, 'overwrite'> = {}): Promise<UserFile> {
    const tracker = this.changeTracker
    const content = JSON.stringify(
      requireActiveStateForSave(this, 'ComfyWorkflow.save'),
    )
    const savedState: ComfyWorkflowJSON = JSON.parse(content)
    const runtime = workflowRuntime()
    const draftScope = runtime.getDraftScope()
    const preSaveDraftKey = runtime.getDraftKey(this)
    this.content = content
    const remote = await runtime.saveRemote?.(this, savedState, content)
    const savedFile = remote
      ? undefined
      : await super.save({ force: true, overwrite })
    if (remote) {
      this.lastModified = remote.lastModified
      this.size = remote.size
      this.originalContent = content
    }
    if (!tracker || this.changeTracker !== tracker) return savedFile ?? this

    if (isCanvasOwner(tracker)) tracker.captureCanvasState()
    tracker.initialState = savedState
    this.isModified = !runtime.graphEqual(savedState, tracker.activeState)
    reconcilePostSaveDraft(this, runtime, tracker, draftScope, preSaveDraftKey)
    return savedFile ?? this
  }

  /**
   * Save the workflow as a new file.
   * @param path The path to save the workflow to. Note: with 'workflows/' prefix.
   * @returns this
   */
  override async saveAs(path: string) {
    this.content = JSON.stringify(
      requireActiveStateForSave(this, 'ComfyWorkflow.saveAs'),
    )
    const result = await super.saveAs(path)
    workflowRuntime().removeDraft(path)
    return result
  }

  override async rename(newPath: string): Promise<UserFile> {
    if (this.isTemporary) {
      return super.rename(newPath)
    }
    const remote = await workflowRuntime().renameRemote?.(this, newPath)
    if (remote) {
      this.updatePath(newPath)
      this.lastModified = remote.lastModified
      return this
    }
    return super.rename(newPath)
  }

  override async delete(): Promise<void> {
    if (this.isTemporary) return
    if (await workflowRuntime().deleteRemote?.(this)) return
    return super.delete()
  }

  async promptSave(): Promise<string | null> {
    return workflowRuntime().promptSave(this)
  }
}

export interface LoadedComfyWorkflow extends ComfyWorkflow {
  isLoaded: true
  originalContent: string
  content: string
  changeTracker: WorkflowChangeTracker
  initialState: ComfyWorkflowJSON
  insertionState: ComfyWorkflowJSON
  activeState: ComfyWorkflowJSON
}
