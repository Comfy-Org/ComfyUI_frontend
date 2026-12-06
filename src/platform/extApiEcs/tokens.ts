import { t } from './schema'
import type { RequiredShapeOutput, Schema } from './schema'
import type {
  ActionBarButtonSpec,
  ActionRunCtx,
  ActionToken,
  AppChromePatch,
  AssetsResource,
  BackendMessageFilter,
  BackendMessagePayload,
  CommandRunCtx,
  CommandToken,
  ComponentTarget,
  ComponentToken,
  DefsResource,
  DialogResource,
  EcsExtensionDefinition,
  ExecCtx,
  ExecStateValue,
  ExecutionEventMap,
  GroupBoundsValue,
  GroupMembersValue,
  GroupsValue,
  JsonValue,
  LinksValue,
  ModelsResource,
  NodeBadgeSpec,
  NodeBoundsValue,
  NodeExecutionMode,
  NodeMetaValue,
  NodePresentationSpec,
  NodePreviewValue,
  NodeProgressValue,
  NodeSpec,
  ObserverEntry,
  QueueStatusResource,
  RemoteConfigResource,
  ResourceToken,
  SelectionValue,
  SettingToken,
  SettingsResource,
  SlotsValue,
  StorageResource,
  StorageToken,
  ToastResource,
  TopBarBadgeSpec,
  WidgetMetaValue,
  WidgetPresentationSpec,
  WidgetValue,
  WorkspaceEntityId
} from './types'

/** Singleton entity ID for workspace-scoped components. */
export const WORKSPACE = '__workspace__' as WorkspaceEntityId

// ---------------------------------------------------------------------------
// Token & Extension Builders
// ---------------------------------------------------------------------------

function isSchemaObject(value: unknown): value is Schema {
  return (
    typeof value === 'object' &&
    value !== null &&
    'kind' in value &&
    'parse' in value &&
    typeof (value as { parse?: unknown }).parse === 'function'
  )
}

/**
 * Declares a strongly-typed node specification carrying a typed `widgets`
 * `ComponentToken<S, true, 'node'>` for phantom `NodeId<S>` inference.
 */
export function defineNodeSpec<S extends Record<string, JsonValue>>(
  type: string,
  schema: Schema<S>
): NodeSpec<S>
export function defineNodeSpec<Shape extends Record<string, Schema<JsonValue>>>(
  type: string,
  shape: Shape
): NodeSpec<RequiredShapeOutput<Shape>>
export function defineNodeSpec(
  type: string,
  schemaOrShape:
    | Schema<Record<string, JsonValue>>
    | Record<string, Schema<JsonValue>>
): NodeSpec {
  const schema = isSchemaObject(schemaOrShape)
    ? schemaOrShape
    : (t.object(schemaOrShape) as Schema<Record<string, JsonValue>>)

  const widgets = Object.freeze({
    id: 'comfy:widgets',
    target: 'node',
    persist: true,
    schema,
    __nodeSpecWidgets: true,
    __nodeSpecType: type
  }) as ComponentToken<Record<string, JsonValue>, true, 'node'>

  return Object.freeze({
    type,
    widgets,
    schema
  })
}

export interface DefineComponentOptions<
  T,
  Persist extends boolean,
  Target extends ComponentTarget
> {
  readonly target?: Target
  readonly persist?: Persist
  readonly schema?: Schema<T>
  readonly defaultValue?: () => T
  readonly migrateLegacy?: (
    legacy: Readonly<Record<string, unknown>>
  ) => T | undefined
}

/** Declares a strongly-typed ECS component token. */
export function defineComponent<
  T,
  const Persist extends boolean = true,
  const Target extends ComponentTarget = 'node'
>(
  id: string,
  options: DefineComponentOptions<T, Persist, Target>
): ComponentToken<T, Persist, Target> {
  const target = (options.target ?? 'node') as Target
  const persist = (options.persist ?? true) as Persist
  return Object.freeze({
    id,
    target,
    persist,
    schema: options.schema,
    defaultValue: options.defaultValue,
    migrateLegacy: options.migrateLegacy
  })
}

/** Declares a strongly-typed singleton ECS resource token. */
export function defineResource<T>(
  id: string,
  options?: { readonly defaultValue?: () => T }
): ResourceToken<T> {
  return Object.freeze({
    id,
    defaultValue: options?.defaultValue
  })
}

export interface DefineSettingOptions<T> {
  readonly schema: Schema<T>
  readonly defaultValue: NoInfer<T>
  readonly name: string
  readonly category?: readonly string[]
  readonly description?: string
}

/** Declares a schema-backed ComfyUI setting token. */
export function defineSetting<T>(
  id: string,
  options: DefineSettingOptions<T>
): SettingToken<T> {
  return Object.freeze({
    id,
    schema: options.schema,
    defaultValue: options.defaultValue,
    name: options.name,
    category: options.category,
    description: options.description
  })
}

export interface DefineStorageOptions<T> {
  readonly schema: Schema<T>
  readonly defaultValue: NoInfer<T>
}

/** Declares a schema-backed pack-scoped persistent storage token. */
export function defineStorage<T>(
  key: string,
  options: DefineStorageOptions<T>
): StorageToken<T> {
  return Object.freeze({
    key,
    schema: options.schema,
    defaultValue: options.defaultValue
  })
}

export interface DefineCommandOptions {
  readonly label: string
  readonly icon?: string
  readonly shortcut?: string
}

/** Declares a strongly-typed command token shared across menus and keybindings. */
export function defineCommand(
  id: string,
  options: DefineCommandOptions
): CommandToken {
  return Object.freeze({
    id,
    label: options.label,
    icon: options.icon,
    shortcut: options.shortcut
  })
}

export interface DefineActionOptions<Payload> {
  readonly schema?: Schema<Payload>
  readonly coalesce?: boolean
}

/** Declares a strongly-typed UI/widget action token dispatched into the ECS runtime. */
export function defineAction<Payload = void>(
  id: string,
  options?: DefineActionOptions<Payload>
): ActionToken<Payload> {
  return Object.freeze({
    id,
    schema: options?.schema,
    coalesce: options?.coalesce
  })
}

/** Declares an ECS extension bundle for registration with the ComfyUI ECS host. */
export function defineExtension(
  definition: EcsExtensionDefinition
): EcsExtensionDefinition {
  return Object.freeze(definition)
}

function createActionObserver(
  tokenOrHandler: unknown,
  maybeHandler?: unknown
): ObserverEntry {
  if (typeof maybeHandler === 'function') {
    return Object.freeze({
      event: 'action' as const,
      token: tokenOrHandler as ActionToken<unknown>,
      handler: maybeHandler as (
        ctx: ActionRunCtx<unknown>
      ) => void | Promise<void>
    })
  }
  return Object.freeze({
    event: 'action' as const,
    handler: tokenOrHandler as (
      ctx: ActionRunCtx<unknown>
    ) => void | Promise<void>
  })
}

function createCommandObserver(
  tokenOrHandler: unknown,
  maybeHandler?: unknown
): ObserverEntry {
  if (typeof maybeHandler === 'function') {
    return Object.freeze({
      event: 'command' as const,
      token: tokenOrHandler as CommandToken,
      handler: maybeHandler as (ctx: CommandRunCtx) => void | Promise<void>
    })
  }
  return Object.freeze({
    event: 'command' as const,
    handler: tokenOrHandler as (ctx: CommandRunCtx) => void | Promise<void>
  })
}

function createBackendMessageObserver(
  filterOrHandler: unknown,
  maybeHandler?: unknown
): ObserverEntry {
  if (typeof maybeHandler === 'function') {
    const filter: BackendMessageFilter =
      typeof filterOrHandler === 'string'
        ? { event: filterOrHandler }
        : (filterOrHandler as BackendMessageFilter)
    return Object.freeze({
      event: 'backend:message' as const,
      filter: Object.freeze({ ...filter }),
      handler: maybeHandler as (
        payload: BackendMessagePayload,
        ctx: ExecCtx
      ) => void
    })
  }
  return Object.freeze({
    event: 'backend:message' as const,
    handler: filterOrHandler as (
      payload: BackendMessagePayload,
      ctx: ExecCtx
    ) => void
  })
}

/** Creates a typed observer entry for execution events, backend messages, actions, or commands. */
export function observe<K extends keyof ExecutionEventMap>(
  event: K,
  handler: (payload: ExecutionEventMap[K], ctx: ExecCtx) => void
): ObserverEntry
export function observe(
  event: 'backend:message',
  handler: (payload: BackendMessagePayload, ctx: ExecCtx) => void
): ObserverEntry
export function observe(
  event: 'backend:message',
  filter: string | BackendMessageFilter,
  handler: (payload: BackendMessagePayload, ctx: ExecCtx) => void
): ObserverEntry
export function observe<Payload>(
  event: 'action',
  token: ActionToken<Payload>,
  handler: (ctx: ActionRunCtx<Payload>) => void | Promise<void>
): ObserverEntry
export function observe(
  event: 'action',
  handler: (ctx: ActionRunCtx<unknown>) => void | Promise<void>
): ObserverEntry
export function observe(
  event: 'command',
  token: CommandToken,
  handler: (ctx: CommandRunCtx) => void | Promise<void>
): ObserverEntry
export function observe(
  event: 'command',
  handler: (ctx: CommandRunCtx) => void | Promise<void>
): ObserverEntry
export function observe(
  event: keyof ExecutionEventMap | 'backend:message' | 'action' | 'command',
  tokenOrHandler: unknown,
  maybeHandler?: unknown
): ObserverEntry {
  if (event === 'action') {
    return createActionObserver(tokenOrHandler, maybeHandler)
  }
  if (event === 'command') {
    return createCommandObserver(tokenOrHandler, maybeHandler)
  }
  if (event === 'backend:message') {
    return createBackendMessageObserver(tokenOrHandler, maybeHandler)
  }

  const execEvent: keyof ExecutionEventMap = event
  return Object.freeze({
    event: execEvent,
    handler: tokenOrHandler as (
      payload: ExecutionEventMap[typeof execEvent],
      ctx: ExecCtx
    ) => void
  })
}

// ---------------------------------------------------------------------------
// Canonical Built-in Component Tokens
// ---------------------------------------------------------------------------

/** Persisted node widget values (`Record<string, WidgetValue>`). */
export const Widgets: ComponentToken<
  Readonly<Record<string, WidgetValue>>,
  true,
  'node'
> = defineComponent<Readonly<Record<string, WidgetValue>>>('comfy:widgets', {
  target: 'node',
  persist: true,
  defaultValue: () => ({})
})

/** Persisted node input/output slot descriptors. */
export const Slots: ComponentToken<SlotsValue, true, 'node'> =
  defineComponent<SlotsValue>('comfy:slots', {
    target: 'node',
    persist: true,
    defaultValue: () => ({ inputs: [], outputs: [] })
  })

/** Persisted incoming and outgoing links connected to a node. */
export const Links: ComponentToken<LinksValue, true, 'node'> =
  defineComponent<LinksValue>('comfy:links', {
    target: 'node',
    persist: true,
    defaultValue: () => ({ incoming: [], outgoing: [] })
  })

/** Persisted node identity, title, colors, and selection summary. */
export const NodeMeta: ComponentToken<NodeMetaValue, true, 'node'> =
  defineComponent<NodeMetaValue>('comfy:nodeMeta', {
    target: 'node',
    persist: true
  })

/** Persisted node execution mode (`always` | `mute` | `bypass` | `never`). */
export const NodeMode: ComponentToken<NodeExecutionMode, true, 'node'> =
  defineComponent<NodeExecutionMode>('comfy:nodeMode', {
    target: 'node',
    persist: true,
    schema: t.enum(['always', 'mute', 'bypass', 'never']),
    defaultValue: () => 'always'
  })

/** Ephemeral keyed badges rendered on a node header/footer. */
export const NodeBadge: ComponentToken<
  Readonly<Record<string, NodeBadgeSpec>>,
  false,
  'node'
> = defineComponent<Readonly<Record<string, NodeBadgeSpec>>, false>(
  'comfy:nodeBadge',
  {
    target: 'node',
    persist: false,
    defaultValue: () => ({})
  }
)

/** Ephemeral per-widget presentation overrides (visibility, label, tooltip, normalizer). */
export const WidgetPresentation: ComponentToken<
  Readonly<Record<string, WidgetPresentationSpec>>,
  false,
  'node'
> = defineComponent<Readonly<Record<string, WidgetPresentationSpec>>, false>(
  'comfy:widgetPresentation',
  {
    target: 'node',
    persist: false,
    defaultValue: () => ({})
  }
)

/** Ephemeral node-level presentation overrides (minSize, tint, fitHeight, slot decorations). */
export const NodePresentation: ComponentToken<
  NodePresentationSpec,
  false,
  'node'
> = defineComponent<NodePresentationSpec, false>('comfy:nodePresentation', {
  target: 'node',
  persist: false,
  defaultValue: () => ({})
})

/** Ephemeral static widget metadata from ComfyUI node definitions. */
export const WidgetMeta: ComponentToken<WidgetMetaValue, false, 'node'> =
  defineComponent<WidgetMetaValue, false>('comfy:widgetMeta', {
    target: 'node',
    persist: false,
    defaultValue: () => ({ widgets: [] })
  })

/** Persisted node geometry (`x`, `y`, `width`, `height`). */
export const NodeBounds: ComponentToken<NodeBoundsValue, true, 'node'> =
  defineComponent<NodeBoundsValue>('comfy:nodeBounds', {
    target: 'node',
    persist: true
  })

/** Ephemeral node output preview (text, markdown, images). */
export const NodePreview: ComponentToken<NodePreviewValue, false, 'node'> =
  defineComponent<NodePreviewValue, false>('comfy:nodePreview', {
    target: 'node',
    persist: false,
    defaultValue: () => ({})
  })

/** Persisted raw legacy `node.properties` bag for one-way migration during `load`. */
export const LegacyProperties: ComponentToken<
  Readonly<Record<string, unknown>>,
  true,
  'node'
> = defineComponent<Readonly<Record<string, unknown>>>(
  'comfy:legacyProperties',
  {
    target: 'node',
    persist: true,
    defaultValue: () => ({})
  }
)

/** Persisted workspace-level list of graph groups and their member node IDs. */
export const Groups: ComponentToken<GroupsValue, true, 'workspace'> =
  defineComponent<GroupsValue, true, 'workspace'>('comfy:groups', {
    target: 'workspace',
    persist: true,
    defaultValue: () => ({ groups: [] })
  })

/** Persisted geometry and display metadata for a group entity. */
export const GroupBounds: ComponentToken<GroupBoundsValue, true, 'group'> =
  defineComponent<GroupBoundsValue, true, 'group'>('comfy:groupBounds', {
    target: 'group',
    persist: true
  })

/** Ephemeral derived node membership list for a group entity. */
export const GroupMembers: ComponentToken<GroupMembersValue, false, 'group'> =
  defineComponent<GroupMembersValue, false, 'group'>('comfy:groupMembers', {
    target: 'group',
    persist: false,
    defaultValue: () => ({ nodeIds: [] })
  })

/** Ephemeral workspace-level app chrome contributions (action bar, top bar, sidebar). */
export const AppChrome: ComponentToken<AppChromePatch, false, 'workspace'> =
  defineComponent<AppChromePatch, false, 'workspace'>('comfy:appChrome', {
    target: 'workspace',
    persist: false,
    defaultValue: () => ({})
  })

/** Ephemeral workspace-level action bar buttons. */
export const ActionBar: ComponentToken<
  readonly ActionBarButtonSpec[],
  false,
  'workspace'
> = defineComponent<readonly ActionBarButtonSpec[], false, 'workspace'>(
  'comfy:actionBar',
  {
    target: 'workspace',
    persist: false,
    defaultValue: () => []
  }
)

/** Ephemeral workspace-level top bar badges. */
export const TopBarBadges: ComponentToken<
  readonly TopBarBadgeSpec[],
  false,
  'workspace'
> = defineComponent<readonly TopBarBadgeSpec[], false, 'workspace'>(
  'comfy:topBarBadges',
  {
    target: 'workspace',
    persist: false,
    defaultValue: () => []
  }
)

/** Ephemeral current canvas selection (nodes and groups). */
export const Selection: ComponentToken<SelectionValue, false, 'workspace'> =
  defineComponent<SelectionValue, false, 'workspace'>('comfy:selection', {
    target: 'workspace',
    persist: false,
    defaultValue: () => ({ nodeIds: [], groupIds: [] })
  })

/** Ephemeral per-node execution lifecycle state and timing. */
export const ExecState: ComponentToken<ExecStateValue, false, 'node'> =
  defineComponent<ExecStateValue, false>('comfy:execState', {
    target: 'node',
    persist: false,
    defaultValue: () => ({ status: 'idle' })
  })

/** Ephemeral per-node execution progress indicator (`value`, `max`, optional `label`). */
export const NodeProgress: ComponentToken<NodeProgressValue, false, 'node'> =
  defineComponent<NodeProgressValue, false>('comfy:nodeProgress', {
    target: 'node',
    persist: false
  })

// ---------------------------------------------------------------------------
// Canonical Built-in Resource Tokens
// ---------------------------------------------------------------------------

/** Host settings service resource. */
export const Settings: ResourceToken<SettingsResource> =
  defineResource<SettingsResource>('comfy:settings')

/** Host model-folder discovery resource. */
export const Models: ResourceToken<ModelsResource> =
  defineResource<ModelsResource>('comfy:models')

/** Host asset upload & backend fetch resource. */
export const Assets: ResourceToken<AssetsResource> =
  defineResource<AssetsResource>('comfy:assets')

/** Host prompt queue status snapshot resource. */
export const QueueStatus: ResourceToken<QueueStatusResource> =
  defineResource<QueueStatusResource>('comfy:queueStatus')

/** Host toast notification resource. */
export const Toast: ResourceToken<ToastResource> =
  defineResource<ToastResource>('comfy:toast')

/** Host dialog & prompt resource. */
export const Dialog: ResourceToken<DialogResource> =
  defineResource<DialogResource>('comfy:dialog')

/** Host pack-scoped persistent storage resource. */
export const Storage: ResourceToken<StorageResource> =
  defineResource<StorageResource>('comfy:storage')

/** Host environment, distribution, and remote feature-flag resource. */
export const RemoteConfig: ResourceToken<RemoteConfigResource> =
  defineResource<RemoteConfigResource>('comfy:remoteConfig')

/** Host read-only node definition metadata resource (`type`, `isOutputNode`, `displayName`, etc.). */
export const Defs: ResourceToken<DefsResource> =
  defineResource<DefsResource>('comfy:defs')
