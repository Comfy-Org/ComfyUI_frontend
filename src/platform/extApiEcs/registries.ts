import type {
  ActionObserverEntry,
  ActionToken,
  AssetMetadata,
  AssetMetadataProviderContribution,
  AssetRef,
  AttachedWidgetContribution,
  BackendMessageObserverEntry,
  CommandObserverEntry,
  CommandRegistration,
  CommandRunCtx,
  CompletionContribution,
  CompletionItem,
  CompletionRequest,
  ComponentToken,
  ConnectionValidationRequest,
  ConnectionValidatorContribution,
  DoubleClickContribution,
  DropHandlerContribution,
  EcsExtensionDefinition,
  EcsPhase,
  EditCtx,
  ExecCtx,
  ExecutionEventMap,
  ExecutionObserverEntry,
  ImportHandlerContribution,
  JsonValue,
  KeybindingContribution,
  LoadCtx,
  MenuAction,
  MenuContext,
  MenuContribution,
  MenuTarget,
  NodeDropPayload,
  ObserverEntry,
  PhaseSystem,
  PresentCtx,
  PromptTransformContribution,
  PromptTransformStage,
  ResourceToken,
  SettingToken,
  StorageToken,
  TextCommandEdit,
  TextCommandInput,
  Unsubscribe,
  WidgetRendererContribution,
  WorkflowImportPayload,
  WorkflowImportResult,
  WorldReader
} from './types'
import type { EcsWorld } from './world'

const STAGE_ORDER: Readonly<Record<PromptTransformStage, number>> = {
  prepare: 0,
  expand: 1,
  template: 2
}

const MODIFIER_ORDER: Readonly<Record<string, number>> = {
  mod: 0,
  ctrl: 1,
  alt: 2,
  shift: 3,
  meta: 4
}

const KEY_ALIASES: Readonly<Record<string, string>> = {
  control: 'ctrl',
  ctrl: 'ctrl',
  cmd: 'meta',
  command: 'meta',
  super: 'meta',
  meta: 'meta',
  option: 'alt',
  opt: 'alt',
  alt: 'alt',
  shift: 'shift',
  mod: 'mod',
  esc: 'escape',
  escape: 'escape',
  del: 'delete',
  delete: 'delete',
  return: 'enter',
  enter: 'enter',
  spacebar: 'space',
  space: 'space',
  up: 'arrowup',
  arrowup: 'arrowup',
  down: 'arrowdown',
  arrowdown: 'arrowdown',
  left: 'arrowleft',
  arrowleft: 'arrowleft',
  right: 'arrowright',
  arrowright: 'arrowright',
  plus: '+'
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

/**
 * Normalizes a keyboard shortcut combo into canonical lowercase form with
 * deterministic modifier ordering (`mod+ctrl+alt+shift+meta+<key>`).
 */
function normalizeKeyCombo(combo: string): string {
  const trimmed = combo.trim()
  if (!trimmed) return ''

  // Support trailing literal "+" such as "Ctrl++"
  const hasTrailingPlus = trimmed.endsWith('++')
  const working = hasTrailingPlus ? trimmed.slice(0, -1) : trimmed
  const rawParts = working
    .split('+')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0)

  if (hasTrailingPlus) {
    rawParts.push('+')
  }

  const modifiers = new Set<string>()
  let primaryKey = ''

  for (const raw of rawParts) {
    const canonical = KEY_ALIASES[raw] ?? raw
    if (canonical in MODIFIER_ORDER) {
      modifiers.add(canonical)
    } else {
      primaryKey = canonical
    }
  }

  const sortedModifiers = [...modifiers].sort(
    (a, b) => (MODIFIER_ORDER[a] ?? 99) - (MODIFIER_ORDER[b] ?? 99)
  )

  if (primaryKey) {
    sortedModifiers.push(primaryKey)
  }

  return sortedModifiers.join('+')
}

function bindSignalDispose(
  signal: AbortSignal | undefined,
  cleanup: () => void
): Unsubscribe {
  if (!signal) {
    let disposed = false
    return () => {
      if (disposed) return
      disposed = true
      cleanup()
    }
  }
  if (signal.aborted) {
    cleanup()
    return () => {}
  }
  let disposed = false
  const dispose = () => {
    if (disposed) return
    disposed = true
    signal.removeEventListener('abort', dispose)
    cleanup()
  }
  signal.addEventListener('abort', dispose, { once: true })
  return dispose
}

function isFallbackGlobalKeybinding(
  entry: OwnedKeybinding,
  requestedScope: KeybindingContribution['scope']
): boolean {
  if (requestedScope === undefined || requestedScope === 'global') return false
  const entryScope = entry.contribution.scope ?? 'global'
  return entryScope !== requestedScope
}

function keybindingScopeKey(kb: OwnedKeybinding): string {
  const scope = kb.contribution.scope ?? 'global'
  return `${scope}::${kb.normalizedCombo}`
}

function promptTransformSpecificity(entry: OwnedPromptTransform): number {
  const nodeTypes = entry.contribution.nodeTypes
  return nodeTypes && nodeTypes.length > 0 ? 0 : 1
}

function dedupeStringUnion(
  base: readonly string[] | undefined,
  extra: readonly string[] | undefined
): readonly string[] | undefined {
  if (!base && !extra) return undefined
  const seen = new Set<string>()
  const merged: string[] = []
  for (const list of [base, extra]) {
    if (!list) continue
    for (const item of list) {
      if (seen.has(item)) continue
      seen.add(item)
      merged.push(item)
    }
  }
  return merged
}

function mergeAssetMetadata(
  acc: AssetMetadata | undefined,
  next: AssetMetadata
): AssetMetadata {
  if (!acc) return { ...next }
  const merged: {
    previewUrl?: string
    description?: string
    baseModel?: string
    triggerWords?: readonly string[]
    tags?: readonly string[]
    extra?: Readonly<Record<string, JsonValue>>
  } = { ...acc }
  if (next.previewUrl !== undefined) merged.previewUrl = next.previewUrl
  if (next.description !== undefined) merged.description = next.description
  if (next.baseModel !== undefined) merged.baseModel = next.baseModel
  const triggerWords = dedupeStringUnion(acc.triggerWords, next.triggerWords)
  if (triggerWords !== undefined) merged.triggerWords = triggerWords
  const tags = dedupeStringUnion(acc.tags, next.tags)
  if (tags !== undefined) merged.tags = tags
  if (acc.extra || next.extra) merged.extra = { ...acc.extra, ...next.extra }
  return merged
}

function sortOwnedByPackAndId<
  T extends {
    readonly packId: string
    readonly contribution: { readonly id: string }
  }
>(entries: readonly T[]): T[] {
  return [...entries].sort((a, b) => {
    const packDiff = compareIds(a.packId, b.packId)
    return packDiff !== 0
      ? packDiff
      : compareIds(a.contribution.id, b.contribution.id)
  })
}

function matchesNodeTypes(
  nodeTypes: readonly string[] | undefined,
  nodeType: string
): boolean {
  return !nodeTypes || nodeTypes.length === 0 || nodeTypes.includes(nodeType)
}

function matchesInputTypes(
  inputTypes: readonly string[] | undefined,
  inputType: string | undefined
): boolean {
  if (!inputTypes || inputTypes.length === 0 || inputType === undefined) {
    return true
  }
  return inputTypes.includes(inputType)
}

function matchesKeybindingScope(
  entryScope: KeybindingContribution['scope'],
  requestedScope: KeybindingContribution['scope']
): boolean {
  if (requestedScope === undefined || entryScope === undefined) return true
  return entryScope === 'global' || entryScope === requestedScope
}

function compareResolvedMenuActions(
  a: ResolvedEcsMenuAction,
  b: ResolvedEcsMenuAction
): number {
  const groupDiff = compareIds(a.group ?? '', b.group ?? '')
  if (groupDiff !== 0) return groupDiff
  const packDiff = compareIds(a.packId, b.packId)
  if (packDiff !== 0) return packDiff
  if (a.order !== b.order) return a.order - b.order
  return compareIds(a.id, b.id)
}

function matchesCompletionRequest(
  contribution: PrioritizedCompletionContribution,
  request: CompletionRequest,
  inputType: string | undefined
): boolean {
  const triggerMatch =
    request.trigger === ''
      ? contribution.triggerOnWord === true
      : contribution.triggers.includes(request.trigger)
  if (!triggerMatch) return false
  if (!matchesNodeTypes(contribution.nodeTypes, request.nodeType)) return false
  return matchesInputTypes(contribution.inputTypes, inputType)
}

function groupKeybindingsByScopedCombo(
  keybindings: readonly OwnedKeybinding[]
): Map<string, OwnedKeybinding[]> {
  const byScopedCombo = new Map<string, OwnedKeybinding[]>()
  for (const kb of keybindings) {
    if (!kb.normalizedCombo) continue
    const key = keybindingScopeKey(kb)
    const list = byScopedCombo.get(key)
    if (list) {
      list.push(kb)
    } else {
      byScopedCombo.set(key, [kb])
    }
  }
  return byScopedCombo
}

function warnOnKeybindingConflict(
  combo: string,
  winner: OwnedKeybinding,
  candidate: OwnedKeybinding,
  warnOnNew: boolean,
  newlyAdded?: OwnedKeybinding
): void {
  if (!warnOnNew || !newlyAdded) return
  if (newlyAdded !== candidate && newlyAdded !== winner) return
  console.warn(
    `[extApiEcs] Keybinding conflict for "${combo}": "${winner.packId}:${winner.contribution.id}" (priority ${winner.priority}) wins over "${candidate.packId}:${candidate.contribution.id}" (priority ${candidate.priority}).`
  )
}

function collectComboConflicts(
  list: readonly OwnedKeybinding[],
  warnOnNew: boolean,
  newlyAdded?: OwnedKeybinding
): KeybindingConflict[] {
  if (list.length < 2) return []
  const winner = list[0]
  const combo = winner.normalizedCombo
  const conflicts: KeybindingConflict[] = []

  for (let i = 1; i < list.length; i++) {
    const candidate = list[i]
    conflicts.push({
      combo,
      winnerPackId: winner.packId,
      winnerId: winner.contribution.id,
      shadowedPackId: candidate.packId,
      shadowedId: candidate.contribution.id
    })
    warnOnKeybindingConflict(combo, winner, candidate, warnOnNew, newlyAdded)
  }

  return conflicts
}

function matchesImportHandler(
  contribution: ImportHandlerContribution,
  payload: WorkflowImportPayload,
  lowerName: string
): boolean {
  if (payload.bytes.byteLength > contribution.maxBytes) return false
  const hasMime = Boolean(contribution.mimeTypes?.length)
  const hasExt = Boolean(contribution.extensions?.length)
  if (!hasMime && !hasExt) return true

  const mimeMatch = Boolean(contribution.mimeTypes?.includes(payload.type))
  const extMatch = Boolean(
    contribution.extensions?.some((ext) =>
      lowerName.endsWith(ext.toLowerCase())
    )
  )
  return mimeMatch || extMatch
}

interface PackOwnedMap {
  [Symbol.iterator](): IterableIterator<[string, { readonly packId: string }]>
  delete(key: string): boolean
}

// ---------------------------------------------------------------------------
// Public & Internal Registry Entry / Diagnostic Types
// ---------------------------------------------------------------------------

interface OwnedComponent {
  readonly packId: string
  readonly token: ComponentToken<unknown>
}

interface OwnedSetting {
  readonly packId: string
  readonly token: SettingToken<unknown>
}

interface OwnedStorage {
  readonly packId: string
  readonly token: StorageToken<unknown>
}

interface OwnedCommand {
  readonly packId: string
  readonly registration: CommandRegistration
}

interface OwnedAction {
  readonly packId: string
  readonly token: ActionToken<unknown>
}

interface OwnedMenuContribution {
  readonly packId: string
  readonly contribution: MenuContribution
}

export interface ResolvedEcsMenuAction {
  readonly packId: string
  readonly id: string
  readonly label: string
  readonly icon?: string
  readonly group?: string
  readonly order: number
  readonly command?: MenuAction['command']
  readonly run?: () => Promise<void>
  readonly children?: readonly {
    readonly id: string
    readonly label: string
    readonly icon?: string
    readonly run: () => void | Promise<void>
  }[]
}

export type PrioritizedCompletionItem = CompletionItem & {
  readonly priority?: number
}

type PrioritizedCompletionContribution = CompletionContribution & {
  readonly priority?: number
}

interface OwnedCompletion {
  readonly packId: string
  readonly contribution: PrioritizedCompletionContribution
}

type PrioritizedKeybindingContribution = KeybindingContribution & {
  readonly priority?: number
}

interface OwnedKeybinding {
  readonly packId: string
  readonly normalizedCombo: string
  readonly priority: number
  readonly contribution: PrioritizedKeybindingContribution
}

export interface KeybindingConflict {
  readonly combo: string
  readonly winnerPackId: string
  readonly winnerId: string
  readonly shadowedPackId: string
  readonly shadowedId: string
}

type OrderedPromptTransformContribution = PromptTransformContribution & {
  readonly order?: number
}

export interface OwnedPromptTransform {
  readonly packId: string
  readonly order: number
  readonly contribution: OrderedPromptTransformContribution
}

interface OwnedConnectionValidator {
  readonly packId: string
  readonly contribution: ConnectionValidatorContribution
}

export interface ConnectionValidationOutcome {
  readonly allowed: boolean
  readonly reason?: string
  readonly vetoedBy?: {
    readonly packId: string
    readonly id: string
  }
}

interface OwnedDropHandler {
  readonly packId: string
  readonly contribution: DropHandlerContribution
}

interface OwnedImportHandler {
  readonly packId: string
  readonly contribution: ImportHandlerContribution
}

interface OwnedDoubleClickHandler {
  readonly packId: string
  readonly contribution: DoubleClickContribution
}

interface OwnedAssetMetadataProvider {
  readonly packId: string
  readonly contribution: AssetMetadataProviderContribution
}

export interface OwnedWidgetRenderer {
  readonly packId: string
  readonly contribution: WidgetRendererContribution
}

export interface OwnedAttachedWidget {
  readonly packId: string
  readonly contribution: AttachedWidgetContribution
}

interface OwnedTypeColor {
  readonly color: string
  readonly packId: string
}

interface OwnedObserver {
  readonly packId: string
  readonly entry: ObserverEntry
}

interface PhaseCtxMap {
  readonly load: LoadCtx
  readonly edit: EditCtx
  readonly present: PresentCtx
  readonly exec: ExecCtx
}

export interface RegisteredSystem<P extends EcsPhase = EcsPhase> {
  readonly packId: string
  readonly phase: P
  readonly id: string
  readonly order: number
  readonly run: (ctx: PhaseCtxMap[P]) => void
}

export interface EcsRegistriesDiagnostics {
  readonly packs: readonly string[]
  readonly counts: {
    readonly packs: number
    readonly components: number
    readonly resources: number
    readonly settings: number
    readonly storage: number
    readonly commands: number
    readonly actions: number
    readonly menus: number
    readonly completions: number
    readonly keybindings: number
    readonly promptTransforms: number
    readonly connectionValidators: number
    readonly dropHandlers: number
    readonly importHandlers: number
    readonly doubleClickHandlers: number
    readonly assetMetadataProviders: number
    readonly widgetRenderers: number
    readonly attachedWidgets: number
    readonly typeColors: number
    readonly observers: number
    readonly systems: {
      readonly load: number
      readonly edit: number
      readonly present: number
      readonly exec: number
    }
  }
  readonly keybindingConflicts: readonly KeybindingConflict[]
}

interface EcsRegistriesOptions {
  readonly world?: EcsWorld
  readonly onError?: (packId: string, area: string, error: unknown) => void
}

interface PackLifecycleEntry {
  readonly packId: string
  readonly version?: string
  readonly controller: AbortController
}

// ---------------------------------------------------------------------------
// Scoped Per-Extension ECS Registries
// ---------------------------------------------------------------------------

/**
 * Manages all per-pack ECS contributions with deterministic ordering,
 * overlap conflict resolution, and `AbortSignal`-driven zero-leak teardown.
 */
export class EcsRegistries {
  private readonly world?: EcsWorld
  private readonly onError?: (
    packId: string,
    area: string,
    error: unknown
  ) => void

  private readonly packs = new Map<string, PackLifecycleEntry>()
  private readonly components = new Map<string, OwnedComponent>()
  readonly resources = new Map<
    string,
    { readonly packId: string; readonly token: ResourceToken<unknown> }
  >()
  private readonly settings = new Map<string, OwnedSetting>()
  private readonly storage = new Map<string, OwnedStorage>()
  private readonly commands = new Map<string, OwnedCommand>()
  private readonly actions = new Map<string, OwnedAction>()
  private readonly widgetRenderers = new Map<string, OwnedWidgetRenderer>()
  private readonly typeColors = new Map<string, OwnedTypeColor>()

  private readonly settingValues = new Map<string, unknown>()

  private readonly menus: OwnedMenuContribution[] = []
  private readonly completions: OwnedCompletion[] = []
  private readonly keybindings: OwnedKeybinding[] = []
  private keybindingConflicts: KeybindingConflict[] = []
  private readonly promptTransforms: OwnedPromptTransform[] = []
  private readonly connectionValidators: OwnedConnectionValidator[] = []
  private readonly dropHandlers: OwnedDropHandler[] = []
  private readonly importHandlers: OwnedImportHandler[] = []
  private readonly doubleClickHandlers: OwnedDoubleClickHandler[] = []
  private readonly assetMetadataProviders: OwnedAssetMetadataProvider[] = []
  private readonly attachedWidgets: OwnedAttachedWidget[] = []
  private readonly observers: OwnedObserver[] = []
  private readonly systems: {
    load: RegisteredSystem<'load'>[]
    edit: RegisteredSystem<'edit'>[]
    present: RegisteredSystem<'present'>[]
    exec: RegisteredSystem<'exec'>[]
  } = {
    load: [],
    edit: [],
    present: [],
    exec: []
  }

  private systemAutoIdCounter = 0

  constructor(options?: EcsRegistriesOptions) {
    this.world = options?.world
    this.onError = options?.onError
  }

  // -------------------------------------------------------------------------
  // Error Isolation
  // -------------------------------------------------------------------------

  reportError(packId: string, area: string, error: unknown): void {
    if (this.onError) {
      this.onError(packId, area, error)
      return
    }
    console.error(`[extApiEcs] Error in pack "${packId}" (${area}):`, error)
  }

  // -------------------------------------------------------------------------
  // Pack Lifecycle & Teardown
  // -------------------------------------------------------------------------

  ensurePack(packId: string, version?: string): AbortSignal {
    const existing = this.packs.get(packId)
    if (existing) return existing.controller.signal
    const controller = new AbortController()
    this.packs.set(packId, { packId, version, controller })
    return controller.signal
  }

  hasPack(packId: string): boolean {
    return this.packs.has(packId)
  }

  listPacks(): readonly string[] {
    return [...this.packs.keys()].sort(compareIds)
  }

  /**
   * Registers an entire `EcsExtensionDefinition` under its `id` and returns its
   * pack-scoped `AbortSignal`. Re-registering an existing pack replaces it cleanly.
   */
  registerDefinition(definition: EcsExtensionDefinition): AbortSignal {
    const packId = definition.id
    if (this.packs.has(packId)) {
      this.unregisterPack(packId)
    }
    const signal = this.ensurePack(packId, definition.version)

    this.registerDefinitionCore(packId, definition, signal)
    this.registerDefinitionContributions(packId, definition, signal)
    this.registerDefinitionWidgets(packId, definition, signal)
    this.registerDefinitionSystems(packId, definition.systems, signal)

    return signal
  }

  private registerBatch<T>(
    items: readonly T[] | undefined,
    register: (item: T) => void
  ): void {
    if (!items) return
    for (const item of items) {
      register(item)
    }
  }

  private registerDefinitionCore(
    packId: string,
    definition: EcsExtensionDefinition,
    signal: AbortSignal
  ): void {
    this.registerBatch(definition.components, (item) =>
      this.registerComponent(packId, item, signal)
    )
    this.registerBatch(definition.resources, (item) =>
      this.registerResource(packId, item, signal)
    )
    this.registerBatch(definition.settings, (item) =>
      this.registerSetting(packId, item, signal)
    )
    this.registerBatch(definition.storage, (item) =>
      this.registerStorage(packId, item, signal)
    )
    this.registerBatch(definition.commands, (item) =>
      this.registerCommand(packId, item, signal)
    )
    this.registerBatch(definition.actions, (item) =>
      this.registerAction(packId, item, signal)
    )
  }

  private registerDefinitionContributions(
    packId: string,
    definition: EcsExtensionDefinition,
    signal: AbortSignal
  ): void {
    this.registerBatch(definition.menus, (item) =>
      this.registerMenu(packId, item, signal)
    )
    this.registerBatch(definition.completions, (item) =>
      this.registerCompletion(packId, item, signal)
    )
    this.registerBatch(definition.keybindings, (item) =>
      this.registerKeybinding(packId, item, signal)
    )
    this.registerBatch(definition.promptTransforms, (item) =>
      this.registerPromptTransform(packId, item, signal)
    )
    this.registerBatch(definition.connectionValidators, (item) =>
      this.registerConnectionValidator(packId, item, signal)
    )
    this.registerBatch(definition.dropHandlers, (item) =>
      this.registerDropHandler(packId, item, signal)
    )
    this.registerBatch(definition.importHandlers, (item) =>
      this.registerImportHandler(packId, item, signal)
    )
    this.registerBatch(definition.doubleClickHandlers, (item) =>
      this.registerDoubleClickHandler(packId, item, signal)
    )
    this.registerBatch(definition.assetMetadataProviders, (item) =>
      this.registerAssetMetadataProvider(packId, item, signal)
    )
    this.registerBatch(definition.observers, (item) =>
      this.registerObserver(packId, item, signal)
    )
  }

  private registerDefinitionWidgets(
    packId: string,
    definition: EcsExtensionDefinition,
    signal: AbortSignal
  ): void {
    this.registerBatch(definition.widgetRenderers, (item) =>
      this.registerWidgetRenderer(packId, item, signal)
    )
    this.registerBatch(definition.attachedWidgets, (item) =>
      this.registerAttachedWidget(packId, item, signal)
    )
    if (definition.typeColors) {
      for (const [slotType, color] of Object.entries(definition.typeColors)) {
        this.registerTypeColor(packId, slotType, color, signal)
      }
    }
  }

  private registerDefinitionSystems(
    packId: string,
    systems: EcsExtensionDefinition['systems'],
    signal: AbortSignal
  ): void {
    if (!systems) return
    this.registerBatch(systems.load, (sys) =>
      this.registerSystem(packId, 'load', sys, signal)
    )
    this.registerBatch(systems.edit, (sys) =>
      this.registerSystem(packId, 'edit', sys, signal)
    )
    this.registerBatch(systems.present, (sys) =>
      this.registerSystem(packId, 'present', sys, signal)
    )
    this.registerBatch(systems.exec, (sys) =>
      this.registerSystem(packId, 'exec', sys, signal)
    )
  }

  /**
   * Aborts the pack's `AbortController`, removes all registrations owned by `packId`,
   * and clears all presentation, badge, chrome, and execution outputs from `EcsWorld`.
   */
  unregisterPack(packId: string, world?: EcsWorld): boolean {
    const pack = this.packs.get(packId)
    if (pack) {
      this.packs.delete(packId)
      pack.controller.abort(`Pack "${packId}" unregistered`)
    }

    const removedFromMaps = this.pruneAllMapsForPack(packId)
    const removedFromArrays = this.pruneAllArraysForPack(packId)
    const removedAny = Boolean(pack) || removedFromMaps || removedFromArrays

    this.recomputeKeybindingConflicts(false)

    const targetWorld = world ?? this.world
    if (targetWorld) {
      targetWorld.clearPackPresentation(packId)
      targetWorld.clearPackExecutionOutputs(packId)
    }

    return removedAny
  }

  private pruneAllMapsForPack(packId: string): boolean {
    const maps: readonly PackOwnedMap[] = [
      this.components,
      this.resources,
      this.settings,
      this.storage,
      this.commands,
      this.actions,
      this.widgetRenderers,
      this.typeColors
    ]
    let removed = false
    for (const map of maps) {
      if (this.pruneMapByPack(map, packId)) {
        removed = true
      }
    }
    return removed
  }

  private pruneAllArraysForPack(packId: string): boolean {
    const arrays: readonly { readonly packId: string }[][] = [
      this.menus,
      this.completions,
      this.keybindings,
      this.promptTransforms,
      this.connectionValidators,
      this.dropHandlers,
      this.importHandlers,
      this.doubleClickHandlers,
      this.assetMetadataProviders,
      this.attachedWidgets,
      this.observers,
      this.systems.load,
      this.systems.edit,
      this.systems.present,
      this.systems.exec
    ]
    let removed = false
    for (const list of arrays) {
      if (this.pruneArrayByPack(list, packId)) {
        removed = true
      }
    }
    return removed
  }

  private pruneMapByPack(map: PackOwnedMap, packId: string): boolean {
    let removed = false
    for (const [key, entry] of map) {
      if (entry.packId === packId) {
        map.delete(key)
        removed = true
      }
    }
    return removed
  }

  private pruneArrayByPack(
    list: { readonly packId: string }[],
    packId: string
  ): boolean {
    let removed = false
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].packId === packId) {
        list.splice(i, 1)
        removed = true
      }
    }
    return removed
  }

  private resolveSignal(packId: string, signal?: AbortSignal): AbortSignal {
    if (signal) return signal
    return this.ensurePack(packId)
  }

  // -------------------------------------------------------------------------
  // Components & Lazy Legacy Migration
  // -------------------------------------------------------------------------

  registerComponent<T>(
    packId: string,
    token: ComponentToken<T>,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedComponent = {
      packId,
      token
    }
    this.components.set(token.id, entry)

    return bindSignalDispose(effectiveSignal, () => {
      if (this.components.get(token.id) === entry) {
        this.components.delete(token.id)
      }
    })
  }

  getComponent(id: string): OwnedComponent | undefined {
    return this.components.get(id)
  }

  listComponents(): readonly OwnedComponent[] {
    return [...this.components.values()].sort((a, b) =>
      compareIds(a.token.id, b.token.id)
    )
  }

  /** Lazily runs `token.migrateLegacy` on a raw legacy property bag with schema validation. */
  runLegacyMigration<T>(
    token: ComponentToken<T>,
    legacy: Readonly<Record<string, unknown>>,
    packId = 'host'
  ): T | undefined {
    if (typeof token.migrateLegacy !== 'function') return undefined
    try {
      const migrated = token.migrateLegacy(legacy)
      if (migrated === undefined) return undefined
      if (token.schema) {
        const parsed = token.schema.parse(migrated)
        if (!parsed.ok) {
          this.reportError(
            packId,
            `components.migrateLegacy:${token.id}`,
            new TypeError(
              `Migrated value for "${token.id}" failed schema validation: ${parsed.error}`
            )
          )
          return undefined
        }
        return parsed.value
      }
      return migrated
    } catch (error) {
      this.reportError(packId, `components.migrateLegacy:${token.id}`, error)
      return undefined
    }
  }

  // -------------------------------------------------------------------------
  // Resources
  // -------------------------------------------------------------------------

  private registerResource<T>(
    packId: string,
    token: ResourceToken<T>,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry = { packId, token: token as ResourceToken<unknown> }
    this.resources.set(token.id, entry)
    if (this.world && !this.world.hasResource(token) && token.defaultValue) {
      this.world.setResource(token, token.defaultValue())
    }

    return bindSignalDispose(effectiveSignal, () => {
      if (this.resources.get(token.id) === entry) {
        this.resources.delete(token.id)
      }
    })
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------

  private registerSetting<T>(
    packId: string,
    token: SettingToken<T>,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedSetting = {
      packId,
      token
    }
    this.settings.set(token.id, entry)
    if (!this.settingValues.has(token.id)) {
      this.settingValues.set(token.id, token.defaultValue)
      this.world?.setSettingValue(token, token.defaultValue, {
        markChanged: false
      })
    }

    return bindSignalDispose(effectiveSignal, () => {
      if (this.settings.get(token.id) === entry) {
        this.settings.delete(token.id)
      }
    })
  }

  getSetting<T>(token: SettingToken<T>): T {
    if (this.settingValues.has(token.id)) {
      const raw = this.settingValues.get(token.id)
      const parsed = token.schema.parse(raw)
      if (parsed.ok) return parsed.value
    }
    return token.defaultValue
  }

  getSettingRaw(id: string): unknown {
    if (this.settingValues.has(id)) return this.settingValues.get(id)
    return this.settings.get(id)?.token.defaultValue
  }

  setSetting<T>(token: SettingToken<T>, value: T): boolean {
    const parsed = token.schema.parse(value)
    if (!parsed.ok) {
      this.reportError(
        'host',
        `settings.set:${token.id}`,
        new TypeError(
          `[extApiEcs] Setting "${token.id}" failed schema validation: ${parsed.error}`
        )
      )
      return false
    }
    const prev = this.getSetting(token)
    if (Object.is(prev, parsed.value)) return true
    this.settingValues.set(token.id, parsed.value)
    this.world?.setSettingValue(token, parsed.value, { markChanged: true })
    return true
  }

  listSettings(): readonly OwnedSetting[] {
    return [...this.settings.values()].sort((a, b) =>
      compareIds(a.token.id, b.token.id)
    )
  }

  // -------------------------------------------------------------------------
  // Storage Tokens
  // -------------------------------------------------------------------------

  private registerStorage<T>(
    packId: string,
    token: StorageToken<T>,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedStorage = {
      packId,
      token
    }
    this.storage.set(token.key, entry)

    return bindSignalDispose(effectiveSignal, () => {
      if (this.storage.get(token.key) === entry) {
        this.storage.delete(token.key)
      }
    })
  }

  // -------------------------------------------------------------------------
  // Commands & Actions
  // -------------------------------------------------------------------------

  private registerCommand(
    packId: string,
    registration: CommandRegistration,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedCommand = { packId, registration }
    this.commands.set(registration.token.id, entry)

    return bindSignalDispose(effectiveSignal, () => {
      if (this.commands.get(registration.token.id) === entry) {
        this.commands.delete(registration.token.id)
      }
    })
  }

  getCommand(id: string): OwnedCommand | undefined {
    return this.commands.get(id)
  }

  async executeCommand(
    commandId: string,
    ctx: Omit<CommandRunCtx, 'command'>
  ): Promise<boolean> {
    const owned = this.commands.get(commandId)
    if (!owned) return false
    const runCtx: CommandRunCtx = {
      ...ctx,
      command: owned.registration.token
    }
    try {
      await owned.registration.run(runCtx)
    } catch (error) {
      this.reportError(owned.packId, `commands.run:${commandId}`, error)
    }
    for (const observer of this.listCommandObservers(commandId)) {
      try {
        await observer.entry.handler(runCtx)
      } catch (error) {
        this.reportError(
          observer.packId,
          `observers.command:${commandId}`,
          error
        )
      }
    }
    return true
  }

  private registerAction<Payload>(
    packId: string,
    token: ActionToken<Payload>,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedAction = {
      packId,
      token
    }
    this.actions.set(token.id, entry)

    return bindSignalDispose(effectiveSignal, () => {
      if (this.actions.get(token.id) === entry) {
        this.actions.delete(token.id)
      }
    })
  }

  getAction(id: string): OwnedAction | undefined {
    return this.actions.get(id)
  }

  // -------------------------------------------------------------------------
  // Menus (Sorted by (group, packId, order, id))
  // -------------------------------------------------------------------------

  private registerMenu(
    packId: string,
    contribution: MenuContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedMenuContribution = { packId, contribution }
    this.menus.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.menus.indexOf(entry)
      if (idx !== -1) {
        this.menus.splice(idx, 1)
      }
    })
  }

  private wrapMenuRun(
    packId: string,
    item: MenuAction,
    ctx: MenuContext
  ): (() => Promise<void>) | undefined {
    const runFn = item.run
    if (!runFn) return undefined
    return async () => {
      try {
        await runFn(ctx)
      } catch (error) {
        this.reportError(packId, `menus.run:${item.id}`, error)
      }
    }
  }

  private resolveMenuItem(
    packId: string,
    item: MenuAction,
    ctx: MenuContext
  ): ResolvedEcsMenuAction | undefined {
    try {
      if (item.when && !item.when(ctx)) return undefined
      const label =
        typeof item.label === 'function' ? item.label(ctx) : item.label
      return {
        packId,
        id: item.id,
        label,
        icon: item.icon,
        group: item.group,
        order: item.order ?? 0,
        command: item.command,
        run: this.wrapMenuRun(packId, item, ctx),
        children: item.children ? item.children(ctx) : undefined
      }
    } catch (error) {
      this.reportError(packId, `menus.resolve:${item.id}`, error)
      return undefined
    }
  }

  collectMenuActions(
    target: MenuTarget,
    ctx: MenuContext
  ): readonly ResolvedEcsMenuAction[] {
    const resolved: ResolvedEcsMenuAction[] = []

    for (const { packId, contribution } of this.menus) {
      if (contribution.target !== target) continue
      for (const item of contribution.items) {
        const action = this.resolveMenuItem(packId, item, ctx)
        if (action) resolved.push(action)
      }
    }

    return resolved.sort(compareResolvedMenuActions)
  }

  // -------------------------------------------------------------------------
  // Completions (Fan-Out Merge, Deduped by label + Ranked by priority)
  // -------------------------------------------------------------------------

  registerCompletion(
    packId: string,
    contribution: PrioritizedCompletionContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedCompletion = { packId, contribution }
    this.completions.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.completions.indexOf(entry)
      if (idx !== -1) {
        this.completions.splice(idx, 1)
      }
    })
  }

  async queryCompletions(
    request: CompletionRequest,
    world: WorldReader,
    opts?: { readonly inputType?: string; readonly signal?: AbortSignal }
  ): Promise<readonly PrioritizedCompletionItem[]> {
    const signal = opts?.signal ?? new AbortController().signal
    if (signal.aborted) return []

    const matching = this.completions.filter(({ contribution }) =>
      matchesCompletionRequest(contribution, request, opts?.inputType)
    )

    interface RankedItem {
      readonly item: PrioritizedCompletionItem
      readonly priority: number
      readonly packId: string
      readonly index: number
    }

    const batches = await Promise.all(
      matching.map(async ({ packId, contribution }) => {
        if (signal.aborted) return [] as RankedItem[]
        try {
          const items = await contribution.provide(request, world, signal)
          const providerPriority = contribution.priority ?? 0
          return items.map((raw, index) => {
            const item = raw as PrioritizedCompletionItem
            return {
              item,
              priority: item.priority ?? providerPriority,
              packId,
              index
            }
          })
        } catch (error) {
          this.reportError(
            packId,
            `completions.provide:${contribution.id}`,
            error
          )
          return [] as RankedItem[]
        }
      })
    )

    const flattened = batches.flat()
    flattened.sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority
      const packDiff = compareIds(a.packId, b.packId)
      if (packDiff !== 0) return packDiff
      return a.index - b.index
    })

    const deduped: PrioritizedCompletionItem[] = []
    const seenLabels = new Set<string>()
    for (const entry of flattened) {
      if (seenLabels.has(entry.item.label)) continue
      seenLabels.add(entry.item.label)
      deduped.push(entry.item)
    }

    return deduped
  }

  // -------------------------------------------------------------------------
  // Keybindings (Single-Winner Host Keymap Sorted by (priority desc, packId))
  // -------------------------------------------------------------------------

  registerKeybinding(
    packId: string,
    contribution: PrioritizedKeybindingContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const normalizedCombo = normalizeKeyCombo(contribution.shortcut)
    const entry: OwnedKeybinding = {
      packId,
      normalizedCombo,
      priority: contribution.priority ?? 0,
      contribution
    }

    this.keybindings.push(entry)
    this.sortKeybindings()
    this.recomputeKeybindingConflicts(true, entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.keybindings.indexOf(entry)
      if (idx !== -1) {
        this.keybindings.splice(idx, 1)
        this.recomputeKeybindingConflicts(false)
      }
    })
  }

  private sortKeybindings(): void {
    this.keybindings.sort((a, b) => {
      if (a.priority !== b.priority) return b.priority - a.priority
      const packDiff = compareIds(a.packId, b.packId)
      if (packDiff !== 0) return packDiff
      return compareIds(a.contribution.id, b.contribution.id)
    })
  }

  private recomputeKeybindingConflicts(
    warnOnNew: boolean,
    newlyAdded?: OwnedKeybinding
  ): void {
    const conflicts: KeybindingConflict[] = []
    for (const list of groupKeybindingsByScopedCombo(
      this.keybindings
    ).values()) {
      conflicts.push(...collectComboConflicts(list, warnOnNew, newlyAdded))
    }
    this.keybindingConflicts = conflicts
  }

  private evaluateKeybindingWhen(
    entry: OwnedKeybinding,
    world: WorldReader | undefined
  ): boolean {
    if (!entry.contribution.when || !world) return true
    try {
      return entry.contribution.when(world)
    } catch (error) {
      this.reportError(
        entry.packId,
        `keybindings.when:${entry.contribution.id}`,
        error
      )
      return false
    }
  }

  private matchesKeybindingContext(
    entry: OwnedKeybinding,
    opts?: {
      readonly scope?: KeybindingContribution['scope']
      readonly inputType?: string
      readonly world?: WorldReader
    }
  ): boolean {
    if (!matchesKeybindingScope(entry.contribution.scope, opts?.scope)) {
      return false
    }
    if (!matchesInputTypes(entry.contribution.inputTypes, opts?.inputType)) {
      return false
    }
    return this.evaluateKeybindingWhen(entry, opts?.world)
  }

  resolveKeybinding(
    shortcut: string,
    opts?: {
      readonly scope?: KeybindingContribution['scope']
      readonly inputType?: string
      readonly world?: WorldReader
    }
  ): OwnedKeybinding | undefined {
    const normalized = normalizeKeyCombo(shortcut)
    if (!normalized) return undefined

    let fallbackGlobal: OwnedKeybinding | undefined
    for (const entry of this.keybindings) {
      if (entry.normalizedCombo !== normalized) continue
      if (!this.matchesKeybindingContext(entry, opts)) continue
      if (isFallbackGlobalKeybinding(entry, opts?.scope)) {
        fallbackGlobal ??= entry
        continue
      }
      return entry
    }
    return fallbackGlobal
  }

  executeTextKeybinding(
    shortcut: string,
    input: TextCommandInput,
    opts?: { readonly inputType?: string; readonly world?: WorldReader }
  ): TextCommandEdit | undefined {
    const winner = this.resolveKeybinding(shortcut, {
      scope: 'editor',
      inputType: opts?.inputType,
      world: opts?.world
    })
    if (!winner?.contribution.applyText) return undefined
    try {
      return winner.contribution.applyText(input)
    } catch (error) {
      this.reportError(
        winner.packId,
        `keybindings.applyText:${winner.contribution.id}`,
        error
      )
      return undefined
    }
  }

  listKeybindings(): readonly OwnedKeybinding[] {
    return [...this.keybindings]
  }

  getKeybindingConflicts(): readonly KeybindingConflict[] {
    return [...this.keybindingConflicts]
  }

  // -------------------------------------------------------------------------
  // Prompt Transforms (Sorted by (stageOrder, order ?? 0, packId, id))
  // -------------------------------------------------------------------------

  registerPromptTransform(
    packId: string,
    contribution: OrderedPromptTransformContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedPromptTransform = {
      packId,
      order: contribution.order ?? 0,
      contribution
    }
    this.promptTransforms.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.promptTransforms.indexOf(entry)
      if (idx !== -1) {
        this.promptTransforms.splice(idx, 1)
      }
    })
  }

  listPromptTransforms(
    stage?: PromptTransformStage
  ): readonly OwnedPromptTransform[] {
    const filtered = stage
      ? this.promptTransforms.filter(
          (entry) => entry.contribution.stage === stage
        )
      : [...this.promptTransforms]

    return filtered.sort((a, b) => {
      const stageDiff =
        STAGE_ORDER[a.contribution.stage] - STAGE_ORDER[b.contribution.stage]
      if (stageDiff !== 0) return stageDiff
      const specificityDiff =
        promptTransformSpecificity(a) - promptTransformSpecificity(b)
      if (specificityDiff !== 0) return specificityDiff
      if (a.order !== b.order) return a.order - b.order
      const packDiff = compareIds(a.packId, b.packId)
      if (packDiff !== 0) return packDiff
      return compareIds(a.contribution.id, b.contribution.id)
    })
  }

  hasPromptTransforms(): boolean {
    return this.promptTransforms.length > 0
  }

  // -------------------------------------------------------------------------
  // Connection Validators (First veto wins)
  // -------------------------------------------------------------------------

  private registerConnectionValidator(
    packId: string,
    contribution: ConnectionValidatorContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedConnectionValidator = { packId, contribution }
    this.connectionValidators.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.connectionValidators.indexOf(entry)
      if (idx !== -1) {
        this.connectionValidators.splice(idx, 1)
      }
    })
  }

  // Called via runtime.registries in registryAccess.ts
  validateConnection(
    request: ConnectionValidationRequest
  ): ConnectionValidationOutcome {
    const sorted = sortOwnedByPackAndId(this.connectionValidators)

    for (const { packId, contribution } of sorted) {
      try {
        const result = contribution.validate(request)
        if (result === false) {
          return {
            allowed: false,
            vetoedBy: { packId, id: contribution.id }
          }
        }
        if (typeof result === 'object') {
          const allowedFlag =
            'allowed' in result
              ? (result as { readonly allowed?: boolean }).allowed
              : result.allow
          if (allowedFlag === false) {
            return {
              allowed: false,
              reason: result.reason,
              vetoedBy: { packId, id: contribution.id }
            }
          }
        }
      } catch (error) {
        this.reportError(
          packId,
          `connectionValidators.validate:${contribution.id}`,
          error
        )
      }
    }

    return { allowed: true }
  }

  // -------------------------------------------------------------------------
  // Drop, Import & Double-Click Handlers
  // -------------------------------------------------------------------------

  private registerDropHandler(
    packId: string,
    contribution: DropHandlerContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedDropHandler = { packId, contribution }
    this.dropHandlers.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.dropHandlers.indexOf(entry)
      if (idx !== -1) {
        this.dropHandlers.splice(idx, 1)
      }
    })
  }

  private doesDropHandlerAccept(
    packId: string,
    contribution: DropHandlerContribution,
    nodeType: string,
    file: { readonly name?: string; readonly type: string }
  ): boolean {
    if (!matchesNodeTypes(contribution.nodeTypes, nodeType)) return false
    if (!contribution.accept) return true
    try {
      return contribution.accept(file)
    } catch (error) {
      this.reportError(packId, `dropHandlers.accept:${contribution.id}`, error)
      return false
    }
  }

  private async tryRunDropHandler(
    packId: string,
    contribution: DropHandlerContribution,
    payload: NodeDropPayload
  ): Promise<boolean> {
    try {
      return await contribution.onDrop(payload)
    } catch (error) {
      this.reportError(packId, `dropHandlers.onDrop:${contribution.id}`, error)
      return false
    }
  }

  // Called via runtime.registries in registryAccess.ts
  canDropOnNode(
    nodeType: string,
    file: { readonly name?: string; readonly type: string }
  ): boolean {
    return this.dropHandlers.some(({ packId, contribution }) =>
      this.doesDropHandlerAccept(packId, contribution, nodeType, file)
    )
  }

  // Called via runtime.registries in registryAccess.ts
  async dispatchNodeDrop(payload: NodeDropPayload): Promise<boolean> {
    const sorted = sortOwnedByPackAndId(this.dropHandlers)
    const fileMeta = { name: payload.file.name, type: payload.file.type }

    for (const { packId, contribution } of sorted) {
      if (
        !this.doesDropHandlerAccept(
          packId,
          contribution,
          payload.nodeType,
          fileMeta
        )
      ) {
        continue
      }
      if (await this.tryRunDropHandler(packId, contribution, payload)) {
        return true
      }
    }
    return false
  }

  private registerImportHandler(
    packId: string,
    contribution: ImportHandlerContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedImportHandler = { packId, contribution }
    this.importHandlers.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.importHandlers.indexOf(entry)
      if (idx !== -1) {
        this.importHandlers.splice(idx, 1)
      }
    })
  }

  private async tryParseImport(
    packId: string,
    contribution: ImportHandlerContribution,
    payload: WorkflowImportPayload
  ): Promise<WorkflowImportResult> {
    try {
      return await contribution.parse(payload)
    } catch (error) {
      this.reportError(packId, `importHandlers.parse:${contribution.id}`, error)
      return undefined
    }
  }

  // Called via runtime.registries in registryAccess.ts
  async runImportHandlers(
    payload: WorkflowImportPayload
  ): Promise<WorkflowImportResult> {
    const sorted = sortOwnedByPackAndId(this.importHandlers)
    const lowerName = payload.name.toLowerCase()

    for (const { packId, contribution } of sorted) {
      if (!matchesImportHandler(contribution, payload, lowerName)) continue
      const result = await this.tryParseImport(packId, contribution, payload)
      if (result !== undefined) return result
    }
    return undefined
  }

  private registerDoubleClickHandler(
    packId: string,
    contribution: DoubleClickContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedDoubleClickHandler = { packId, contribution }
    this.doubleClickHandlers.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.doubleClickHandlers.indexOf(entry)
      if (idx !== -1) {
        this.doubleClickHandlers.splice(idx, 1)
      }
    })
  }

  // Called via runtime.registries in registryAccess.ts
  async dispatchNodeDoubleClick(
    ctx: Parameters<DoubleClickContribution['onDoubleClick']>[0]
  ): Promise<boolean> {
    const sorted = sortOwnedByPackAndId(this.doubleClickHandlers)

    for (const { packId, contribution } of sorted) {
      if (!matchesNodeTypes(contribution.nodeTypes, ctx.nodeType)) {
        continue
      }
      try {
        const handled = await contribution.onDoubleClick(ctx)
        if (handled === true) return true
      } catch (error) {
        this.reportError(
          packId,
          `doubleClickHandlers.onDoubleClick:${contribution.id}`,
          error
        )
      }
    }
    return false
  }

  // -------------------------------------------------------------------------
  // Asset Metadata Providers
  // -------------------------------------------------------------------------

  private registerAssetMetadataProvider(
    packId: string,
    contribution: AssetMetadataProviderContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedAssetMetadataProvider = { packId, contribution }
    this.assetMetadataProviders.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.assetMetadataProviders.indexOf(entry)
      if (idx !== -1) {
        this.assetMetadataProviders.splice(idx, 1)
      }
    })
  }

  private async invokeAssetMetadataProvider(
    owned: OwnedAssetMetadataProvider,
    asset: AssetRef,
    ctx: { readonly world: WorldReader; readonly signal: AbortSignal }
  ): Promise<AssetMetadata | undefined> {
    try {
      return await owned.contribution.getMetadata(asset, ctx)
    } catch (error) {
      this.reportError(
        owned.packId,
        `assetMetadataProviders.getMetadata:${owned.contribution.id}`,
        error
      )
      return undefined
    }
  }

  async queryAssetMetadata(
    asset: AssetRef,
    world: WorldReader,
    opts?: { readonly signal?: AbortSignal }
  ): Promise<AssetMetadata | undefined> {
    const signal = opts?.signal ?? new AbortController().signal
    if (signal.aborted) return undefined

    const matching = sortOwnedByPackAndId(
      this.assetMetadataProviders.filter(
        ({ contribution }) =>
          contribution.folders.includes(asset.folder) ||
          contribution.folders.includes('*')
      )
    )
    if (matching.length === 0) return undefined

    const results = await Promise.all(
      matching.map((owned) =>
        this.invokeAssetMetadataProvider(owned, asset, { world, signal })
      )
    )

    let merged: AssetMetadata | undefined
    for (const meta of results) {
      if (meta) {
        merged = mergeAssetMetadata(merged, meta)
      }
    }
    return merged
  }

  // -------------------------------------------------------------------------
  // Widget Renderers & Attached Widgets
  // -------------------------------------------------------------------------

  private registerWidgetRenderer(
    packId: string,
    contribution: WidgetRendererContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedWidgetRenderer = { packId, contribution }
    this.widgetRenderers.set(contribution.widgetType, entry)

    return bindSignalDispose(effectiveSignal, () => {
      if (this.widgetRenderers.get(contribution.widgetType) === entry) {
        this.widgetRenderers.delete(contribution.widgetType)
      }
    })
  }

  // Called via runtime.registries in registryAccess.ts
  getWidgetRenderer(widgetType: string): OwnedWidgetRenderer | undefined {
    return this.widgetRenderers.get(widgetType)
  }

  private registerAttachedWidget(
    packId: string,
    contribution: AttachedWidgetContribution,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const entry: OwnedAttachedWidget = {
      packId,
      contribution: { ...contribution, serialize: false }
    }
    this.attachedWidgets.push(entry)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.attachedWidgets.indexOf(entry)
      if (idx !== -1) {
        this.attachedWidgets.splice(idx, 1)
      }
    })
  }

  // Called via runtime.registries in registryAccess.ts
  listAttachedWidgets(nodeType?: string): readonly OwnedAttachedWidget[] {
    const matched =
      nodeType === undefined
        ? this.attachedWidgets
        : this.attachedWidgets.filter(
            ({ contribution }) =>
              contribution.nodeTypes.includes(nodeType) ||
              contribution.nodeTypes.includes('*')
          )

    return sortOwnedByPackAndId(matched)
  }

  // -------------------------------------------------------------------------
  // Custom Slot Type Colors
  // -------------------------------------------------------------------------

  registerTypeColor(
    packId: string,
    slotType: string,
    color: string,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    const normalized = slotType.trim()
    if (!normalized) return () => {}
    const entry: OwnedTypeColor = { color, packId }
    this.typeColors.set(normalized, entry)
    return bindSignalDispose(effectiveSignal, () => {
      if (this.typeColors.get(normalized) === entry) {
        this.typeColors.delete(normalized)
      }
    })
  }

  // Called via runtime.registries in registryAccess.ts
  getTypeColor(slotType: string): string | undefined {
    return this.typeColors.get(slotType.trim())?.color
  }

  // -------------------------------------------------------------------------
  // Observers (Execution, Action, Command)
  // -------------------------------------------------------------------------

  private registerObserver(
    packId: string,
    entry: ObserverEntry,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    const owned: OwnedObserver = { packId, entry }
    this.observers.push(owned)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = this.observers.indexOf(owned)
      if (idx !== -1) {
        this.observers.splice(idx, 1)
      }
    })
  }

  listExecutionObservers<K extends keyof ExecutionEventMap>(
    event: K
  ): readonly {
    readonly packId: string
    readonly entry: ExecutionObserverEntry<K>
  }[] {
    const out: {
      readonly packId: string
      readonly entry: ExecutionObserverEntry<K>
    }[] = []
    for (const owned of this.observers) {
      if (owned.entry.event === event) {
        out.push({
          packId: owned.packId,
          entry: owned.entry as unknown as ExecutionObserverEntry<K>
        })
      }
    }
    return out.sort((a, b) => compareIds(a.packId, b.packId))
  }

  private collectObservers<E extends ObserverEntry>(
    match: (entry: ObserverEntry) => entry is E
  ): readonly { readonly packId: string; readonly entry: E }[] {
    const out: { readonly packId: string; readonly entry: E }[] = []
    for (const owned of this.observers) {
      if (match(owned.entry)) {
        out.push({ packId: owned.packId, entry: owned.entry })
      }
    }
    return out.sort((a, b) => compareIds(a.packId, b.packId))
  }

  listBackendMessageObservers(messageEvent?: string): readonly {
    readonly packId: string
    readonly entry: BackendMessageObserverEntry
  }[] {
    return this.collectObservers(
      (entry): entry is BackendMessageObserverEntry => {
        if (entry.event !== 'backend:message') return false
        const filterEvent = entry.filter?.event
        return (
          messageEvent === undefined ||
          filterEvent === undefined ||
          filterEvent === messageEvent
        )
      }
    )
  }

  listObservedBackendMessageEvents(): readonly string[] {
    const events = new Set<string>()
    for (const owned of this.observers) {
      if (owned.entry.event !== 'backend:message') continue
      const filterEvent = owned.entry.filter?.event
      if (filterEvent) events.add(filterEvent)
    }
    return [...events].sort(compareIds)
  }

  listActionObservers(actionId?: string): readonly {
    readonly packId: string
    readonly entry: ActionObserverEntry
  }[] {
    return this.collectObservers(
      (entry): entry is ActionObserverEntry =>
        entry.event === 'action' &&
        (actionId === undefined ||
          entry.token === undefined ||
          entry.token.id === actionId)
    )
  }

  listCommandObservers(commandId?: string): readonly {
    readonly packId: string
    readonly entry: CommandObserverEntry
  }[] {
    return this.collectObservers(
      (entry): entry is CommandObserverEntry =>
        entry.event === 'command' &&
        (commandId === undefined ||
          entry.token === undefined ||
          entry.token.id === commandId)
    )
  }

  // -------------------------------------------------------------------------
  // Phase Systems (load, edit, present, exec)
  // -------------------------------------------------------------------------

  private registerSystem<P extends EcsPhase>(
    packId: string,
    phase: P,
    system: PhaseSystem<PhaseCtxMap[P]>,
    signal?: AbortSignal
  ): Unsubscribe {
    const effectiveSignal = this.resolveSignal(packId, signal)
    if (effectiveSignal.aborted) return () => {}

    this.systemAutoIdCounter += 1
    const normalized: RegisteredSystem<P> =
      typeof system === 'function'
        ? {
            packId,
            phase,
            id: `${packId}:${phase}:${this.systemAutoIdCounter}`,
            order: 0,
            run: system
          }
        : {
            packId,
            phase,
            id: system.id ?? `${packId}:${phase}:${this.systemAutoIdCounter}`,
            order: system.order ?? 0,
            run: system.run
          }

    const bucket = this.systems[phase] as unknown as RegisteredSystem<P>[]
    bucket.push(normalized)

    return bindSignalDispose(effectiveSignal, () => {
      const idx = bucket.indexOf(normalized)
      if (idx !== -1) {
        bucket.splice(idx, 1)
      }
    })
  }

  listSystems<P extends EcsPhase>(phase: P): readonly RegisteredSystem<P>[] {
    const bucket = this.systems[phase] as unknown as RegisteredSystem<P>[]
    return [...bucket].sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order
      const packDiff = compareIds(a.packId, b.packId)
      if (packDiff !== 0) return packDiff
      return compareIds(a.id, b.id)
    })
  }

  // -------------------------------------------------------------------------
  // Diagnostics
  // -------------------------------------------------------------------------

  getDiagnostics(): EcsRegistriesDiagnostics {
    return {
      packs: this.listPacks(),
      counts: {
        packs: this.packs.size,
        components: this.components.size,
        resources: this.resources.size,
        settings: this.settings.size,
        storage: this.storage.size,
        commands: this.commands.size,
        actions: this.actions.size,
        menus: this.menus.length,
        completions: this.completions.length,
        keybindings: this.keybindings.length,
        promptTransforms: this.promptTransforms.length,
        connectionValidators: this.connectionValidators.length,
        dropHandlers: this.dropHandlers.length,
        importHandlers: this.importHandlers.length,
        doubleClickHandlers: this.doubleClickHandlers.length,
        assetMetadataProviders: this.assetMetadataProviders.length,
        widgetRenderers: this.widgetRenderers.size,
        attachedWidgets: this.attachedWidgets.length,
        typeColors: this.typeColors.size,
        observers: this.observers.length,
        systems: {
          load: this.systems.load.length,
          edit: this.systems.edit.length,
          present: this.systems.present.length,
          exec: this.systems.exec.length
        }
      },
      keybindingConflicts: this.getKeybindingConflicts()
    }
  }
}
