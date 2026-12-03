import type {
  AssetMetadata,
  AssetMetadataProvider,
  AssetsService,
  CompletionItem,
  CompletionProvider,
  CompletionQuery,
  ConnectionCandidate,
  DocumentReader,
  DocumentUid,
  EditorsService,
  InteractionRulesService,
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
  Unsubscribe,
  WidgetPresentation,
  WidgetRecord,
  WidgetTypeDefinition,
  WidgetsService,
  WorkflowImporter
} from './types'

export interface RegisteredWidgetType {
  readonly packId: PackId
  readonly type: string
  readonly definition: WidgetTypeDefinition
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
  createAssetsService(packId: PackId, signal: AbortSignal): AssetsService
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

  getWidgetType(type: string): RegisteredWidgetType | undefined
  listWidgetTypes(): readonly RegisteredWidgetType[]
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
    ctx: MenuContext
  ): readonly ResolvedMenuAction[]
  evaluateConnectionRules(candidate: ConnectionCandidate): boolean
  evaluateWidgetPresentation(
    node: NodeRecord,
    widget: WidgetRecord
  ): WidgetPresentation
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
  const completionProviders: OwnedEntry<CompletionProvider>[] = []
  const metadataProviders: OwnedEntry<AssetMetadataProvider>[] = []
  const menuActions: OwnedEntry<MenuActionDefinition>[] = []
  const connectionRules: OwnedEntry<
    (candidate: ConnectionCandidate) => boolean
  >[] = []
  const dropHandlers: OwnedEntry<NodeDropHandler>[] = []
  const presentationRules: OwnedEntry<
    (node: NodeRecord, widget: WidgetRecord) => WidgetPresentation | undefined
  >[] = []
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
      }
    }
  }

  function createAssetsService(
    packId: PackId,
    signal: AbortSignal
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

  function resolveMenuAction(
    entry: OwnedEntry<MenuActionDefinition>,
    ctx: MenuContext
  ): ResolvedMenuAction | undefined {
    const { packId, value } = entry
    try {
      if (value.when && !value.when(ctx)) return undefined
      const label =
        typeof value.label === 'function' ? value.label(ctx) : value.label
      const children = value.children?.(ctx)
      return {
        packId,
        id: value.id,
        group: value.group,
        order: value.order ?? 0,
        label,
        run: value.run
          ? async () => {
              try {
                await value.run?.(ctx)
              } catch (error) {
                reportFailure(packId, `menus.run:${value.id}`, error)
              }
            }
          : undefined,
        children
      }
    } catch (error) {
      reportFailure(packId, `menus.resolve:${value.id}`, error)
      return undefined
    }
  }

  function collectMenuActions(
    target: MenuTarget,
    ctx: MenuContext
  ): readonly ResolvedMenuAction[] {
    const resolved: ResolvedMenuAction[] = []
    for (const entry of menuActions) {
      if (entry.value.target !== target) continue
      const action = resolveMenuAction(entry, ctx)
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

  return {
    createWidgetsService,
    createEditorsService,
    createAssetsService,
    createMenusService,
    createRulesService,
    createOverlayService,
    registerImporter,
    getWidgetType: (type) => widgetTypes.get(type),
    listWidgetTypes: () => [...widgetTypes.values()],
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
    dispatchNodeDrop,
    getNodeOverlay: computeOverlaySnapshot,
    onOverlayChange(listener) {
      overlayListeners.add(listener)
      return () => overlayListeners.delete(listener)
    },
    runWorkflowImporters
  }
}
