import { ref } from 'vue'
import type { Ref } from 'vue'

import {
  applyCommandBufferToGraph,
  applyDirectPersistedWritesToGraph,
  clearMigrationTrackingForWorld,
  isGraphMutatingOp,
  syncGraphToWorld
} from './hostAdapter'
import type {
  ApplyCommandBufferOptions,
  ApplyCommandBufferResult,
  EcsHostGraphLike,
  EcsHostServices,
  RemovedPersistedEntry
} from './hostAdapter'
import { runEcsPromptPipeline } from './promptPipeline'
import type {
  EcsPromptPipelineResult,
  RunEcsPromptPipelineOptions
} from './promptPipeline'
import { EcsRegistries } from './registries'
import type {
  EcsRegistriesDiagnostics,
  KeybindingConflict,
  RegisteredSystem
} from './registries'
import {
  Assets,
  Defs,
  Dialog,
  ExecState,
  Models,
  NodeBounds,
  NodeMeta,
  NodeMode,
  NodePreview,
  NodeProgress,
  QueueStatus,
  RemoteConfig,
  Selection,
  Settings,
  Storage,
  Toast,
  WORKSPACE,
  Widgets
} from './tokens'
import type {
  ActionToken,
  AssetsResource,
  BackendMessagePayload,
  CommandToken,
  DeferredCommandBuffer,
  DefsResource,
  DialogResource,
  DocumentUid,
  EcsExtensionDefinition,
  EditSource,
  ExecStateValue,
  ExecutionEventMap,
  GroupId,
  JsonValue,
  LinkRecord,
  ModelsResource,
  NodeBoundsValue,
  NodeDefSummary,
  NodeExecutionMode,
  NodeId,
  NodeMetaValue,
  NodePresentationSpec,
  NodePreviewValue,
  NodeProgressValue,
  PromptTransformInput,
  QueueStatusResource,
  RemoteConfigResource,
  SelectionValue,
  SettingToken,
  SettingsResource,
  SidebarTabContext,
  StorageResource,
  StorageToken,
  ThemeTokens,
  ToastMessage,
  ToastResource,
  Unsubscribe,
  WidgetPresentationSpec,
  WidgetValue,
  WorldReader
} from './types'
import { EcsCommandBuffer, EcsWorld } from './world'
import type {
  DeferredCommandOp,
  MergedAppChrome,
  ResolvedNodeBadge
} from './world'

const DEFAULT_THEME_TOKENS: ThemeTokens = Object.freeze({
  surface: 'var(--comfy-menu-bg, #222222)',
  surfaceHover: 'var(--comfy-input-bg, #333333)',
  border: 'var(--border-color, #444444)',
  text: 'var(--fg-color, #ffffff)',
  textMuted: 'var(--descrip-text, #999999)',
  accent: 'var(--p-primary-color, #3b82f6)'
})

const MAX_AUDIT_LOG_ENTRIES = 200

export interface AuditedEditEntry {
  readonly packId: string
  readonly reason: string
  readonly tick: number
  readonly timestamp: number
}

export interface EcsRuntimeDiagnostics {
  readonly revision: number
  readonly tick: number
  readonly docUid: DocumentUid
  readonly hasGraph: boolean
  readonly entities: {
    readonly nodes: number
    readonly groups: number
    readonly links: number
  }
  readonly registries: EcsRegistriesDiagnostics
  readonly auditedEdits: readonly AuditedEditEntry[]
  readonly keybindingConflicts: readonly KeybindingConflict[]
}

export interface EcsWorldNodeSnapshot {
  readonly id: NodeId
  readonly meta?: NodeMetaValue
  readonly mode?: NodeExecutionMode
  readonly bounds?: NodeBoundsValue
  readonly widgets?: Readonly<Record<string, WidgetValue>>
  readonly badges: readonly ResolvedNodeBadge[]
  readonly presentation: NodePresentationSpec
  readonly widgetPresentation: Readonly<Record<string, WidgetPresentationSpec>>
  readonly execState?: ExecStateValue
  readonly preview?: NodePreviewValue
  readonly progress?: NodeProgressValue
}

export interface EcsWorldSnapshot {
  readonly docUid: DocumentUid
  readonly tick: number
  readonly revision: number
  readonly nodes: readonly EcsWorldNodeSnapshot[]
  readonly groups: readonly GroupId[]
  readonly links: readonly LinkRecord[]
  readonly selection?: SelectionValue
  readonly appChrome: MergedAppChrome
  readonly queueStatus: QueueStatusResource
}

export interface EcsRuntimeOptions {
  readonly docUid?: DocumentUid
  readonly onError?: (packId: string, area: string, error: unknown) => void
}

export interface EcsDevGlobal {
  readonly runtime: EcsExtensionRuntime
  registerExtension(def: EcsExtensionDefinition): Unsubscribe
  unregisterExtension(packId: string): boolean
  syncAndTick(source?: EditSource): void
  dispatchCommand(
    commandId: string | CommandToken,
    args?: unknown
  ): Promise<boolean>
  dispatchAction<Payload>(
    actionTokenOrId: ActionToken<Payload> | string,
    payload: Payload,
    opts?: { readonly coalesceKey?: string }
  ): Promise<boolean>
  dispatchExecutionEvent<K extends keyof ExecutionEventMap>(
    kind: K,
    payload: ExecutionEventMap[K]
  ): void
  dispatchBackendMessage(event: string, data: unknown): void
  getDiagnostics(): EcsRuntimeDiagnostics
  getWorldSnapshot(): EcsWorldSnapshot
}

declare global {
  interface Window {
    __comfyExtEcs?: EcsDevGlobal
  }
}

interface PendingEditRequest {
  readonly packId: string
  readonly reason: string
  readonly fn: (cmd: DeferredCommandBuffer) => void
}

function createInitialQueueStatus(): QueueStatusResource {
  return {
    pending: 0,
    running: 0,
    isExecuting: false
  }
}

function createDefaultModelsResource(): ModelsResource {
  return {
    async list() {
      return []
    },
    async folders() {
      return []
    }
  }
}

function createDefaultAssetsResource(): AssetsResource {
  return {
    async upload() {
      return undefined
    },
    url(route: string) {
      return route
    },
    assetUrl(route: string) {
      return route
    },
    fetch(route: string, init?: RequestInit) {
      return globalThis.fetch(route, init)
    }
  }
}

function createDefaultRemoteConfigResource(): RemoteConfigResource {
  const flags: Readonly<Record<string, JsonValue>> = {}
  return {
    isCloud: false,
    distribution: 'oss',
    apiBaseUrl: '',
    flags,
    getFlag(key: string) {
      return flags[key]
    }
  }
}

function summarizeHostNodeDef(
  node: EcsHostGraphLike['nodes'][number]
): NodeDefSummary | undefined {
  if (node.nodeData) {
    return {
      type: node.nodeData.name ?? node.type,
      isOutputNode: Boolean(node.nodeData.output_node ?? node.isOutputNode),
      displayName: node.nodeData.display_name,
      category: node.nodeData.category,
      description: node.nodeData.description
    }
  }
  if (node.isOutputNode !== undefined) {
    return {
      type: node.type,
      isOutputNode: node.isOutputNode,
      displayName: node.title
    }
  }
  return undefined
}

function createGraphFallbackDefsResource(
  getGraph: () => EcsHostGraphLike | undefined
): DefsResource {
  return {
    get(type: string): NodeDefSummary | undefined {
      const graph = getGraph()
      if (!graph) return undefined
      for (const node of graph.nodes) {
        if (node.type !== type) continue
        const summary = summarizeHostNodeDef(node)
        if (summary) return summary
      }
      return undefined
    },
    list(): readonly NodeDefSummary[] {
      const graph = getGraph()
      if (!graph) return []
      const seen = new Set<string>()
      const out: NodeDefSummary[] = []
      for (const node of graph.nodes) {
        if (seen.has(node.type)) continue
        const summary = summarizeHostNodeDef(node)
        if (summary) {
          seen.add(node.type)
          out.push(summary)
        }
      }
      return out
    }
  }
}

function createInMemoryStorageResource(): StorageResource {
  const backing = new Map<string, unknown>()
  return {
    async get<T>(token: StorageToken<T>): Promise<T> {
      if (backing.has(token.key)) {
        const parsed = token.schema.parse(backing.get(token.key))
        if (parsed.ok) return parsed.value
      }
      return token.defaultValue
    },
    async set<T>(token: StorageToken<T>, value: T): Promise<boolean> {
      const parsed = token.schema.parse(value)
      if (!parsed.ok) return false
      backing.set(token.key, parsed.value)
      return true
    },
    async remove(key: string): Promise<boolean> {
      return backing.delete(key)
    },
    async list(prefix?: string): Promise<readonly string[]> {
      const keys = [...backing.keys()]
      return prefix ? keys.filter((k) => k.startsWith(prefix)) : keys
    }
  }
}

/**
 * Orchestrates `EcsWorld`, `EcsRegistries`, and the host graph adapter with
 * reactive Vue revision tracking, compile-time + runtime phase isolation,
 * bounded re-entry, and zero-leak pack teardown.
 */
export class EcsExtensionRuntime {
  readonly world: EcsWorld
  readonly registries: EcsRegistries
  readonly revision: Ref<number> = ref(0)

  private graph: EcsHostGraphLike | undefined
  private services: EcsHostServices | undefined
  private readonly auditedEdits: AuditedEditEntry[] = []
  private readonly worldChangeListeners = new Set<
    (world: WorldReader) => void
  >()
  private readonly defaultStorage: StorageResource
  private isTicking = false
  private pendingTickSource: EditSource | undefined

  constructor(options?: EcsRuntimeOptions) {
    this.world = new EcsWorld(options?.docUid)
    this.registries = new EcsRegistries({
      world: this.world,
      onError: options?.onError
    })
    this.defaultStorage = createInMemoryStorageResource()
    this.installBuiltInResources()
  }

  // -------------------------------------------------------------------------
  // Built-in Resource Wiring
  // -------------------------------------------------------------------------

  private createSettingsResource(): SettingsResource {
    return (
      this.services?.settings ?? {
        get: <T>(token: SettingToken<T>): T =>
          this.registries.getSetting(token),
        getRaw: (id: string): JsonValue | undefined =>
          this.registries.getSettingRaw(id) as JsonValue | undefined,
        set: async <T>(token: SettingToken<T>, value: T): Promise<void> => {
          this.registries.setSetting(token, value)
          this.bumpRevision()
        }
      }
    )
  }

  private createAssetsResource(): AssetsResource {
    return this.services?.assets ?? createDefaultAssetsResource()
  }

  private createStorageResource(): StorageResource {
    return this.services?.storage ?? this.defaultStorage
  }

  private createUiResources(): {
    readonly toast: ToastResource
    readonly dialog: DialogResource
  } {
    const toast: ToastResource = {
      show: (message: ToastMessage) => {
        this.services?.notify?.(message)
      }
    }
    const dialog: DialogResource = {
      open: (spec) => this.services?.openDialog?.(spec) ?? { close() {} },
      prompt: async (options) =>
        this.services?.promptDialog
          ? this.services.promptDialog(options)
          : undefined,
      confirm: async (options) =>
        this.services?.confirmDialog
          ? this.services.confirmDialog(options)
          : false
    }
    return { toast, dialog }
  }

  private hydratePackResourcesAndSettings(): void {
    for (const { token } of this.registries.resources.values()) {
      if (!this.world.hasResource(token) && token.defaultValue) {
        this.world.setResource(token, token.defaultValue())
      }
    }
    for (const { token } of this.registries.listSettings()) {
      this.world.setSettingValue(token, this.registries.getSetting(token), {
        markChanged: false
      })
    }
  }

  private installBuiltInResources(): void {
    const { toast, dialog } = this.createUiResources()

    this.world.setResource(Settings, this.createSettingsResource())
    this.world.setResource(
      Models,
      this.services?.models ?? createDefaultModelsResource()
    )
    this.world.setResource(Assets, this.createAssetsResource())
    if (!this.world.hasResource(QueueStatus)) {
      this.world.setResource(QueueStatus, createInitialQueueStatus())
    }
    this.world.setResource(Toast, toast)
    this.world.setResource(Dialog, dialog)
    this.world.setResource(Storage, this.createStorageResource())
    this.world.setResource(
      RemoteConfig,
      this.services?.remoteConfig ?? createDefaultRemoteConfigResource()
    )
    this.world.setResource(
      Defs,
      this.services?.defs ?? createGraphFallbackDefsResource(() => this.graph)
    )

    this.hydratePackResourcesAndSettings()
  }

  // -------------------------------------------------------------------------
  // Reactive Revision & Subscriptions
  // -------------------------------------------------------------------------

  private bumpRevision(): void {
    this.revision.value += 1
    if (this.worldChangeListeners.size > 0) {
      const reader = this.world.createWorldReader()
      for (const listener of this.worldChangeListeners) {
        try {
          listener(reader)
        } catch (error) {
          this.registries.reportError('host', 'runtime.onWorldChange', error)
        }
      }
    }
  }

  onWorldChange(listener: (world: WorldReader) => void): Unsubscribe {
    this.worldChangeListeners.add(listener)
    return () => {
      this.worldChangeListeners.delete(listener)
    }
  }

  getThemeTokens(): ThemeTokens {
    return this.services?.getThemeTokens?.() ?? DEFAULT_THEME_TOKENS
  }

  onThemeChange(listener: (theme: ThemeTokens) => void): Unsubscribe {
    if (this.services?.onThemeChange) {
      return this.services.onThemeChange(listener)
    }
    return () => {}
  }

  getAttachedGraph(): EcsHostGraphLike | undefined {
    return this.graph
  }

  /** Creates a live interactive context for mounting `SidebarTabSpec` panels. */
  createSidebarTabContext(): SidebarTabContext {
    const getDocUid = () => this.world.docUid
    const getTheme = () => this.getThemeTokens()
    return {
      get docUid() {
        return getDocUid()
      },
      get theme(): ThemeTokens {
        return getTheme()
      },
      getWorld: () => this.world.createWorldReader(),
      onWorldChange: (listener) => this.onWorldChange(listener),
      onThemeChange: (listener) => this.onThemeChange(listener),
      dispatchAction: (action, payload, opts) =>
        this.dispatchAction(action, payload, opts),
      runCommand: (fn, opts) => {
        const cmdBuffer = new EcsCommandBuffer()
        fn(cmdBuffer.asEditCommandSurface())
        if (cmdBuffer.length > 0) {
          this.applyBufferedCommands(cmdBuffer, {
            label: opts?.label ?? 'ECS Sidebar Command',
            coalesceKey: opts?.coalesceKey
          })
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Graph Attachment Lifecycle
  // -------------------------------------------------------------------------

  attachGraph(
    graph: EcsHostGraphLike,
    services?: EcsHostServices,
    opts?: { readonly docUid?: DocumentUid }
  ): void {
    this.graph = graph
    this.services = services
    const docUid =
      opts?.docUid ?? (`doc:${graph.id ?? 'default'}` as DocumentUid)
    clearMigrationTrackingForWorld(this.world)
    this.world.resetDocument(docUid)
    this.world.setResource(QueueStatus, createInitialQueueStatus())
    this.installBuiltInResources()
    this.syncAndTick('load')
  }

  detachGraph(): void {
    this.graph = undefined
    this.services = undefined
    clearMigrationTrackingForWorld(this.world)
    this.world.resetDocument('doc:detached' as DocumentUid)
    this.world.setResource(QueueStatus, createInitialQueueStatus())
    this.installBuiltInResources()
    this.bumpRevision()
  }

  // -------------------------------------------------------------------------
  // Extension Registration & Teardown
  // -------------------------------------------------------------------------

  private hydrateExtensionDefaults(def: EcsExtensionDefinition): void {
    for (const setting of def.settings ?? []) {
      this.world.setSettingValue(setting, this.registries.getSetting(setting), {
        markChanged: false
      })
    }
    for (const resource of def.resources ?? []) {
      if (!this.world.hasResource(resource) && resource.defaultValue) {
        this.world.setResource(resource, resource.defaultValue())
      }
    }
  }

  private invokeExtensionSetup(
    def: EcsExtensionDefinition,
    signal: AbortSignal
  ): void {
    if (!def.setup) return
    try {
      const result = def.setup({
        signal,
        resource: (token) => this.world.resource(token)
      })
      if (result && typeof result.then === 'function') {
        void result.catch((error: unknown) => {
          this.registries.reportError(def.id, 'setup', error)
        })
      }
    } catch (error) {
      this.registries.reportError(def.id, 'setup', error)
    }
  }

  private runPostRegisterPass(packId: string): void {
    if (!this.graph) {
      this.runPresentPass(false)
      return
    }
    this.syncGraphNow()
    const packLoadSystems = this.registries
      .listSystems('load')
      .filter((sys) => sys.packId === packId)
    if (packLoadSystems.length > 0) {
      this.runLoadSystems(packLoadSystems)
    }
    this.runPresentPass(true)
  }

  registerExtension(def: EcsExtensionDefinition): Unsubscribe {
    const signal = this.registries.registerDefinition(def)
    this.hydrateExtensionDefaults(def)
    this.invokeExtensionSetup(def, signal)
    this.runPostRegisterPass(def.id)
    this.bumpRevision()
    return () => {
      this.unregisterExtension(def.id)
    }
  }

  unregisterExtension(packId: string): boolean {
    const removed = this.registries.unregisterPack(packId, this.world)
    this.bumpRevision()
    return removed
  }

  // -------------------------------------------------------------------------
  // Core Phase Execution (`load` -> `edit` -> `present`)
  // -------------------------------------------------------------------------

  private collectRemovedPersistedEntries(): RemovedPersistedEntry[] {
    const removed: RemovedPersistedEntry[] = []
    for (const { token } of this.registries.listComponents()) {
      if (!token.persist) continue
      const entities = this.world.getRemovedEntities(token.id)
      for (const entity of entities) {
        removed.push({ componentId: token.id, entity })
      }
    }
    return removed
  }

  private persistDirectWorldWrites(): void {
    if (!this.graph) return
    const changed = this.world.getChangedPersistedEntries()
    const removed = this.collectRemovedPersistedEntries()
    if (changed.length > 0 || removed.length > 0) {
      applyDirectPersistedWritesToGraph(this.graph, changed, removed)
    }
  }

  private runLoadSystems(
    systems: readonly RegisteredSystem<'load'>[]
  ): boolean {
    if (!this.graph) return false
    const cmdBuffer = new EcsCommandBuffer()
    const loadCtx = this.world.createLoadCtx(cmdBuffer)

    for (const sys of systems) {
      try {
        sys.run(loadCtx)
      } catch (error) {
        this.registries.reportError(sys.packId, `systems.load:${sys.id}`, error)
      }
    }

    this.persistDirectWorldWrites()

    const ops = cmdBuffer.drain()
    if (ops.length === 0) return false

    const result = applyCommandBufferToGraph(
      this.graph,
      this.world,
      ops,
      this.services,
      { label: 'ECS Extension Load', recordUndo: false }
    )
    if (!result.ok) {
      this.registries.reportError(
        'host',
        `load.flush:${result.code}`,
        result.message
      )
      return false
    }

    const mutatedGraph = ops.some(isGraphMutatingOp)
    if (mutatedGraph) {
      syncGraphToWorld(this.graph, this.world, this.registries, {
        advanceTick: true,
        services: this.services
      })
    }
    return mutatedGraph
  }

  private runEditSystemsOnce(
    source: EditSource,
    opts?: { readonly recordUndo?: boolean }
  ): { readonly appliedGraphMutation: boolean } {
    const systems = this.registries.listSystems('edit')
    if (systems.length === 0) {
      return { appliedGraphMutation: false }
    }

    const cmdBuffer = new EcsCommandBuffer()
    const editCtx = this.world.createEditCtx(source, cmdBuffer)

    for (const sys of systems) {
      try {
        sys.run(editCtx)
      } catch (error) {
        this.registries.reportError(sys.packId, `systems.edit:${sys.id}`, error)
      }
    }

    this.persistDirectWorldWrites()

    const ops = cmdBuffer.drain()
    if (ops.length === 0 || !this.graph) {
      return { appliedGraphMutation: false }
    }

    const result = applyCommandBufferToGraph(
      this.graph,
      this.world,
      ops,
      this.services,
      {
        label: 'ECS Extension Edit',
        recordUndo: opts?.recordUndo ?? source === 'local'
      }
    )

    if (!result.ok) {
      this.registries.reportError(
        'host',
        `edit.flush:${result.code}`,
        result.message
      )
      return { appliedGraphMutation: false }
    }

    return { appliedGraphMutation: ops.some(isGraphMutatingOp) }
  }

  private syncGraphNow(): void {
    if (!this.graph) return
    syncGraphToWorld(this.graph, this.world, this.registries, {
      advanceTick: true,
      services: this.services
    })
  }

  private collectPresentEditRequests(
    systems: readonly RegisteredSystem<'present'>[],
    allowRequestEdit: boolean
  ): PendingEditRequest[] {
    const pendingRequests: PendingEditRequest[] = []
    for (const sys of systems) {
      const ctx = this.world.createPresentCtx(
        sys.packId,
        allowRequestEdit
          ? (reason, fn) => {
              pendingRequests.push({ packId: sys.packId, reason, fn })
            }
          : undefined
      )
      try {
        sys.run(ctx)
      } catch (error) {
        this.registries.reportError(
          sys.packId,
          `systems.present:${sys.id}`,
          error
        )
      }
    }
    return pendingRequests
  }

  private recordAuditedEdit(req: PendingEditRequest): void {
    this.auditedEdits.push({
      packId: req.packId,
      reason: req.reason,
      tick: this.world.tick,
      timestamp: Date.now()
    })
    if (this.auditedEdits.length > MAX_AUDIT_LOG_ENTRIES) {
      this.auditedEdits.splice(
        0,
        this.auditedEdits.length - MAX_AUDIT_LOG_ENTRIES
      )
    }
  }

  private flushPresentEditRequests(
    pendingRequests: readonly PendingEditRequest[]
  ): void {
    const cmdBuffer = new EcsCommandBuffer()
    for (const req of pendingRequests) {
      this.recordAuditedEdit(req)
      try {
        req.fn(cmdBuffer)
      } catch (error) {
        this.registries.reportError(
          req.packId,
          `present.requestEdit:${req.reason}`,
          error
        )
      }
    }

    const ops = cmdBuffer.drain()
    if (ops.length === 0 || !this.graph) return

    const result = applyCommandBufferToGraph(
      this.graph,
      this.world,
      ops,
      this.services,
      { label: 'ECS Audited Present Edit', recordUndo: true }
    )
    if (!result.ok) {
      this.registries.reportError(
        'host',
        `present.requestEdit.flush:${result.code}`,
        result.message
      )
      return
    }

    if (ops.some(isGraphMutatingOp)) {
      this.syncGraphNow()
      // Final settle present pass without re-enabling requestEdit to avoid loops
      this.runPresentPass(false)
    }
  }

  private runPresentPass(allowRequestEdit: boolean): void {
    const systems = this.registries.listSystems('present')
    if (systems.length === 0) return

    const pendingRequests = this.collectPresentEditRequests(
      systems,
      allowRequestEdit
    )
    if (allowRequestEdit && pendingRequests.length > 0) {
      this.flushPresentEditRequests(pendingRequests)
    }
  }

  /**
   * Synchronizes the attached graph into `EcsWorld` and executes the appropriate
   * phase pipeline (`load` -> `edit` -> `present`) with bounded local re-entry.
   */
  syncAndTick(source: EditSource = 'local'): void {
    if (this.isTicking) {
      this.pendingTickSource = source
      return
    }

    this.isTicking = true
    try {
      this.executeSyncAndTick(source)
      while (this.pendingTickSource !== undefined) {
        const nextSource = this.pendingTickSource
        this.pendingTickSource = undefined
        this.executeSyncAndTick(nextSource)
      }
    } finally {
      this.isTicking = false
    }
  }

  private runNonLocalSyncPass(source: 'load' | 'remote'): void {
    this.syncGraphNow()
    if (source === 'load') {
      this.runLoadSystems(this.registries.listSystems('load'))
    }
    const { appliedGraphMutation } = this.runEditSystemsOnce(source, {
      recordUndo: false
    })
    if (appliedGraphMutation) {
      this.syncGraphNow()
    }
    this.runPresentPass(true)
    this.bumpRevision()
  }

  private runLocalSyncPass(): void {
    // source === 'local': bounded re-entry up to MAX_LOCAL_EDIT_PASSES (4)
    this.world.resetLocalEditPassCount()
    let lastPassMutated = false

    while (this.world.tryEnterLocalEditPass()) {
      this.syncGraphNow()
      const { appliedGraphMutation } = this.runEditSystemsOnce('local', {
        recordUndo: true
      })
      lastPassMutated = appliedGraphMutation
      if (!appliedGraphMutation) break
    }

    if (lastPassMutated) {
      this.syncGraphNow()
    }
    this.runPresentPass(true)
    this.bumpRevision()
  }

  private executeSyncAndTick(source: EditSource): void {
    if (!this.graph) {
      this.world.beginTick()
      this.runPresentPass(false)
      this.bumpRevision()
      return
    }
    if (source === 'load' || source === 'remote') {
      this.runNonLocalSyncPass(source)
      return
    }
    this.runLocalSyncPass()
  }

  // -------------------------------------------------------------------------
  // Command, Action & Buffered Mutation Dispatch
  // -------------------------------------------------------------------------

  private applyHeadlessSelectNodes(nodeIds: readonly NodeId[]): void {
    this.services?.selectNodes?.(nodeIds)
    const prev = this.world.get(WORKSPACE, Selection)
    this.world.set(
      WORKSPACE,
      Selection,
      { nodeIds: [...nodeIds], groupIds: prev?.groupIds ?? [] },
      { allowPersisted: false, validateSchema: false }
    )
  }

  private applySingleHeadlessOp(op: DeferredCommandOp): void {
    const svc = this.services
    if (op.type === 'notify') {
      svc?.notify?.(op.message)
      return
    }
    if (op.type === 'openDialog') {
      svc?.openDialog?.(op.spec)
      return
    }
    if (op.type === 'queuePrompt') {
      void svc?.queuePrompt?.({ targetNodeIds: op.targetNodeIds })
      return
    }
    this.applyHeadlessStateOrNavOp(op)
  }

  private applyHeadlessStateOrNavOp(op: DeferredCommandOp): void {
    if (op.type === 'centerOn') {
      this.services?.centerOnNode?.(op.nodeId as NodeId)
    } else if (op.type === 'selectNodes') {
      this.applyHeadlessSelectNodes(op.nodeIds as readonly NodeId[])
    } else if (op.type === 'setComponent') {
      this.world.set(op.entity as never, op.token, op.value, {
        allowPersisted: true
      })
    }
  }

  private applyHeadlessOps(
    ops: readonly DeferredCommandOp[]
  ): ApplyCommandBufferResult {
    // Headless fallback: apply UI notifications and component writes directly
    for (const op of ops) {
      this.applySingleHeadlessOp(op)
    }
    this.runPresentPass(false)
    this.bumpRevision()
    return {
      ok: true,
      applied: ops.length,
      visualChanged: false,
      resolvedNodeIds: {},
      resolvedGroupIds: {}
    }
  }

  /**
   * Flushes an `EcsCommandBuffer` through the host adapter and runs follow-up
   * `edit` + `present` passes when graph state changed.
   */
  applyBufferedCommands(
    cmdBuffer: EcsCommandBuffer,
    opts?: ApplyCommandBufferOptions
  ): ApplyCommandBufferResult {
    const ops = cmdBuffer.drain()
    if (ops.length === 0) {
      return {
        ok: true,
        applied: 0,
        visualChanged: false,
        resolvedNodeIds: {},
        resolvedGroupIds: {}
      }
    }

    if (!this.graph) {
      return this.applyHeadlessOps(ops)
    }

    const result = applyCommandBufferToGraph(
      this.graph,
      this.world,
      ops,
      this.services,
      opts
    )
    if (!result.ok) {
      this.registries.reportError(
        'host',
        `command.flush:${result.code}`,
        result.message
      )
      return result
    }

    if (ops.some(isGraphMutatingOp)) {
      this.syncAndTick('local')
    } else {
      if (ops.some((op) => op.type === 'selectNodes')) {
        this.syncGraphNow()
      }
      this.runPresentPass(true)
      this.bumpRevision()
    }

    return result
  }

  private finalizeCommandOrActionBuffer(
    cmdBuffer: EcsCommandBuffer,
    handled: boolean,
    opts: ApplyCommandBufferOptions
  ): void {
    if (cmdBuffer.length > 0) {
      this.applyBufferedCommands(cmdBuffer, opts)
    } else if (handled) {
      this.runPresentPass(true)
      this.bumpRevision()
    }
  }

  private async invokeCommandObservers(
    commandId: string | CommandToken,
    id: string,
    worldReader: WorldReader,
    cmdBuffer: EcsCommandBuffer
  ): Promise<boolean> {
    const observers = this.registries.listCommandObservers(id)
    if (observers.length === 0) return false
    const token: CommandToken =
      typeof commandId === 'string' ? { id, label: id } : commandId
    for (const observer of observers) {
      try {
        await observer.entry.handler({
          world: worldReader,
          cmd: cmdBuffer,
          command: token
        })
      } catch (error) {
        this.registries.reportError(
          observer.packId,
          `observers.command:${id}`,
          error
        )
      }
    }
    return true
  }

  async dispatchCommand(
    commandId: string | CommandToken,
    _args?: unknown
  ): Promise<boolean> {
    const id = typeof commandId === 'string' ? commandId : commandId.id
    const cmdBuffer = new EcsCommandBuffer()
    const worldReader = this.world.createWorldReader()

    let handled = await this.registries.executeCommand(id, {
      world: worldReader,
      cmd: cmdBuffer
    })

    if (!handled) {
      handled = await this.invokeCommandObservers(
        commandId,
        id,
        worldReader,
        cmdBuffer
      )
    }

    this.finalizeCommandOrActionBuffer(cmdBuffer, handled, {
      label: `ECS Command: ${id}`
    })
    return handled
  }

  private resolveAndValidateAction<Payload>(
    actionTokenOrId: ActionToken<Payload> | string,
    payload: Payload
  ):
    | { readonly ok: false }
    | {
        readonly ok: true
        readonly actionId: string
        readonly token: ActionToken<unknown>
        readonly payload: unknown
      } {
    const actionId =
      typeof actionTokenOrId === 'string' ? actionTokenOrId : actionTokenOrId.id
    const registered = this.registries.getAction(actionId)
    const token: ActionToken<unknown> =
      registered?.token ??
      (typeof actionTokenOrId === 'string' ? { id: actionId } : actionTokenOrId)

    if (!token.schema) {
      return { ok: true, actionId, token, payload }
    }
    const parsed = token.schema.parse(payload)
    if (!parsed.ok) {
      this.registries.reportError(
        registered?.packId ?? 'host',
        `actions.validate:${actionId}`,
        new TypeError(
          `Action "${actionId}" payload failed schema validation: ${parsed.error}`
        )
      )
      return { ok: false }
    }
    return { ok: true, actionId, token, payload: parsed.value }
  }

  private async invokeActionObservers(
    actionId: string,
    token: ActionToken<unknown>,
    payload: unknown,
    worldReader: WorldReader,
    cmdBuffer: EcsCommandBuffer
  ): Promise<number> {
    const observers = this.registries.listActionObservers(actionId)
    for (const observer of observers) {
      try {
        await observer.entry.handler({
          world: worldReader,
          cmd: cmdBuffer,
          action: token,
          payload
        })
      } catch (error) {
        this.registries.reportError(
          observer.packId,
          `observers.action:${actionId}`,
          error
        )
      }
    }
    return observers.length
  }

  async dispatchAction<Payload>(
    actionTokenOrId: ActionToken<Payload> | string,
    payload: Payload,
    opts?: { readonly coalesceKey?: string }
  ): Promise<boolean> {
    const resolved = this.resolveAndValidateAction(actionTokenOrId, payload)
    if (!resolved.ok) return false

    const cmdBuffer = new EcsCommandBuffer()
    const worldReader = this.world.createWorldReader()
    const observerCount = await this.invokeActionObservers(
      resolved.actionId,
      resolved.token,
      resolved.payload,
      worldReader,
      cmdBuffer
    )

    const effectiveCoalesceKey =
      opts?.coalesceKey ??
      (resolved.token.coalesce ? `action:${resolved.actionId}` : undefined)
    this.finalizeCommandOrActionBuffer(cmdBuffer, observerCount > 0, {
      label: `ECS Action: ${resolved.actionId}`,
      coalesceKey: effectiveCoalesceKey
    })
    return observerCount > 0
  }

  // -------------------------------------------------------------------------
  // Phase 4: Execution Event Dispatch (`exec` systems + observers)
  // -------------------------------------------------------------------------

  private applyNodeExecutedEvent(
    ev: ExecutionEventMap['execution:nodeExecuted']
  ): void {
    const prevExec = this.world.get(ev.nodeId, ExecState)
    const finishedAt = ev.at ?? Date.now()
    const durationMs =
      prevExec?.startedAt !== undefined
        ? Math.max(0, finishedAt - prevExec.startedAt)
        : undefined
    this.world.set(
      ev.nodeId,
      ExecState,
      {
        status: 'executed',
        ...(prevExec?.startedAt !== undefined
          ? { startedAt: prevExec.startedAt }
          : {}),
        finishedAt,
        ...(durationMs !== undefined ? { durationMs } : {}),
        output: ev.output
      },
      { allowPersisted: false, validateSchema: false }
    )
  }

  private applyExecutionStateUpdate<K extends keyof ExecutionEventMap>(
    kind: K,
    payload: ExecutionEventMap[K]
  ): void {
    const prevQueue = this.world.resource(QueueStatus)
    switch (kind) {
      case 'execution:start': {
        const ev = payload as ExecutionEventMap['execution:start']
        this.world.setResource(QueueStatus, {
          ...prevQueue,
          isExecuting: true,
          running: Math.max(1, prevQueue.running),
          activePromptId: ev.promptId,
          activeNodeId: undefined
        })
        break
      }
      case 'execution:nodeExecuting': {
        const ev = payload as ExecutionEventMap['execution:nodeExecuting']
        this.world.setResource(QueueStatus, {
          ...prevQueue,
          isExecuting: true,
          activeNodeId: ev.nodeId
        })
        this.world.set(
          ev.nodeId,
          ExecState,
          { status: 'executing', startedAt: ev.at },
          { allowPersisted: false, validateSchema: false }
        )
        break
      }
      case 'execution:nodeExecuted':
        this.applyNodeExecutedEvent(
          payload as ExecutionEventMap['execution:nodeExecuted']
        )
        break
      case 'execution:afterRun':
        this.world.setResource(QueueStatus, {
          ...prevQueue,
          isExecuting: false,
          running: 0,
          activePromptId: undefined,
          activeNodeId: undefined
        })
        break
      case 'execution:rejected':
        this.world.setResource(QueueStatus, {
          ...prevQueue,
          isExecuting: false,
          running: 0,
          activeNodeId: undefined
        })
        break
    }
  }

  private runExecSystemsAndObservers<K extends keyof ExecutionEventMap>(
    kind: K,
    payload: ExecutionEventMap[K]
  ): void {
    const notifyFn = (msg: ToastMessage) => {
      this.services?.notify?.(msg)
    }

    for (const sys of this.registries.listSystems('exec')) {
      const execCtx = this.world.createExecCtx(sys.packId, notifyFn)
      try {
        sys.run(execCtx)
      } catch (error) {
        this.registries.reportError(sys.packId, `systems.exec:${sys.id}`, error)
      }
    }

    for (const obs of this.registries.listExecutionObservers(kind)) {
      const execCtx = this.world.createExecCtx(obs.packId, notifyFn)
      try {
        obs.entry.handler(payload, execCtx)
      } catch (error) {
        this.registries.reportError(obs.packId, `observers.exec:${kind}`, error)
      }
    }
  }

  dispatchExecutionEvent<K extends keyof ExecutionEventMap>(
    kind: K,
    payload: ExecutionEventMap[K]
  ): void {
    this.applyExecutionStateUpdate(kind, payload)
    this.runExecSystemsAndObservers(kind, payload)
    this.runPresentPass(false)
    this.bumpRevision()
  }

  /**
   * Dispatches a generic ComfyUI backend WebSocket message (e.g. `lora_code_update`,
   * `trigger_word_update`, `easyuse-toast`, `progress`) to `observe('backend:message', ...)`
   * observers with an ephemeral `ExecCtx`, then refreshes presentation/AppChrome.
   */
  dispatchBackendMessage(event: string, data: unknown): void {
    const payload: BackendMessagePayload = {
      event,
      data,
      docUid: this.world.docUid
    }
    const notifyFn = (msg: ToastMessage) => {
      this.services?.notify?.(msg)
    }
    for (const obs of this.registries.listBackendMessageObservers(event)) {
      const execCtx = this.world.createExecCtx(obs.packId, notifyFn)
      try {
        obs.entry.handler(payload, execCtx)
      } catch (error) {
        this.registries.reportError(
          obs.packId,
          `observers.backend:message:${event}`,
          error
        )
      }
    }
    this.runPresentPass(false)
    this.bumpRevision()
  }

  // -------------------------------------------------------------------------
  // Prompt Pipeline Delegation
  // -------------------------------------------------------------------------

  async runPromptPipeline(
    input: PromptTransformInput,
    opts?: RunEcsPromptPipelineOptions
  ): Promise<EcsPromptPipelineResult> {
    const result = await runEcsPromptPipeline(this.registries, input, {
      world: this.world,
      createExecCtx: (packId) =>
        this.world.createExecCtx(packId, (msg) => {
          this.services?.notify?.(msg)
        }),
      ...opts
    })
    this.bumpRevision()
    return result
  }

  // -------------------------------------------------------------------------
  // Diagnostics & World Snapshot (DevTools / Playwright)
  // -------------------------------------------------------------------------

  getDiagnostics(): EcsRuntimeDiagnostics {
    const registryDiagnostics = this.registries.getDiagnostics()
    return {
      revision: this.revision.value,
      tick: this.world.tick,
      docUid: this.world.docUid,
      hasGraph: this.graph !== undefined,
      entities: {
        nodes: this.world.nodes.size,
        groups: this.world.groups.size,
        links: this.world.links.size
      },
      registries: registryDiagnostics,
      auditedEdits: [...this.auditedEdits],
      keybindingConflicts: registryDiagnostics.keybindingConflicts
    }
  }

  getWorldSnapshot(): EcsWorldSnapshot {
    const nodes: EcsWorldNodeSnapshot[] = []
    for (const nodeId of this.world.nodes) {
      nodes.push({
        id: nodeId,
        meta: this.world.get(nodeId, NodeMeta),
        mode: this.world.get(nodeId, NodeMode),
        bounds: this.world.get(nodeId, NodeBounds),
        widgets: this.world.get(nodeId, Widgets),
        badges: this.world.getMergedNodeBadges(nodeId),
        presentation: this.world.getMergedNodePresentation(nodeId),
        widgetPresentation: this.world.getMergedWidgetPresentation(nodeId),
        execState: this.world.get(nodeId, ExecState),
        preview: this.world.get(nodeId, NodePreview),
        progress: this.world.get(nodeId, NodeProgress)
      })
    }

    return {
      docUid: this.world.docUid,
      tick: this.world.tick,
      revision: this.revision.value,
      nodes,
      groups: this.world.queryGroups(),
      links: this.world.getLinks(),
      selection: this.world.get(WORKSPACE, Selection),
      appChrome: this.world.getMergedAppChrome(),
      queueStatus: this.world.resource(QueueStatus)
    }
  }
}

// ---------------------------------------------------------------------------
// Singleton Lifecycle & Dev Global
// ---------------------------------------------------------------------------

let singletonRuntime: EcsExtensionRuntime | undefined

/** Returns the process-wide `EcsExtensionRuntime` singleton, creating it lazily. */
export function getEcsExtensionRuntime(): EcsExtensionRuntime {
  if (!singletonRuntime) {
    singletonRuntime = new EcsExtensionRuntime()
  }
  return singletonRuntime
}

/** Disposes and resets the singleton `EcsExtensionRuntime` (for tests & hot reload). */
export function resetEcsExtensionRuntime(): void {
  if (singletonRuntime) {
    for (const packId of singletonRuntime.registries.listPacks()) {
      singletonRuntime.unregisterExtension(packId)
    }
    singletonRuntime.detachGraph()
    singletonRuntime = undefined
  }
  if (typeof globalThis.window !== 'undefined') {
    delete globalThis.window.__comfyExtEcs
  }
}

/** Exposes `window.__comfyExtEcs` in dev/test browser environments. */
export function installEcsDevGlobal(
  runtime: EcsExtensionRuntime = getEcsExtensionRuntime()
): EcsDevGlobal | undefined {
  const api: EcsDevGlobal = {
    runtime,
    registerExtension: (def) => runtime.registerExtension(def),
    unregisterExtension: (packId) => runtime.unregisterExtension(packId),
    syncAndTick: (source) => runtime.syncAndTick(source),
    dispatchCommand: (commandId, args) =>
      runtime.dispatchCommand(commandId, args),
    dispatchAction: (actionTokenOrId, payload, opts) =>
      runtime.dispatchAction(actionTokenOrId, payload, opts),
    dispatchExecutionEvent: (kind, payload) =>
      runtime.dispatchExecutionEvent(kind, payload),
    dispatchBackendMessage: (event, data) =>
      runtime.dispatchBackendMessage(event, data),
    getDiagnostics: () => runtime.getDiagnostics(),
    getWorldSnapshot: () => runtime.getWorldSnapshot()
  }

  if (typeof globalThis.window !== 'undefined') {
    globalThis.window.__comfyExtEcs = api
  }
  return api
}
