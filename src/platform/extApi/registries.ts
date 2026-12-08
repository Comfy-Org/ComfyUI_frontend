import { isSavableJsonValue } from './schema'
import type {
  AssetMetadata,
  AssetMetadataProvider,
  AssetsService,
  AttachedWidgetDefinition,
  CompletionItem,
  CompletionProvider,
  CompletionQuery,
  ConnectionCandidate,
  DocumentReader,
  DocumentUid,
  EditorsService,
  EphemeralPresentWriter,
  InteractionRulesService,
  JsonValue,
  MenuActionDefinition,
  MenuContext,
  MenusService,
  MenuTarget,
  NodeDropHandler,
  NodeId,
  NodeOverlayService,
  NodeRecord,
  NodeStatusOverlay,
  PackId,
  PromptAssetsHelper,
  TextCommandDefinition,
  TextCommandEdit,
  TextCommandInput,
  Unsubscribe,
  WidgetNormalizeEvent,
  WidgetPresentation,
  WidgetRecord,
  WidgetTypeDefinition,
  WidgetsService,
  WorkflowImporter
} from './types'

const PROTECTED_CORE_SLOT_TYPES = new Set([
  'MODEL',
  'CLIP',
  'VAE',
  'CONDITIONING',
  'LATENT',
  'IMAGE',
  'MASK',
  'CONTROL_NET',
  'STYLE_MODEL',
  'CLIP_VISION',
  'CLIP_VISION_OUTPUT',
  'UPSCALE_MODEL',
  'GLIGEN',
  'AUDIO',
  'VIDEO',
  'STRING',
  'INT',
  'FLOAT',
  'BOOLEAN',
  'COMBO',
  '*'
])

export interface RegisteredWidgetType {
  readonly packId: PackId
  readonly type: string
  readonly definition: WidgetTypeDefinition
}

interface RegisteredAttachedWidget {
  readonly packId: PackId
  readonly nodeTypes: readonly string[]
  readonly definition: AttachedWidgetDefinition
}

interface KeymapConflict {
  readonly keybinding: string
  readonly winnerPackId: PackId
  readonly winnerCommandId: string
  readonly shadowedPackId: PackId
  readonly shadowedCommandId: string
}

export interface ResolvedMenuAction {
  readonly packId: PackId
  readonly id: string
  readonly group: string | undefined
  readonly order: number
  readonly label: string
  readonly run?: () => void | Promise<void>
  readonly children?: readonly {
    readonly id: string
    readonly label: string
    readonly run: () => void
  }[]
}

export interface NodeOverlaySnapshot {
  readonly status: NodeStatusOverlay | null
  readonly progress: number | null
}

interface OwnedEntry<T> {
  readonly packId: PackId
  readonly value: T
}

interface OverlayEntry {
  readonly packId: PackId
  status: NodeStatusOverlay | null
  progress: number | null
}

function normalizeProgress(raw: number | null | undefined): number | null {
  if (raw === null || raw === undefined || !Number.isFinite(raw)) return null
  return Math.max(0, Math.min(1, raw))
}

function importerMatchesFile(
  importer: WorkflowImporter,
  byteLength: number,
  meta: { readonly name: string; readonly type: string }
): boolean {
  if (byteLength > importer.maxBytes) return false
  const hasMime = Boolean(importer.mimeTypes && importer.mimeTypes.length > 0)
  const hasExt = Boolean(importer.extensions && importer.extensions.length > 0)
  if (!hasMime && !hasExt) return true
  const mimeMatch = Boolean(importer.mimeTypes?.includes(meta.type))
  const lowerName = meta.name.toLowerCase()
  const extMatch = Boolean(
    importer.extensions?.some((ext) => lowerName.endsWith(ext.toLowerCase()))
  )
  return mimeMatch || extMatch
}

function overlayKey(docUid: DocumentUid, nodeId: NodeId): string {
  return `${docUid}\0${nodeId}`
}

function bindAutoDispose(
  signal: AbortSignal,
  cleanup: () => void
): Unsubscribe {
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

export interface ExtensionRegistries {
  createWidgetsService(packId: PackId, signal: AbortSignal): WidgetsService
  createEditorsService(packId: PackId, signal: AbortSignal): EditorsService
  createAssetsService(
    packId: PackId,
    signal: AbortSignal,
    uploader?: PromptAssetsHelper
  ): AssetsService
  createMenusService(packId: PackId, signal: AbortSignal): MenusService
  createRulesService(
    packId: PackId,
    signal: AbortSignal
  ): InteractionRulesService
  createOverlayService(packId: PackId, signal: AbortSignal): NodeOverlayService
  registerImporter(
    packId: PackId,
    importer: WorkflowImporter,
    signal: AbortSignal
  ): Unsubscribe
  setCustomTypeColor(
    packId: PackId,
    slotType: string,
    color: string,
    signal: AbortSignal
  ): Unsubscribe
  getCustomTypeColor(slotType: string): string | undefined
  listCustomTypeColors(): Readonly<Record<string, string>>
  hasConnectionRules(): boolean
  hasWidgetNormalizers(): boolean
  hasImporters(): boolean
  canDropOnNode(
    nodeType: string,
    file: { readonly name?: string; readonly type: string }
  ): boolean

  getWidgetType(type: string): RegisteredWidgetType | undefined
  listWidgetTypes(): readonly RegisteredWidgetType[]
  listAttachedWidgets(nodeType: string): readonly RegisteredAttachedWidget[]
  executeTextCommand(
    keybinding: string,
    input: TextCommandInput,
    options?: { readonly inputType?: string }
  ): TextCommandEdit | undefined
  getKeymapConflicts(): readonly KeymapConflict[]
  hasCompletionProviders(): boolean
  hasAssetMetadataProviders(): boolean
  onRegistryChange(listener: () => void): Unsubscribe
  queryCompletions(
    query: CompletionQuery,
    options?: { readonly inputType?: string; readonly signal?: AbortSignal }
  ): Promise<readonly CompletionItem[]>
  resolveAssetMetadata(
    folder: string,
    filename: string,
    signal?: AbortSignal
  ): Promise<AssetMetadata | undefined>
  collectMenuActions(
    target: MenuTarget,
    ctx: MenuContext,
    getEphemeralWriter?: (
      packId: PackId,
      docUid: DocumentUid
    ) => EphemeralPresentWriter | undefined
  ): readonly ResolvedMenuAction[]
  evaluateConnectionRules(candidate: ConnectionCandidate): boolean
  evaluateWidgetPresentation(
    node: NodeRecord,
    widget: WidgetRecord
  ): WidgetPresentation
  dispatchNodeDoubleClick(doc: DocumentReader, nodeId: NodeId): void
  normalizeWidgetValue(event: WidgetNormalizeEvent): JsonValue
  dispatchNodeDrop(
    doc: DocumentReader,
    nodeId: NodeId,
    nodeType: string,
    file: File
  ): Promise<boolean>
  getNodeOverlay(
    docUid: DocumentUid,
    nodeId: NodeId
  ): NodeOverlaySnapshot | undefined
  onOverlayChange(
    listener: (event: {
      readonly docUid: DocumentUid
      readonly nodeId: NodeId
      readonly overlay: NodeOverlaySnapshot | undefined
    }) => void
  ): Unsubscribe
  runWorkflowImporters(
    bytes: Uint8Array,
    meta: { readonly name: string; readonly type: string }
  ): Promise<
    | { readonly workflow: Record<string, unknown> | string }
    | { readonly prompt: Record<string, unknown> | string }
    | undefined
  >
}

/** Creates the host-consumable reactive registries for extension contributions. */
export function createExtensionRegistries(
  reportFailure: (packId: PackId, area: string, error: unknown) => void
): ExtensionRegistries {
  const widgetTypes = new Map<string, RegisteredWidgetType>()
  const attachedWidgets: RegisteredAttachedWidget[] = []
  const completionProviders: OwnedEntry<CompletionProvider>[] = []
  const textCommands: OwnedEntry<TextCommandDefinition>[] = []
  const keymapConflicts: KeymapConflict[] = []
  const metadataProviders: OwnedEntry<AssetMetadataProvider>[] = []
  const menuActions: OwnedEntry<MenuActionDefinition>[] = []
  const connectionRules: OwnedEntry<
    (candidate: ConnectionCandidate) => boolean
  >[] = []
  const dropHandlers: OwnedEntry<NodeDropHandler>[] = []
  const presentationRules: OwnedEntry<
    (node: NodeRecord, widget: WidgetRecord) => WidgetPresentation | undefined
  >[] = []
  const doubleClickListeners: OwnedEntry<
    (event: { readonly doc: DocumentReader; readonly nodeId: NodeId }) => void
  >[] = []
  const widgetNormalizers: OwnedEntry<
    (event: WidgetNormalizeEvent) => JsonValue | undefined
  >[] = []
  const customTypeColors = new Map<
    string,
    { readonly packId: PackId; readonly color: string }
  >()
  const importers: OwnedEntry<WorkflowImporter>[] = []
  const overlays = new Map<string, OverlayEntry[]>()
  const overlayListeners = new Set<
    (event: {
      readonly docUid: DocumentUid
      readonly nodeId: NodeId
      readonly overlay: NodeOverlaySnapshot | undefined
    }) => void
  >()
  const registryListeners = new Set<() => void>()

  function notifyRegistryChange(): void {
    for (const listener of registryListeners) {
      try {
        listener()
      } catch (error) {
        reportFailure('host' as PackId, 'registries.changeListener', error)
      }
    }
  }

  function removeOwned<T>(list: OwnedEntry<T>[], entry: OwnedEntry<T>): void {
    const idx = list.indexOf(entry)
    if (idx !== -1) {
      list.splice(idx, 1)
      notifyRegistryChange()
    }
  }

  function computeOverlaySnapshot(
    docUid: DocumentUid,
    nodeId: NodeId
  ): NodeOverlaySnapshot | undefined {
    const list = overlays.get(overlayKey(docUid, nodeId))
    if (!list || list.length === 0) return undefined
    let status: NodeStatusOverlay | null = null
    let progress: number | null = null
    for (const entry of list) {
      if (entry.status !== null) status = entry.status
      if (entry.progress !== null) progress = entry.progress
    }
    return status === null && progress === null
      ? undefined
      : { status, progress }
  }

  function notifyOverlay(docUid: DocumentUid, nodeId: NodeId): void {
    const overlay = computeOverlaySnapshot(docUid, nodeId)
    for (const listener of overlayListeners) {
      try {
        listener({ docUid, nodeId, overlay })
      } catch (error) {
        reportFailure('host' as PackId, 'nodes.overlayListener', error)
      }
    }
  }

  function createWidgetsService(
    packId: PackId,
    signal: AbortSignal
  ): WidgetsService {
    return {
      defineType(type, definition) {
        if (signal.aborted) return () => {}
        const registered: RegisteredWidgetType = { packId, type, definition }
        widgetTypes.set(type, registered)
        notifyRegistryChange()
        return bindAutoDispose(signal, () => {
          if (widgetTypes.get(type) === registered) {
            widgetTypes.delete(type)
            notifyRegistryChange()
          }
        })
      },
      attachToNodeTypes(nodeTypes, definition) {
        if (signal.aborted) return () => {}
        const registered: RegisteredAttachedWidget = {
          packId,
          nodeTypes: [...nodeTypes],
          definition: { ...definition, serialize: false }
        }
        attachedWidgets.push(registered)
        notifyRegistryChange()
        return bindAutoDispose(signal, () => {
          const idx = attachedWidgets.indexOf(registered)
          if (idx !== -1) {
            attachedWidgets.splice(idx, 1)
            notifyRegistryChange()
          }
        })
      }
    }
  }

  function createEditorsService(
    packId: PackId,
    signal: AbortSignal
  ): EditorsService {
    return {
      registerCompletionProvider(provider) {
        if (signal.aborted) return () => {}
        const entry: OwnedEntry<CompletionProvider> = {
          packId,
          value: provider
        }
        completionProviders.push(entry)
        notifyRegistryChange()
        return bindAutoDispose(signal, () =>
          removeOwned(completionProviders, entry)
        )
      },
      registerTextCommand(command) {
        if (signal.aborted) return () => {}
        const normalizedKey = command.keybinding.trim().toLowerCase()
        const existingWinner = textCommands.find(
          (item) => item.value.keybinding.trim().toLowerCase() === normalizedKey
        )
        const entry: OwnedEntry<TextCommandDefinition> = {
          packId,
          value: command
        }
        if (existingWinner) {
          const conflict: KeymapConflict = {
            keybinding: command.keybinding,
            winnerPackId: existingWinner.packId,
            winnerCommandId: existingWinner.value.id,
            shadowedPackId: packId,
            shadowedCommandId: command.id
          }
          keymapConflicts.push(conflict)
          reportFailure(
            packId,
            `editors.textCommand.conflict:${command.keybinding}`,
            new Error(
              `Keybinding "${command.keybinding}" already claimed by "${existingWinner.packId}:${existingWinner.value.id}"`
            )
          )
        }
        textCommands.push(entry)
        notifyRegistryChange()
        return bindAutoDispose(signal, () => removeOwned(textCommands, entry))
      }
    }
  }

  function createAssetsService(
    packId: PackId,
    signal: AbortSignal,
    uploader?: PromptAssetsHelper
  ): AssetsService {
    return {
      registerMetadataProvider(provider) {
        if (signal.aborted) return () => {}
        const entry: OwnedEntry<AssetMetadataProvider> = {
          packId,
          value: provider
        }
        metadataProviders.push(entry)
        notifyRegistryChange()
        return bindAutoDispose(signal, () =>
          removeOwned(metadataProviders, entry)
        )
      },
      async upload(blob, options) {
        if (!uploader) {
          reportFailure(
            packId,
            'assets.upload',
            new Error('Asset upload is not available in this host')
          )
          return undefined
        }
        return uploader.upload(blob, options)
      }
    }
  }

  function createMenusService(
    packId: PackId,
    signal: AbortSignal
  ): MenusService {
    return {
      addAction(action) {
        if (signal.aborted) return () => {}
        const entry: OwnedEntry<MenuActionDefinition> = {
          packId,
          value: action
        }
        menuActions.push(entry)
        notifyRegistryChange()
        return bindAutoDispose(signal, () => removeOwned(menuActions, entry))
      }
    }
  }

  function createRulesService(
    packId: PackId,
    signal: AbortSignal
  ): InteractionRulesService {
    return {
      registerConnectionRule(rule) {
        if (signal.aborted) return () => {}
        const entry: OwnedEntry<(candidate: ConnectionCandidate) => boolean> = {
          packId,
          value: rule
        }
        connectionRules.push(entry)
        return bindAutoDispose(signal, () =>
          removeOwned(connectionRules, entry)
        )
      },
      registerNodeDropHandler(handler) {
        if (signal.aborted) return () => {}
        const entry: OwnedEntry<NodeDropHandler> = { packId, value: handler }
        dropHandlers.push(entry)
        return bindAutoDispose(signal, () => removeOwned(dropHandlers, entry))
      },
      registerWidgetPresentationRule(rule) {
        if (signal.aborted) return () => {}
        const entry: OwnedEntry<
          (
            node: NodeRecord,
            widget: WidgetRecord
          ) => WidgetPresentation | undefined
        > = { packId, value: rule }
        presentationRules.push(entry)
        notifyRegistryChange()
        return bindAutoDispose(signal, () =>
          removeOwned(presentationRules, entry)
        )
      },
      onNodeDoubleClick(listener) {
        if (signal.aborted) return () => {}
        const entry: OwnedEntry<
          (event: {
            readonly doc: DocumentReader
            readonly nodeId: NodeId
          }) => void
        > = { packId, value: listener }
        doubleClickListeners.push(entry)
        return bindAutoDispose(signal, () =>
          removeOwned(doubleClickListeners, entry)
        )
      },
      registerWidgetNormalizer(rule) {
        if (signal.aborted) return () => {}
        const entry: OwnedEntry<
          (event: WidgetNormalizeEvent) => JsonValue | undefined
        > = { packId, value: rule }
        widgetNormalizers.push(entry)
        return bindAutoDispose(signal, () =>
          removeOwned(widgetNormalizers, entry)
        )
      }
    }
  }

  function createOverlayService(
    packId: PackId,
    signal: AbortSignal
  ): NodeOverlayService {
    const touchedKeys = new Set<string>()

    function clearPackOverlays(): void {
      for (const key of touchedKeys) {
        const list = overlays.get(key)
        if (!list) continue
        const next = list.filter((item) => item.packId !== packId)
        if (next.length === 0) {
          overlays.delete(key)
        } else {
          overlays.set(key, next)
        }
        const [docUid, nodeId] = key.split('\0') as [DocumentUid, NodeId]
        notifyOverlay(docUid, nodeId)
      }
      touchedKeys.clear()
    }

    bindAutoDispose(signal, clearPackOverlays)

    function getOrCreateOverlayList(key: string): OverlayEntry[] {
      const existing = overlays.get(key)
      if (existing) return existing
      const created: OverlayEntry[] = []
      overlays.set(key, created)
      return created
    }

    function getOrCreatePackEntry(list: OverlayEntry[]): OverlayEntry {
      const existing = list.find((item) => item.packId === packId)
      if (existing) return existing
      const created: OverlayEntry = { packId, status: null, progress: null }
      list.push(created)
      return created
    }

    function pruneEmptyEntry(
      key: string,
      list: OverlayEntry[],
      entry: OverlayEntry
    ): void {
      if (entry.status !== null || entry.progress !== null) {
        touchedKeys.add(key)
        return
      }
      const idx = list.indexOf(entry)
      if (idx !== -1) list.splice(idx, 1)
      if (list.length === 0) overlays.delete(key)
      touchedKeys.delete(key)
    }

    function upsertOverlay(
      docUid: DocumentUid,
      nodeId: NodeId,
      patch: Partial<Pick<OverlayEntry, 'status' | 'progress'>>
    ): void {
      if (signal.aborted) return
      const key = overlayKey(docUid, nodeId)
      const list = getOrCreateOverlayList(key)
      const entry = getOrCreatePackEntry(list)
      if ('status' in patch) entry.status = patch.status ?? null
      if ('progress' in patch)
        entry.progress = normalizeProgress(patch.progress)
      pruneEmptyEntry(key, list, entry)
      notifyOverlay(docUid, nodeId)
    }

    return {
      setStatus(docUid, nodeId, status) {
        upsertOverlay(docUid, nodeId, { status })
      },
      setProgress(docUid, nodeId, fraction) {
        upsertOverlay(docUid, nodeId, { progress: fraction })
      }
    }
  }

  function registerImporter(
    packId: PackId,
    importer: WorkflowImporter,
    signal: AbortSignal
  ): Unsubscribe {
    if (signal.aborted) return () => {}
    const entry: OwnedEntry<WorkflowImporter> = { packId, value: importer }
    importers.push(entry)
    return bindAutoDispose(signal, () => removeOwned(importers, entry))
  }

  async function queryCompletions(
    query: CompletionQuery,
    options?: { readonly inputType?: string; readonly signal?: AbortSignal }
  ): Promise<readonly CompletionItem[]> {
    const abortSignal = options?.signal ?? new AbortController().signal
    const matching = completionProviders.filter(({ value }) => {
      const triggerMatch =
        query.trigger === ''
          ? value.triggerOnWord === true
          : value.triggers.includes(query.trigger)
      if (!triggerMatch) return false
      if (
        value.inputTypes &&
        options?.inputType !== undefined &&
        !value.inputTypes.includes(options.inputType)
      ) {
        return false
      }
      return true
    })

    const results = await Promise.all(
      matching.map(async ({ packId, value }) => {
        try {
          return await value.provideCompletions(query, abortSignal)
        } catch (error) {
          reportFailure(packId, `editors.completions:${value.id}`, error)
          return []
        }
      })
    )
    return results.flat()
  }

  async function resolveAssetMetadata(
    folder: string,
    filename: string,
    signal?: AbortSignal
  ): Promise<AssetMetadata | undefined> {
    const abortSignal = signal ?? new AbortController().signal
    for (const { packId, value } of metadataProviders) {
      if (!value.folders.includes(folder)) continue
      try {
        const metadata = await value.getMetadata(folder, filename, abortSignal)
        if (metadata) return metadata
      } catch (error) {
        reportFailure(packId, `assets.metadata:${value.id}`, error)
      }
    }
    return undefined
  }

  function wrapMenuActionRun(
    packId: PackId,
    actionId: string,
    runFn: MenuActionDefinition['run'],
    ctx: MenuContext
  ): (() => Promise<void>) | undefined {
    if (!runFn) return undefined
    return async () => {
      try {
        await runFn(ctx)
      } catch (error) {
        reportFailure(packId, `menus.run:${actionId}`, error)
      }
    }
  }

  function resolveMenuLabel(
    value: MenuActionDefinition,
    resolvedId: string,
    ctx: MenuContext
  ): string {
    const source = value.label ?? value.command?.label ?? resolvedId
    return typeof source === 'function' ? source(ctx) : source
  }

  function resolveMenuAction(
    entry: OwnedEntry<MenuActionDefinition>,
    ctx: MenuContext
  ): ResolvedMenuAction | undefined {
    const { packId, value } = entry
    const resolvedId = value.id ?? value.command?.id ?? ''
    try {
      if (value.when && !value.when(ctx)) return undefined
      return {
        packId,
        id: resolvedId,
        group: value.group,
        order: value.order ?? 0,
        label: resolveMenuLabel(value, resolvedId, ctx),
        run: wrapMenuActionRun(packId, resolvedId, value.run, ctx),
        children: value.children?.(ctx)
      }
    } catch (error) {
      reportFailure(packId, `menus.resolve:${resolvedId}`, error)
      return undefined
    }
  }

  function collectMenuActions(
    target: MenuTarget,
    ctx: MenuContext,
    getEphemeralWriter?: (
      packId: PackId,
      docUid: DocumentUid
    ) => EphemeralPresentWriter | undefined
  ): readonly ResolvedMenuAction[] {
    const resolved: ResolvedMenuAction[] = []
    for (const entry of menuActions) {
      if (entry.value.target !== target) continue
      const actionCtx: MenuContext =
        getEphemeralWriter && !ctx.ephemeral
          ? {
              ...ctx,
              ephemeral: getEphemeralWriter(entry.packId, ctx.doc.info.uid)
            }
          : ctx
      const action = resolveMenuAction(entry, actionCtx)
      if (action) resolved.push(action)
    }
    return [...resolved].sort((a, b) => {
      if (a.order !== b.order) return a.order - b.order
      const packOrder = a.packId.localeCompare(b.packId)
      return packOrder !== 0 ? packOrder : a.id.localeCompare(b.id)
    })
  }

  function evaluateConnectionRules(candidate: ConnectionCandidate): boolean {
    for (const { packId, value } of connectionRules) {
      try {
        if (!value(candidate)) return false
      } catch (error) {
        reportFailure(packId, 'rules.connectionRule', error)
      }
    }
    return true
  }

  function canDropOnNode(
    nodeType: string,
    file: { readonly name?: string; readonly type: string }
  ): boolean {
    for (const { packId, value } of dropHandlers) {
      if (value.nodeTypes.length > 0 && !value.nodeTypes.includes(nodeType)) {
        continue
      }
      try {
        if (value.canDrop(file)) return true
      } catch (error) {
        reportFailure(packId, 'rules.canDrop', error)
      }
    }
    return false
  }

  async function dispatchNodeDrop(
    doc: DocumentReader,
    nodeId: NodeId,
    nodeType: string,
    file: File
  ): Promise<boolean> {
    const fileMeta = { name: file.name, type: file.type }
    for (const { packId, value } of dropHandlers) {
      if (value.nodeTypes.length > 0 && !value.nodeTypes.includes(nodeType)) {
        continue
      }
      let eligible: boolean
      try {
        eligible = value.canDrop(fileMeta)
      } catch (error) {
        reportFailure(packId, 'rules.canDrop', error)
        continue
      }
      if (!eligible) continue
      try {
        const claimed = await value.onDrop(doc, nodeId, file)
        if (claimed) return true
      } catch (error) {
        reportFailure(packId, 'rules.onDrop', error)
      }
    }
    return false
  }

  async function runWorkflowImporters(
    bytes: Uint8Array,
    meta: { readonly name: string; readonly type: string }
  ): Promise<
    | { readonly workflow: Record<string, unknown> | string }
    | { readonly prompt: Record<string, unknown> | string }
    | undefined
  > {
    for (const { packId, value } of importers) {
      if (!importerMatchesFile(value, bytes.byteLength, meta)) continue
      try {
        const parsed = await value.parse(bytes, meta)
        if (parsed) return parsed
      } catch (error) {
        reportFailure(packId, `documents.importer:${value.id}`, error)
      }
    }
    return undefined
  }

  function evaluateWidgetPresentation(
    node: NodeRecord,
    widget: WidgetRecord
  ): WidgetPresentation {
    let hidden: boolean | undefined
    let disabled: boolean | undefined
    for (const { packId, value } of presentationRules) {
      try {
        const res = value(node, widget)
        if (!res) continue
        if (res.hidden !== undefined) hidden = res.hidden
        if (res.disabled !== undefined) disabled = res.disabled
      } catch (error) {
        reportFailure(packId, 'rules.widgetPresentation', error)
      }
    }
    return {
      ...(hidden !== undefined ? { hidden } : {}),
      ...(disabled !== undefined ? { disabled } : {})
    }
  }

  function setCustomTypeColor(
    packId: PackId,
    slotType: string,
    color: string,
    signal: AbortSignal
  ): Unsubscribe {
    if (signal.aborted) return () => {}
    const normalized = slotType.trim()
    if (
      !normalized ||
      PROTECTED_CORE_SLOT_TYPES.has(normalized.toUpperCase())
    ) {
      reportFailure(
        packId,
        `defs.setTypeColor:${slotType}`,
        new Error(
          `Cannot override built-in ComfyUI slot type color "${slotType}"`
        )
      )
      return () => {}
    }
    const existing = customTypeColors.get(normalized)
    if (existing && existing.packId !== packId) {
      reportFailure(
        packId,
        `defs.setTypeColor:${slotType}`,
        new Error(
          `Slot type color "${slotType}" is already owned by "${existing.packId}"`
        )
      )
      return () => {}
    }
    const entry = { packId, color }
    customTypeColors.set(normalized, entry)
    notifyRegistryChange()
    return bindAutoDispose(signal, () => {
      if (customTypeColors.get(normalized) === entry) {
        customTypeColors.delete(normalized)
        notifyRegistryChange()
      }
    })
  }

  function executeTextCommand(
    keybinding: string,
    input: TextCommandInput,
    options?: { readonly inputType?: string }
  ): TextCommandEdit | undefined {
    const normalized = keybinding.trim().toLowerCase()
    // Overlap Rule 5: single-winner host keymap (first registered matching command wins)
    for (const { packId, value } of textCommands) {
      if (value.keybinding.trim().toLowerCase() !== normalized) continue
      if (
        value.inputTypes &&
        options?.inputType !== undefined &&
        !value.inputTypes.includes(options.inputType)
      ) {
        continue
      }
      try {
        return value.apply(input)
      } catch (error) {
        reportFailure(packId, `editors.textCommand:${value.id}`, error)
        return undefined
      }
    }
    return undefined
  }

  function dispatchNodeDoubleClick(doc: DocumentReader, nodeId: NodeId): void {
    for (const { packId, value } of doubleClickListeners) {
      try {
        value({ doc, nodeId })
      } catch (error) {
        reportFailure(packId, 'rules.onNodeDoubleClick', error)
      }
    }
  }

  function normalizeWidgetValue(event: WidgetNormalizeEvent): JsonValue {
    let current = event.value
    for (const { packId, value } of widgetNormalizers) {
      try {
        const next = value({ ...event, value: current })
        if (next !== undefined && isSavableJsonValue(next)) {
          current = next
        }
      } catch (error) {
        reportFailure(packId, 'rules.widgetNormalizer', error)
      }
    }
    return current
  }

  return {
    createWidgetsService,
    createEditorsService,
    createAssetsService,
    createMenusService,
    createRulesService,
    createOverlayService,
    registerImporter,
    setCustomTypeColor,
    getCustomTypeColor: (slotType) =>
      customTypeColors.get(slotType.trim())?.color,
    listCustomTypeColors() {
      const out: Record<string, string> = {}
      for (const [slotType, entry] of customTypeColors) {
        out[slotType] = entry.color
      }
      return out
    },
    hasConnectionRules: () => connectionRules.length > 0,
    hasWidgetNormalizers: () => widgetNormalizers.length > 0,
    hasImporters: () => importers.length > 0,
    canDropOnNode,
    getWidgetType: (type) => widgetTypes.get(type),
    listWidgetTypes: () => [...widgetTypes.values()],
    listAttachedWidgets: (nodeType) =>
      attachedWidgets.filter((entry) => entry.nodeTypes.includes(nodeType)),
    executeTextCommand,
    getKeymapConflicts: () => [...keymapConflicts],
    hasCompletionProviders: () => completionProviders.length > 0,
    hasAssetMetadataProviders: () => metadataProviders.length > 0,
    onRegistryChange(listener) {
      registryListeners.add(listener)
      return () => registryListeners.delete(listener)
    },
    queryCompletions,
    resolveAssetMetadata,
    collectMenuActions,
    evaluateConnectionRules,
    evaluateWidgetPresentation,
    dispatchNodeDoubleClick,
    normalizeWidgetValue,
    dispatchNodeDrop,
    getNodeOverlay: computeOverlaySnapshot,
    onOverlayChange(listener) {
      overlayListeners.add(listener)
      return () => overlayListeners.delete(listener)
    },
    runWorkflowImporters
  }
}
