import { markRaw, shallowRef, toRaw } from 'vue'
import type { Raw, ShallowRef } from 'vue'

import { assert } from '@/base/assert'
import type { LGraph } from '@/lib/litegraph/src/LGraph'
import { withGraphIntentSourceForRootGraph } from '@/lib/litegraph/src/graphIntents'
import type { ExecutedWsMessage } from '@comfyorg/api-client/executionTypes'
import { UserFile } from '@/stores/userFileStore'
import type { UserFileSaveOptions } from '@/stores/userFileStore'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import type { NodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { AppMode } from '@comfyorg/graph-model/appMode'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import {
  bindCanvasTracker,
  isCanvasOwner
} from '@/platform/workflow/core/canvasTrackerOwnership'
import { getLegacyWorkflowId } from '@/platform/workflow/core/utils/workflowId'
import { generateUUID, isValidUuid } from '@/utils/formatUtil'
import { reportError } from '@comfyorg/telemetry/reportError'
import { releaseRootGraph } from '@/core/graph/rootGraphRelease'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

const ownedGraphs = new WeakMap<ComfyWorkflow, ShallowRef<Raw<LGraph> | null>>()

function ownedGraphOf(workflow: ComfyWorkflow): ShallowRef<Raw<LGraph> | null> {
  const raw = toRaw(workflow)
  const existing = ownedGraphs.get(raw)
  if (existing) return existing
  const owned = shallowRef<Raw<LGraph> | null>(null)
  ownedGraphs.set(raw, owned)
  return owned
}
const pendingLoads = new WeakMap<ComfyWorkflow, Promise<LoadedComfyWorkflow>>()

/** Releases `graph`'s per-root state and clears it. */
export function disposeRootGraph(graph: LGraph): void {
  releaseRootGraph(toRootGraphId(graph.id))
  try {
    withGraphIntentSourceForRootGraph('load', graph, () => graph.clear())
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_disposing_workflow_graph'
    })
  }
}

export interface InputWidgetConfig {
  height?: number
  description?: string
}

type LinearInputId = WidgetId | NodeLocatorId | SerializedNodeId
type LinearOutputNodeId = SerializedNodeId
export type LinearInput = [LinearInputId, string, InputWidgetConfig?]

export interface LinearData {
  inputs: LinearInput[]
  outputs: LinearOutputNodeId[]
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
  prepareForSave(): void
  restore(): void
  updateModified(previousState?: ComfyWorkflowJSON): void
  captureCanvasState(): void
  squashState(): Promise<void>
  markModified(): void
  beginPreview(interrupt: () => void, rollback?: () => void): () => void
  checkState(): void
  updateState(
    source: ComfyWorkflowJSON[],
    target: ComfyWorkflowJSON[]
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
    initialState: ComfyWorkflowJSON
  ): WorkflowChangeTracker
  graphEqual(
    a: ComfyWorkflowJSON | null | undefined,
    b: ComfyWorkflowJSON | null | undefined
  ): boolean
}

interface WorkflowDraft {
  data: string
  updatedAt: number
}

/**
 * Runtime services a workflow needs while loading and saving. Registered by
 * the workflow store so this module does not depend on the change tracker,
 * draft persistence, or settings.
 */
export interface WorkflowRuntime {
  createChangeTracker(
    workflow: ComfyWorkflow,
    initialState: ComfyWorkflowJSON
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
    workflow: ComfyWorkflow
  ): Promise<{ content: string; lastModified: number } | null>
  saveRemote?(
    workflow: ComfyWorkflow,
    state: ComfyWorkflowJSON,
    content: string
  ): Promise<{ lastModified: number; size: number } | null>
  renameRemote?(
    workflow: ComfyWorkflow,
    newPath: string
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
    'Workflow runtime not registered; create workflows through the workflow store'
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
  content: string | null | undefined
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
  extra: Record<string, boolean | number | string | undefined> = {}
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
      originalContentKind: classifyWorkflowContent(workflow.originalContent)
    }),
    ...extra
  })
}

/**
 * The saved draft to overlay on a freshly loaded workflow, if there is a usable
 * one. A stale or unparseable draft is removed.
 */
function readUsableDraft(
  runtime: WorkflowRuntime,
  workflow: ComfyWorkflow
): { state: ComfyWorkflowJSON; content: string } | null {
  const draftKey = runtime.getDraftKey(workflow)
  const draft = runtime.getDraft(draftKey)
  if (!draft) return null
  if (draft.updatedAt < workflow.lastModified) {
    runtime.removeDraft(draftKey)
    return null
  }
  try {
    return { state: JSON.parse(draft.data), content: draft.data }
  } catch (err) {
    console.warn('Failed to parse workflow draft, clearing it', err)
    runtime.removeDraft(draftKey)
    return null
  }
}

function readDraftContent(workflow: ComfyWorkflow): string | undefined {
  const runtime = workflowRuntime()
  if (!runtime.isDraftPersistenceEnabled()) return
  const draft = runtime.getDraft(runtime.getDraftKey(workflow))
  if (!draft || draft.updatedAt < workflow.lastModified) return
  return draft.data
}

function parseGraphId(content: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(content)
    if (typeof parsed !== 'object' || parsed === null || !('id' in parsed))
      return
    return isValidUuid(parsed.id) ? parsed.id : undefined
  } catch {
    return
  }
}

function withTabId(
  draft: ComfyWorkflowJSON,
  tab: ComfyWorkflowJSON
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
  draft: ComfyWorkflowJSON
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
    readonly workflowPath: string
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
  'not-object': 'Workflow content is not a JSON object'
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
  workflow: ComfyWorkflow
): UnreadableWorkflowError {
  const error = new UnreadableWorkflowError(reason, workflow.path)
  reportUnreadableContent(error, workflow)
  return error
}

function reportUnreadableContent(
  error: UnreadableWorkflowError,
  workflow: ComfyWorkflow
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
  method: string
): ComfyWorkflowJSON {
  const state = workflow.activeState
  if (state) return state
  reportWorkflowStateAnomaly(
    'Workflow saved without an active state',
    method,
    workflow
  )
  throw new Error('Cannot save a workflow before it is loaded')
}

async function loadStoredWorkflowContent(
  workflow: ComfyWorkflow,
  runtime: WorkflowRuntime,
  force: boolean,
  loadUserData: () => Promise<unknown>
): Promise<void> {
  if (workflow.isTemporary || (!force && workflow.content !== null)) {
    await loadUserData()
    return
  }
  workflow.isLoading = true
  try {
    const remote = await runtime.loadRemote?.(workflow)
    if (!remote) {
      await loadUserData()
      return
    }
    workflow.content = remote.content
    workflow.originalContent = remote.content
    workflow.lastModified = remote.lastModified
  } finally {
    workflow.isLoading = false
  }
}

function applyLoadedDraft(
  workflow: ComfyWorkflow,
  runtime: WorkflowRuntime,
  initialState: ComfyWorkflowJSON,
  draft: ReturnType<typeof readUsableDraft>
): void {
  if (!draft?.state || !draft.content || !workflow.changeTracker) return
  const state = withTabId(draft.state, initialState)
  const draftId: unknown = draft.state.id
  if (state !== draft.state && typeof draftId === 'string') {
    workflow.legacyId ??= getLegacyWorkflowId(draftId)
  }
  workflow.changeTracker.activeState = state
  workflow.content =
    state === draft.state ? draft.content : JSON.stringify(state)
  workflow._isModified = !draftMatchesSavedFile(runtime, initialState, state)
  runtime.markDraftUsed(runtime.getDraftKey(workflow))
}

function reconcilePostSaveDraft(
  workflow: ComfyWorkflow,
  runtime: WorkflowRuntime,
  tracker: WorkflowChangeTracker,
  draftScope: string,
  preSaveDraftKey: string
): void {
  if (draftScope !== runtime.getDraftScope()) return
  const postSaveDraftKey = runtime.getDraftKey(workflow)
  if (!workflow.isModified) {
    runtime.removeDraft(postSaveDraftKey)
    if (preSaveDraftKey !== postSaveDraftKey) {
      runtime.removeDraft(preSaveDraftKey)
    }
    return
  }
  if (!runtime.isDraftPersistenceEnabled()) return
  const saved = runtime.saveDraft(workflow, tracker.activeState)
  if (saved && preSaveDraftKey !== postSaveDraftKey) {
    runtime.removeDraft(preSaveDraftKey)
  }
}

export class ComfyWorkflow extends UserFile {
  static readonly basePath: string = 'workflows/'
  readonly tintCanvasBg?: string
  /** Unique, stable identity for this workflow instance in the current session. */
  readonly instanceId = generateUUID()
  private storedGraphId?: string | null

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
  legacyId?: string
  readonly saveNamePrompt: SaveNamePrompt = {
    title: 'workflowService.saveWorkflow',
    message: 'workflowService.enterFilenamePrompt'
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
  override load({ force = false }: { force?: boolean } = {}): Promise<
    this & LoadedComfyWorkflow
  > {
    const key = toRaw(this)
    const pending = force ? undefined : pendingLoads.get(key)
    if (pending) return pending as Promise<this & LoadedComfyWorkflow>
    const loading = (async () => {
      if (!force && this.isLoaded && this.changeTracker) {
        return this as this & LoadedComfyWorkflow
      }

      const runtime = workflowRuntime()
      const draft =
        !force && runtime.isDraftPersistenceEnabled()
          ? readUsableDraft(runtime, this)
          : null

      await loadStoredWorkflowContent(this, runtime, force, () =>
        super.load({ force })
      )

      const initialState = parseStoredWorkflow(this)
      const previousTracker = this.changeTracker
      this.changeTracker = markRaw(
        runtime.createChangeTracker(this, initialState)
      )
      if (previousTracker && isCanvasOwner(previousTracker))
        bindCanvasTracker(this.changeTracker)
      applyLoadedDraft(this, runtime, initialState, draft)
      return this as this & LoadedComfyWorkflow
    })()
    if (force) return loading
    const shared = loading.finally(() => {
      if (pendingLoads.get(key) === shared) pendingLoads.delete(key)
    })
    pendingLoads.set(key, shared)
    return shared
  }

  get graphId(): string | undefined {
    if (this.changeTracker?.activeState.id)
      return this.changeTracker.activeState.id
    if (this.storedGraphId === undefined) {
      const content = readDraftContent(this) ?? this.originalContent
      if (content) this.storedGraphId = parseGraphId(content) ?? null
    }
    return this.storedGraphId ?? undefined
  }

  async readStoredContent(): Promise<void> {
    await loadStoredWorkflowContent(this, workflowRuntime(), false, () =>
      super.load()
    )
    if (this.changeTracker) return
    const content = readDraftContent(this) ?? this.originalContent ?? ''
    this.storedGraphId = parseGraphId(content) ?? null
    super.unload()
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
      this.storedGraphId = undefined
      super.unload()
    }
  }

  override async save({
    overwrite
  }: Pick<UserFileSaveOptions, 'overwrite'> = {}): Promise<UserFile> {
    const tracker = this.changeTracker
    const content = JSON.stringify(
      requireActiveStateForSave(this, 'ComfyWorkflow.save')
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
      requireActiveStateForSave(this, 'ComfyWorkflow.saveAs')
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
  activeState: ComfyWorkflowJSON
}
