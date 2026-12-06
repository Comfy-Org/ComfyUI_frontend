import type { Schema } from './schema'

/** Preview contract version for `@comfyorg/ext-ecs` (Proposal D). */
export const ECS_API_VERSION = '0.1.0-preview' as const

/** Preview stability flag; remains `false` until flagship packs port and pass QA. */
export const ECS_API_STABLE = false as const

declare const NODE_SCHEMA_PHANTOM: unique symbol

// ---------------------------------------------------------------------------
// Branded & Phantom Entity IDs
// ---------------------------------------------------------------------------

export type DocumentUid = string & { readonly __brand: 'DocumentUid' }

/**
 * Graph-scoped live node identity carrying an optional phantom schema `S`.
 * `NodeId<VideoExportSchema>` flows across queries/get/set/cmd AND remains
 * assignable to plain `NodeId` (`NodeId<unknown>`).
 */
export type NodeId<S = unknown> = string & {
  readonly __brand: 'NodeId'
  readonly [NODE_SCHEMA_PHANTOM]?: S
}

/** Deferred node reference returned by `ctx.cmd.spawnNode()` prior to flush. */
export type PendingNodeId<S = unknown> = string & {
  readonly __brand: 'PendingNodeId'
  readonly [NODE_SCHEMA_PHANTOM]?: S
}

export type NodeRef<S = unknown> = NodeId<S> | PendingNodeId<S>

export type GroupId = string & { readonly __brand: 'GroupId' }

export type LinkId = string & { readonly __brand: 'LinkId' }

/** Singleton entity ID for workspace-scoped components (Selection, Groups, AppChrome). */
export type WorkspaceEntityId = '__workspace__' & {
  readonly __brand: 'WorkspaceEntityId'
}

export type EntityId = NodeId | GroupId | WorkspaceEntityId

export type Unsubscribe = () => void

// ---------------------------------------------------------------------------
// Core Value Types
// ---------------------------------------------------------------------------

export type JsonPrimitive = string | number | boolean | null

export type JsonValue =
  | JsonPrimitive
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

export type WidgetValue = JsonValue | undefined

export type EditSource = 'local' | 'remote' | 'load'

export type NodeExecutionMode = 'always' | 'mute' | 'bypass' | 'never'

// ---------------------------------------------------------------------------
// Token & Spec Contracts
// ---------------------------------------------------------------------------

export type ComponentTarget = 'node' | 'group' | 'workspace'

export type EntityForTarget<Target extends ComponentTarget> =
  Target extends 'node'
    ? NodeId
    : Target extends 'group'
      ? GroupId
      : Target extends 'workspace'
        ? WorkspaceEntityId
        : EntityId

export type EntityRefForTarget<Target extends ComponentTarget> =
  Target extends 'node'
    ? NodeRef
    : Target extends 'group'
      ? GroupId
      : Target extends 'workspace'
        ? WorkspaceEntityId
        : EntityId | PendingNodeId

export interface ComponentToken<
  T,
  Persist extends boolean = boolean,
  Target extends ComponentTarget = ComponentTarget
> {
  readonly id: string
  readonly target: Target
  readonly persist: Persist
  readonly schema?: Schema<T>
  readonly defaultValue?: () => T
  readonly migrateLegacy?: (
    legacy: Readonly<Record<string, unknown>>
  ) => T | undefined
  readonly __phantom?: T
}

export interface NodeSpec<
  S extends Record<string, JsonValue> = Record<string, JsonValue>
> {
  readonly type: string
  readonly widgets: ComponentToken<S, true, 'node'>
  readonly schema?: Schema<S>
}

export interface ResourceToken<T> {
  readonly id: string
  readonly defaultValue?: () => T
  readonly __phantom?: T
}

export interface SettingToken<T> {
  readonly id: string
  readonly schema: Schema<T>
  readonly defaultValue: T
  readonly name: string
  readonly category?: readonly string[]
  readonly description?: string
}

export interface StorageToken<T> {
  readonly key: string
  readonly schema: Schema<T>
  readonly defaultValue: T
}

export interface CommandToken {
  readonly id: string
  readonly label: string
  readonly icon?: string
  readonly shortcut?: string
}

export interface ActionToken<Payload = void> {
  readonly id: string
  readonly schema?: Schema<Payload>
  readonly coalesce?: boolean
  readonly __phantom?: Payload
}

// ---------------------------------------------------------------------------
// Built-in Component Value Shapes
// ---------------------------------------------------------------------------

export interface NodeMetaValue {
  readonly id: NodeId
  readonly type: string
  readonly title: string
  readonly color?: string
  readonly bgcolor?: string
  readonly selected: boolean
  readonly pinned?: boolean
  readonly collapsed?: boolean
  readonly hasImagePreview?: boolean
}

export interface SlotSpec {
  readonly name: string
  readonly type: string
  readonly label?: string
  readonly isConnected: boolean
  readonly linkIds: readonly LinkId[]
}

export interface SlotsValue {
  readonly inputs: readonly SlotSpec[]
  readonly outputs: readonly SlotSpec[]
}

export interface LinkRecord {
  readonly id: LinkId
  readonly originId: NodeId
  readonly originSlot: number | string
  readonly targetId: NodeId
  readonly targetSlot: number | string
  readonly type: string
}

export interface LinksValue {
  readonly incoming: readonly LinkRecord[]
  readonly outgoing: readonly LinkRecord[]
}

export interface NodeBoundsValue {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export interface GroupBoundsValue {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
  readonly title: string
  readonly color?: string
}

export interface GroupMembersValue {
  readonly nodeIds: readonly NodeId[]
}

export interface GroupsValue {
  readonly groups: readonly {
    readonly id: GroupId
    readonly title: string
    readonly color?: string
    readonly nodeIds: readonly NodeId[]
  }[]
}

export interface SelectionValue {
  readonly nodeIds: readonly NodeId[]
  readonly groupIds: readonly GroupId[]
}

export type BadgeTone = 'neutral' | 'info' | 'active' | 'ok' | 'warn' | 'error'

export interface NodeBadgeSpec {
  readonly text: string
  readonly tone?: BadgeTone
  readonly slot?: 'header' | 'footer'
  readonly priority?: number
  readonly tooltip?: string
  readonly icon?: string
}

export interface WidgetPresentationSpec {
  readonly state?: 'visible' | 'disabled' | 'hidden'
  readonly reason?: string
  readonly label?: string
  readonly tooltip?: string
  readonly normalize?: (raw: WidgetValue) => WidgetValue
}

export interface SlotDecorationSpec {
  readonly direction: 'input' | 'output'
  readonly name: string
  readonly label?: string
  readonly color?: string
  readonly badge?: string
  readonly tooltip?: string
  readonly dashed?: boolean
}

export interface NodePresentationSpec {
  readonly fitHeight?: boolean
  readonly minSize?: readonly [number, number]
  readonly resizable?: boolean
  readonly hideOutputImages?: boolean
  readonly tint?: string
  readonly badges?: Readonly<Record<string, NodeBadgeSpec | null>>
  readonly widgets?: Readonly<Record<string, WidgetPresentationSpec>>
  readonly slotDecorations?: readonly SlotDecorationSpec[]
  readonly previewText?: string | null
}

export interface NodePreviewValue {
  readonly text?: string
  readonly markdown?: boolean
  readonly images?: readonly string[]
}

export interface WidgetMetaEntry {
  readonly name: string
  readonly type: string
  readonly options?: Readonly<Record<string, unknown>>
}

export interface WidgetMetaValue {
  readonly widgets: readonly WidgetMetaEntry[]
}

export interface ExecStateValue {
  readonly status: 'idle' | 'executing' | 'executed' | 'error'
  readonly startedAt?: number
  readonly finishedAt?: number
  readonly durationMs?: number
  readonly output?: Readonly<Record<string, unknown>>
}

export interface NodeProgressValue {
  readonly value: number
  readonly max: number
  readonly label?: string
}

export type NodeProgressInput = number | NodeProgressValue | null

export interface ActionBarButtonSpec {
  readonly id: string
  readonly label?: string
  readonly icon: string
  readonly tooltip?: string
  readonly command?: CommandToken | string
  readonly onClick?: () => void
  readonly disabled?: boolean
  readonly active?: boolean
}

export interface TopBarBadgeSpec {
  readonly id: string
  readonly text: string
  readonly label?: string
  readonly tone?: 'neutral' | 'info' | 'ok' | 'warn' | 'error'
  readonly tooltip?: string
  readonly icon?: string
}

export interface SidebarTabContext {
  readonly docUid: DocumentUid
  readonly theme: ThemeTokens
  getWorld(): WorldReader
  onWorldChange(listener: (world: WorldReader) => void): Unsubscribe
  onThemeChange(listener: (theme: ThemeTokens) => void): Unsubscribe
  dispatchAction<Payload>(
    action: ActionToken<Payload> | string,
    payload: Payload,
    opts?: { readonly coalesceKey?: string }
  ): Promise<boolean>
  runCommand(
    fn: (cmd: DeferredCommandBuffer) => void,
    opts?: { readonly label?: string; readonly coalesceKey?: string }
  ): void
}

export interface SidebarTabSpec {
  readonly id: string
  readonly title: string
  readonly icon?: string
  readonly tooltip?: string
  render(
    container: HTMLElement,
    signal: AbortSignal,
    tabCtx?: SidebarTabContext
  ): void
}

export interface AppChromePatch {
  readonly actionBarButtons?: readonly ActionBarButtonSpec[]
  readonly topBarBadges?: readonly TopBarBadgeSpec[]
  readonly sidebarTabs?: readonly SidebarTabSpec[]
}

export interface ToastMessage {
  readonly severity?: 'success' | 'info' | 'warn' | 'error'
  readonly summary: string
  readonly detail?: string
  readonly life?: number
}

export interface DialogSpec {
  readonly id?: string
  readonly title: string
  readonly message?: string
  readonly render?: (container: HTMLElement, signal: AbortSignal) => void
  readonly confirmLabel?: string
  readonly cancelLabel?: string
  readonly onConfirm?: () => void | Promise<void>
  readonly onCancel?: () => void
}

export interface PromptDialogOptions {
  readonly title?: string
  readonly label: string
  readonly defaultValue?: string
  readonly placeholder?: string
}

// ---------------------------------------------------------------------------
// Built-in Resource Shapes
// ---------------------------------------------------------------------------

export interface SettingsResource {
  get<T>(token: SettingToken<T>): T
  getRaw(id: string): JsonValue | undefined
  set<T>(token: SettingToken<T>, value: T): Promise<void>
}

export interface ModelsResource {
  list(folder: string): Promise<readonly string[]>
  folders(): Promise<readonly string[]>
}

export interface UploadedAssetInfo {
  readonly name: string
  readonly subfolder: string
  readonly type: 'input' | 'temp' | 'output'
  readonly url: string
}

export interface AssetsResource {
  upload(
    blob: Blob,
    opts: {
      readonly type: 'input' | 'temp'
      readonly filename: string
      readonly subfolder?: string
    }
  ): Promise<UploadedAssetInfo | undefined>
  url(route: string): string
  assetUrl(route: string): string
  fetch(route: string, init?: RequestInit): Promise<Response>
}

export interface QueueStatusResource {
  readonly pending: number
  readonly running: number
  readonly isExecuting: boolean
  readonly activePromptId?: string
  readonly activeNodeId?: NodeId
}

export interface ToastResource {
  show(message: ToastMessage): void
}

export interface DialogResource {
  open(spec: DialogSpec): { close(): void }
  prompt(options: PromptDialogOptions): Promise<string | undefined>
  confirm(options: {
    readonly title: string
    readonly message: string
    readonly confirmLabel?: string
    readonly cancelLabel?: string
  }): Promise<boolean>
}

export interface StorageResource {
  get<T>(token: StorageToken<T>): Promise<T>
  set<T>(token: StorageToken<T>, value: T): Promise<boolean>
  remove(key: string): Promise<boolean>
  list(prefix?: string): Promise<readonly string[]>
}

export interface RemoteConfigResource {
  readonly isCloud: boolean
  readonly distribution: 'oss' | 'cloud' | 'desktop'
  readonly apiBaseUrl: string
  readonly flags: Readonly<Record<string, JsonValue>>
  getFlag(key: string): JsonValue | undefined
}

export interface NodeDefSummary {
  readonly type: string
  readonly isOutputNode: boolean
  readonly displayName?: string
  readonly category?: string
  readonly description?: string
}

export interface DefsResource {
  get(type: string): NodeDefSummary | undefined
  list(): readonly NodeDefSummary[]
}

// ---------------------------------------------------------------------------
// Query & World Reader
// ---------------------------------------------------------------------------

export interface NodeQueryFilterBase {
  readonly type?: string | readonly string[]
  readonly with?: readonly ComponentToken<unknown, boolean, 'node'>[]
  readonly without?: readonly ComponentToken<unknown, boolean, 'node'>[]
  readonly changed?: readonly ComponentToken<unknown, boolean, 'node'>[]
  readonly selected?: boolean
}

export interface NodeQueryFilter<S = unknown> extends NodeQueryFilterBase {
  readonly spec?: NodeSpec<
    S extends Record<string, JsonValue> ? S : Record<string, JsonValue>
  >
}

export interface WorldReader {
  readonly docUid: DocumentUid
  readonly tick: number

  query<S extends Record<string, JsonValue>>(
    filter: NodeQueryFilterBase & { readonly spec: NodeSpec<S> }
  ): readonly NodeId<S>[]
  query<S = unknown>(filter?: NodeQueryFilter<S>): readonly NodeId<S>[]
  queryGroups(): readonly GroupId[]

  get<T, P extends boolean, Target extends ComponentTarget>(
    entity: EntityForTarget<Target>,
    token: ComponentToken<T, P, Target>
  ): Readonly<T> | undefined
  has(entity: EntityId, token: ComponentToken<unknown>): boolean

  added<T, P extends boolean, Target extends ComponentTarget>(
    token: ComponentToken<T, P, Target>
  ): readonly EntityForTarget<Target>[]
  changed<T, P extends boolean, Target extends ComponentTarget>(
    token: ComponentToken<T, P, Target>
  ): readonly EntityForTarget<Target>[]
  removed<T, P extends boolean, Target extends ComponentTarget>(
    token: ComponentToken<T, P, Target>
  ): readonly EntityForTarget<Target>[]

  resource<T>(token: ResourceToken<T>): Readonly<T>
  setting<T>(token: SettingToken<T>): T
  settingChanged<T>(token: SettingToken<T>): boolean
  getNodeDef(type: string): NodeDefSummary | undefined
  changedWidgets(nodeId: NodeId): readonly string[]

  links(): readonly LinkRecord[]
  linksFrom(nodeId: NodeId): readonly LinkRecord[]
  linksTo(nodeId: NodeId): readonly LinkRecord[]
}

// ---------------------------------------------------------------------------
// Deferred Command Buffer & Compile-Time Phase-Locked Contexts
// ---------------------------------------------------------------------------

export type WidgetPatchFor<S> = unknown extends S
  ? Readonly<Record<string, WidgetValue>>
  : S extends Record<string, WidgetValue>
    ? Partial<S>
    : Readonly<Record<string, WidgetValue>>

export interface DeferredCommandBuffer {
  spawnNode<S extends Record<string, JsonValue> = Record<string, JsonValue>>(
    typeOrSpec: string | NodeSpec<S>,
    opts?: {
      readonly position?: readonly [number, number]
      readonly title?: string
      readonly widgets?: Partial<S>
    }
  ): PendingNodeId<S>
  removeNode(nodeId: NodeId): void
  setWidgets<S = unknown>(
    nodeId: NodeRef<S>,
    patch: WidgetPatchFor<S>,
    opts?: { readonly coalesceKey?: string }
  ): void
  addInput(
    nodeId: NodeRef,
    slot: {
      readonly name: string
      readonly type: string
      readonly label?: string
    }
  ): void
  removeInput(nodeId: NodeRef, slotName: string): void
  addOutput(
    nodeId: NodeRef,
    slot: {
      readonly name: string
      readonly type: string
      readonly label?: string
    }
  ): void
  removeOutput(nodeId: NodeRef, slotName: string): void
  connect(
    from: { readonly nodeId: NodeRef; readonly slot: number | string },
    to: { readonly nodeId: NodeRef; readonly slot: number | string }
  ): void
  disconnect(linkId: LinkId): void
  setMode(nodeId: NodeRef, mode: NodeExecutionMode): void
  setNodeTitle(nodeId: NodeRef, title: string): void
  setNodePosition(nodeId: NodeRef, x: number, y: number): void
  setNodeSize(nodeId: NodeRef, width: number, height: number): void
  setNodeColors(
    nodeId: NodeRef,
    colors: { readonly color?: string | null; readonly bgcolor?: string | null }
  ): void
  setNodeMeta(
    nodeId: NodeRef,
    patch: {
      readonly title?: string
      readonly color?: string | null
      readonly bgcolor?: string | null
      readonly pinned?: boolean
      readonly collapsed?: boolean
    }
  ): void
  setComponent<T, Target extends ComponentTarget>(
    entity: EntityRefForTarget<Target>,
    token: ComponentToken<T, boolean, Target>,
    value: T | undefined
  ): void
  deleteLegacyProperty(nodeId: NodeId, key: string): void
  spawnGroup(opts: {
    readonly title: string
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly color?: string
  }): GroupId
  fitGroup(groupId: GroupId, padding?: number): void
  setGroupNodes(groupId: GroupId, nodeIds: readonly NodeId[]): void
  centerOn(nodeId: NodeRef): void
  selectNodes(nodeIds: readonly NodeRef[]): void
  notify(msg: ToastMessage): void
  openDialog(spec: DialogSpec): void
  queuePrompt(opts?: { readonly targetNodeIds?: readonly NodeId[] }): void
}

/** Phase 1 (`load`): one-way workflow load & legacy migration; no graph spawns/deletes. */
export interface LoadCtx extends WorldReader {
  set<T, Target extends ComponentTarget>(
    entity: EntityForTarget<Target>,
    token: ComponentToken<T, boolean, Target>,
    value: T | undefined
  ): void
  readonly cmd: Pick<
    DeferredCommandBuffer,
    | 'deleteLegacyProperty'
    | 'setWidgets'
    | 'addInput'
    | 'removeInput'
    | 'addOutput'
    | 'removeOutput'
    | 'connect'
    | 'disconnect'
    | 'setComponent'
  >
}

/** Phase 2 (`edit`): graph/component mutations flushed atomically as one undo step. */
export interface EditCtx extends WorldReader {
  readonly source: EditSource
  set<T, Target extends ComponentTarget>(
    entity: EntityForTarget<Target>,
    token: ComponentToken<T, boolean, Target>,
    value: T | undefined
  ): void
  readonly cmd: DeferredCommandBuffer
}

/**
 * Phase 3 (`present`): compile-time locked to ephemeral (`persist: false`) state.
 * Passing a persisted `ComponentToken<T, true>` to `set()` fails TypeScript compilation.
 */
export interface PresentCtx extends WorldReader {
  set<T, Target extends ComponentTarget>(
    entity: EntityForTarget<Target>,
    token: ComponentToken<T, false, Target>,
    value: T | undefined
  ): void
  setBadge(nodeId: NodeId, badgeId: string, spec: NodeBadgeSpec | null): void
  setWidgetUI(
    nodeId: NodeId,
    widgetName: string,
    patch: WidgetPresentationSpec
  ): void
  setNodeUI(nodeId: NodeId, patch: NodePresentationSpec): void
  setSlotDecoration(nodeId: NodeId, decoration: SlotDecorationSpec): void
  setProgress(nodeId: NodeId, progress: NodeProgressInput): void
  setAppChrome(patch: AppChromePatch): void
  /** Explicit audited escape hatch to schedule a persisted edit from presentation logic. */
  requestEdit(reason: string, fn: (cmd: DeferredCommandBuffer) => void): void
}

/**
 * Phase 4 (`exec`): compile-time locked to ephemeral (`persist: false`) state
 * during prompt execution events.
 */
export interface ExecCtx extends WorldReader {
  set<T, Target extends ComponentTarget>(
    entity: EntityForTarget<Target>,
    token: ComponentToken<T, false, Target>,
    value: T | undefined
  ): void
  setBadge(nodeId: NodeId, badgeId: string, spec: NodeBadgeSpec | null): void
  setPreview(nodeId: NodeId, preview: NodePreviewValue | null): void
  setProgress(nodeId: NodeId, progress: NodeProgressInput): void
  notify(msg: ToastMessage): void
}

// ---------------------------------------------------------------------------
// Extension Systems, Observers & Host Contributions
// ---------------------------------------------------------------------------

export type EcsPhase = 'load' | 'edit' | 'present' | 'exec'

export type SystemFn<Ctx> = (ctx: Ctx) => void

export interface SystemDescriptor<Ctx> {
  readonly id?: string
  readonly order?: number
  readonly run: SystemFn<Ctx>
}

export type PhaseSystem<Ctx> = SystemFn<Ctx> | SystemDescriptor<Ctx>

export type LoadSystem = PhaseSystem<LoadCtx>
export type EditSystem = PhaseSystem<EditCtx>
export type PresentSystem = PhaseSystem<PresentCtx>
export type ExecSystem = PhaseSystem<ExecCtx>

export type PromptTransformStage = 'prepare' | 'expand' | 'template'

export interface PromptAbortSignal {
  readonly __abortPrompt: true
  readonly reason: string
}

export interface PromptTransformInput {
  readonly world: WorldReader
  readonly nodeId: NodeId
  readonly nodeType: string
  readonly widgetName: string
  readonly widgetMeta?: Readonly<Record<string, unknown>>
  readonly value: WidgetValue
}

export interface PromptTransformContext {
  readonly assets: AssetsResource
  readonly exec: ExecCtx
  readonly signal: AbortSignal
}

export interface PromptTransformContribution {
  readonly id: string
  readonly stage: PromptTransformStage
  readonly nodeTypes?: readonly string[]
  readonly widgetNames?: readonly string[]
  transform(
    input: PromptTransformInput,
    ctx: PromptTransformContext
  ): WidgetValue | PromptAbortSignal | Promise<WidgetValue | PromptAbortSignal>
}

export interface CompletionRequest {
  readonly text: string
  readonly cursor: number
  readonly trigger: string
  readonly nodeId?: NodeId
  readonly nodeType: string
  readonly widgetName?: string
}

export interface CompletionItem {
  readonly label: string
  readonly insertText: string
  readonly detail?: string
  readonly previewUrl?: string
  readonly replaceRange?: readonly [start: number, end: number]
  readonly priority?: number
}

export interface CompletionContribution {
  readonly id: string
  readonly triggers: readonly string[]
  readonly triggerOnWord?: boolean
  readonly inputTypes?: readonly string[]
  readonly nodeTypes?: readonly string[]
  provide(
    request: CompletionRequest,
    world: WorldReader,
    signal: AbortSignal
  ): readonly CompletionItem[] | Promise<readonly CompletionItem[]>
}

export interface TextCommandInput {
  readonly text: string
  readonly selectionStart: number
  readonly selectionEnd: number
  readonly nodeType: string
  readonly widgetName?: string
}

export interface TextCommandEdit {
  readonly text: string
  readonly selectionStart: number
  readonly selectionEnd: number
}

export interface KeybindingContribution {
  readonly id: string
  readonly shortcut: string
  readonly scope?: 'global' | 'canvas' | 'editor'
  readonly command?: CommandToken | string
  readonly inputTypes?: readonly string[]
  readonly when?: (world: WorldReader) => boolean
  readonly run?: (ctx: CommandRunCtx) => void | Promise<void>
  readonly applyText?: (input: TextCommandInput) => TextCommandEdit | undefined
}

export type MenuTarget = 'node' | 'selection' | 'group' | 'canvas'

export interface MenuContext {
  readonly world: WorldReader
  readonly cmd: DeferredCommandBuffer
  readonly nodeId?: NodeId
  readonly selectedNodeIds: readonly NodeId[]
  readonly groupId?: GroupId
}

export interface MenuAction {
  readonly id: string
  readonly label: string | ((ctx: MenuContext) => string)
  readonly icon?: string
  readonly group?: string
  readonly order?: number
  readonly command?: CommandToken | string
  readonly when?: (ctx: MenuContext) => boolean
  readonly run?: (ctx: MenuContext) => void | Promise<void>
  readonly children?: (ctx: MenuContext) => readonly {
    readonly id: string
    readonly label: string
    readonly icon?: string
    readonly run: () => void | Promise<void>
  }[]
}

export interface MenuContribution {
  readonly target: MenuTarget
  readonly items: readonly MenuAction[]
}

export interface ConnectionValidationRequest {
  readonly world: WorldReader
  readonly origin: {
    readonly nodeId: NodeId
    readonly nodeType: string
    readonly slot: number | string
    readonly slotType: string
  }
  readonly target: {
    readonly nodeId: NodeId
    readonly nodeType: string
    readonly slot: number | string
    readonly slotType: string
  }
}

export type ConnectionValidationResult =
  | boolean
  | { readonly allow: boolean; readonly reason?: string }

export interface ConnectionValidatorContribution {
  readonly id: string
  validate(request: ConnectionValidationRequest): ConnectionValidationResult
}

export interface NodeDropPayload {
  readonly world: WorldReader
  readonly cmd: DeferredCommandBuffer
  readonly nodeId: NodeId
  readonly nodeType: string
  readonly file: File
}

export interface DropHandlerContribution {
  readonly id: string
  readonly nodeTypes?: readonly string[]
  readonly accept?: (file: {
    readonly name?: string
    readonly type: string
  }) => boolean
  onDrop(payload: NodeDropPayload): boolean | Promise<boolean>
}

export interface WorkflowImportPayload {
  readonly bytes: Uint8Array
  readonly name: string
  readonly type: string
}

export type WorkflowImportResult =
  | { readonly workflow: Readonly<Record<string, JsonValue>> | string }
  | { readonly prompt: Readonly<Record<string, JsonValue>> | string }
  | undefined

export interface ImportHandlerContribution {
  readonly id: string
  readonly mimeTypes?: readonly string[]
  readonly extensions?: readonly string[]
  readonly maxBytes: number
  parse(payload: WorkflowImportPayload): Promise<WorkflowImportResult>
}

export interface DoubleClickContribution {
  readonly id: string
  readonly nodeTypes?: readonly string[]
  onDoubleClick(ctx: {
    readonly world: WorldReader
    readonly cmd: DeferredCommandBuffer
    readonly nodeId: NodeId
    readonly nodeType: string
  }): boolean | void | Promise<boolean | void>
}

export interface AssetRef {
  readonly folder: string
  readonly name: string
}

export interface AssetMetadata {
  readonly previewUrl?: string
  readonly description?: string
  readonly triggerWords?: readonly string[]
  readonly tags?: readonly string[]
  readonly baseModel?: string
  readonly extra?: Readonly<Record<string, JsonValue>>
}

export interface AssetMetadataProviderContribution {
  readonly id: string
  readonly folders: readonly string[]
  getMetadata(
    asset: AssetRef,
    ctx: { readonly world: WorldReader; readonly signal: AbortSignal }
  ): AssetMetadata | undefined | Promise<AssetMetadata | undefined>
}

export interface ThemeTokens {
  readonly surface: string
  readonly surfaceHover: string
  readonly border: string
  readonly text: string
  readonly textMuted: string
  readonly accent: string
}

export interface WidgetSizingSpec {
  readonly minHeight?: number
  readonly maxHeight?: number
  readonly grow?: boolean
}

export interface WidgetInteractionSpec {
  readonly captureDrag?: boolean
  readonly captureWheel?: boolean
}

export interface WidgetRendererBinding {
  readonly docUid: DocumentUid
  readonly nodeId: NodeId
  readonly widgetName: string
  readonly options: Readonly<Record<string, unknown>>
  readonly theme: ThemeTokens
  getValue(): WidgetValue
  getSiblingValue(widgetName: string): WidgetValue
  setValue(value: WidgetValue, opts?: { readonly coalesceKey?: string }): void
  dispatch<Payload>(action: ActionToken<Payload>, payload: Payload): void
  onChange(listener: (next: WidgetValue) => void): Unsubscribe
  onThemeChange(listener: (theme: ThemeTokens) => void): Unsubscribe
}

export interface WidgetRendererContribution {
  readonly id?: string
  readonly widgetType: string
  readonly sizing?: WidgetSizingSpec
  readonly interaction?: WidgetInteractionSpec
  readonly serialize?: boolean
  readonly defaultValue?: WidgetValue
  render(
    container: HTMLElement,
    binding: WidgetRendererBinding,
    signal: AbortSignal
  ): void
}

export interface AttachedWidgetBinding {
  readonly docUid: DocumentUid
  readonly nodeId: NodeId
  readonly nodeType: string
  readonly theme: ThemeTokens
  getWidgetValue(widgetName: string): WidgetValue
  setWidgetValue(
    widgetName: string,
    value: WidgetValue,
    opts?: { readonly coalesceKey?: string }
  ): void
  getComponent<T>(
    token: ComponentToken<T, boolean, 'node'>
  ): Readonly<T> | undefined
  dispatch<Payload>(action: ActionToken<Payload>, payload: Payload): void
  onWorldChange(listener: (world: WorldReader) => void): Unsubscribe
  onThemeChange(listener: (theme: ThemeTokens) => void): Unsubscribe
}

export interface AttachedWidgetContribution {
  readonly id: string
  readonly nodeTypes: readonly string[]
  readonly sizing?: WidgetSizingSpec
  readonly interaction?: WidgetInteractionSpec
  readonly serialize?: false
  render(
    container: HTMLElement,
    binding: AttachedWidgetBinding,
    signal: AbortSignal
  ): void
}

export interface CommandRunCtx {
  readonly world: WorldReader
  readonly cmd: DeferredCommandBuffer
  readonly command: CommandToken
}

export interface ActionRunCtx<Payload = void> {
  readonly world: WorldReader
  readonly cmd: DeferredCommandBuffer
  readonly action: ActionToken<Payload>
  readonly payload: Payload
}

export interface ExecutionEventMap {
  readonly 'execution:start': {
    readonly docUid: DocumentUid
    readonly promptId?: string
    readonly at: number
  }
  readonly 'execution:nodeExecuting': {
    readonly docUid: DocumentUid
    readonly nodeId: NodeId
    readonly nodeType?: string
    readonly at: number
  }
  readonly 'execution:nodeExecuted': {
    readonly docUid: DocumentUid
    readonly nodeId: NodeId
    readonly nodeType?: string
    readonly at?: number
    readonly output: Readonly<Record<string, unknown>>
  }
  readonly 'execution:afterRun': {
    readonly docUid: DocumentUid
    readonly promptIds: readonly string[]
    readonly at: number
  }
  readonly 'execution:rejected': {
    readonly docUid: DocumentUid
    readonly reason?: string
  }
}

export interface BackendMessagePayload {
  readonly event: string
  readonly data: unknown
  readonly docUid?: DocumentUid
}

export interface BackendMessageFilter {
  readonly event?: string
}

export type ObserverEventKind =
  | keyof ExecutionEventMap
  | 'backend:message'
  | 'action'
  | 'command'

export type ExecutionObserverEntry<
  K extends keyof ExecutionEventMap = keyof ExecutionEventMap
> = {
  readonly [E in K]: {
    readonly event: E
    readonly handler: (payload: ExecutionEventMap[E], ctx: ExecCtx) => void
  }
}[K]

export interface BackendMessageObserverEntry {
  readonly event: 'backend:message'
  readonly filter?: BackendMessageFilter
  readonly handler: (payload: BackendMessagePayload, ctx: ExecCtx) => void
}

export interface ActionObserverEntry {
  readonly event: 'action'
  readonly token?: ActionToken<unknown>
  readonly handler: (ctx: ActionRunCtx<unknown>) => void | Promise<void>
}

export interface CommandObserverEntry {
  readonly event: 'command'
  readonly token?: CommandToken
  readonly handler: (ctx: CommandRunCtx) => void | Promise<void>
}

export type ObserverEntry =
  | ExecutionObserverEntry
  | BackendMessageObserverEntry
  | ActionObserverEntry
  | CommandObserverEntry

export interface CommandRegistration {
  readonly token: CommandToken
  readonly run: (ctx: CommandRunCtx) => void | Promise<void>
}

export interface EcsExtensionDefinition {
  readonly id: string
  readonly version?: string
  readonly components?: readonly ComponentToken<unknown>[]
  readonly resources?: readonly ResourceToken<unknown>[]
  readonly settings?: readonly SettingToken<unknown>[]
  readonly storage?: readonly StorageToken<unknown>[]
  readonly commands?: readonly CommandRegistration[]
  readonly actions?: readonly ActionToken<unknown>[]
  readonly systems?: {
    readonly load?: readonly LoadSystem[]
    readonly edit?: readonly EditSystem[]
    readonly present?: readonly PresentSystem[]
    readonly exec?: readonly ExecSystem[]
  }
  readonly observers?: readonly ObserverEntry[]
  readonly promptTransforms?: readonly PromptTransformContribution[]
  readonly completions?: readonly CompletionContribution[]
  readonly keybindings?: readonly KeybindingContribution[]
  readonly menus?: readonly MenuContribution[]
  readonly connectionValidators?: readonly ConnectionValidatorContribution[]
  readonly dropHandlers?: readonly DropHandlerContribution[]
  readonly importHandlers?: readonly ImportHandlerContribution[]
  readonly doubleClickHandlers?: readonly DoubleClickContribution[]
  readonly assetMetadataProviders?: readonly AssetMetadataProviderContribution[]
  readonly widgetRenderers?: readonly WidgetRendererContribution[]
  readonly attachedWidgets?: readonly AttachedWidgetContribution[]
  readonly typeColors?: Readonly<Record<string, string>>
  readonly setup?: (ctx: {
    readonly signal: AbortSignal
    readonly resource: <T>(token: ResourceToken<T>) => Readonly<T>
  }) => void | Promise<void>
}
