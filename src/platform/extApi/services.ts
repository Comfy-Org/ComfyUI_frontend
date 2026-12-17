import { clamp } from 'es-toolkit'
import {
  editRefusal,
  runningAs,
  runningUserAction
} from '@/platform/nodeApi/shared/runningAs'

import { createNodeState } from '@/platform/nodeApi/shared/nodeState'
import {
  checkedSerializeChoice,
  chooseSerializeWidgets,
  userContentRefusal
} from '@/platform/nodeApi/shared/serializeWidgets'

import type { ComponentsRegistry } from './components'
import type { ExtApiHost, HostDocumentBackend } from './host'
import type { PresentationRegistry } from './presentation'
import type { PromptPipelineRegistry } from './promptPipeline'
import type { ExtensionRegistries } from './registries'
import { isSavableJsonValue } from './schema'
import type {
  AuditedEditRequest,
  BackendService,
  CommandsService,
  CommandToken,
  DefinitionsService,
  DocumentUid,
  EditBuilder,
  JsonValue,
  ModelsService,
  NodeId,
  NodeOverlayService,
  NodeStatusOverlay,
  PackId,
  QueueService,
  SettingsService,
  SettingToken,
  StorageService,
  StorageToken,
  UiService,
  Unsubscribe
} from './types'

function bindAutoDispose(
  signal: AbortSignal,
  subscribe: () => Unsubscribe
): Unsubscribe {
  if (signal.aborted) return () => {}
  const unsubscribe = subscribe()
  let active = true
  const dispose = () => {
    if (!active) return
    active = false
    signal.removeEventListener('abort', dispose)
    unsubscribe()
  }
  signal.addEventListener('abort', dispose, { once: true })
  return dispose
}

function resolveScopedStoragePath(
  packId: PackId,
  relativePath: string
): string | undefined {
  if (relativePath.includes('\\') || relativePath.includes('\0')) {
    return undefined
  }
  const trimmed = relativePath.trim()
  if (trimmed === '' || trimmed.startsWith('/')) {
    return undefined
  }
  const segments = trimmed.split('/')
  if (
    segments.some(
      (segment) => segment === '' || segment === '.' || segment === '..'
    )
  ) {
    return undefined
  }
  return `extensions/${packId}/${segments.join('/')}`
}

function resolveScopedStorageFolder(
  packId: PackId,
  folder?: string
): string | undefined {
  if (folder === undefined || folder.trim() === '') {
    return `extensions/${packId}`
  }
  return resolveScopedStoragePath(packId, folder)
}

export function createDefinitionsService(
  host: ExtApiHost,
  registries: ExtensionRegistries,
  packId: PackId,
  signal: AbortSignal
): DefinitionsService {
  const reportedRefusals = new Set<string>()
  function refuseSerializeChoice(reason: string, error: unknown) {
    if (!reportedRefusals.has(reason))
      host.reportFailure(packId, 'defs.setSerializeWidgets', error)
    reportedRefusals.add(reason)
    return () => {}
  }
  return {
    get: (type) => host.defs.get(type),
    has: (type) => host.defs.has(type),
    all: () => host.defs.all(),
    isTypeCompatible: (outType, inType) =>
      host.defs.isTypeCompatible(outType, inType),
    setTypeColor: (slotType, color) =>
      registries.setCustomTypeColor(packId, slotType, color, signal),
    getTypeColor: (slotType) => registries.getCustomTypeColor(slotType),
    setSerializeWidgets(nodeTypes, serialize) {
      const member = 'ctx.defs.setSerializeWidgets'
      let types: readonly string[]
      try {
        types = checkedSerializeChoice(member, nodeTypes, serialize)
      } catch (error) {
        return refuseSerializeChoice('invalid_argument', error)
      }
      const refusal = userContentRefusal(member, types, { serialize })
      if (refusal) return refuseSerializeChoice('user_content', refusal)
      return bindAutoDispose(signal, () =>
        chooseSerializeWidgets(types, { serialize })
      )
    },
    refresh: () => host.defs.refresh(),
    onRefreshed: (listener) =>
      bindAutoDispose(signal, () =>
        host.defs.onRefreshed(() => {
          try {
            listener()
          } catch (error) {
            host.reportFailure(packId, 'defs.onRefreshed', error)
          }
        })
      )
  }
}

const STATUS_LEVELS: ReadonlySet<unknown> = new Set([
  'info',
  'warning',
  'error'
])

function isNodeStatus(status: unknown): status is NodeStatusOverlay {
  return (
    typeof status === 'object' &&
    status !== null &&
    'text' in status &&
    typeof status.text === 'string' &&
    'level' in status &&
    STATUS_LEVELS.has(status.level)
  )
}

type ShownNodes = Map<DocumentUid, Set<NodeId>>

function recordShown(
  shown: ShownNodes,
  docUid: DocumentUid,
  nodeId: NodeId,
  isShown: boolean
): void {
  const nodeIds = shown.get(docUid) ?? new Set<NodeId>()
  if (isShown) nodeIds.add(nodeId)
  else nodeIds.delete(nodeId)
  if (nodeIds.size > 0) shown.set(docUid, nodeIds)
  else shown.delete(docUid)
}

function clearShown(
  host: ExtApiHost,
  shown: ShownNodes,
  clear: (backend: HostDocumentBackend, nodeId: NodeId) => void
): void {
  for (const [docUid, nodeIds] of shown) {
    const backend = host.documents.get(docUid)
    if (!backend) continue
    for (const nodeId of nodeIds) clear(backend, nodeId)
  }
  shown.clear()
}

/** A pack's `ctx.nodes`: its status and progress go to the host's one store, and are cleared when the pack's signal aborts. */
export function createNodeOverlayService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): NodeOverlayService {
  const shownStatus: ShownNodes = new Map()
  const shownProgress: ShownNodes = new Map()

  function backendFor(docUid: DocumentUid) {
    return signal.aborted ? undefined : host.documents.get(docUid)
  }

  signal.addEventListener(
    'abort',
    () => {
      clearShown(host, shownStatus, (backend, nodeId) =>
        backend.setStatus(packId, nodeId, null)
      )
      clearShown(host, shownProgress, (backend, nodeId) =>
        backend.setProgress(packId, nodeId, null)
      )
    },
    { once: true }
  )

  return {
    setStatus(docUid, nodeId, status) {
      if (status !== null && !isNodeStatus(status)) {
        host.reportFailure(
          packId,
          'nodes.setStatus',
          new TypeError(
            'ctx.nodes.setStatus needs { level, text } with level info, warning or error, or null'
          )
        )
        return
      }
      const backend = backendFor(docUid)
      if (!backend) return
      recordShown(shownStatus, docUid, nodeId, status !== null)
      backend.setStatus(packId, nodeId, status)
    },
    setProgress(docUid, nodeId, fraction) {
      const backend = backendFor(docUid)
      if (!backend) return
      const shown =
        fraction === null || !Number.isFinite(fraction)
          ? null
          : clamp(fraction, 0, 1)
      recordShown(shownProgress, docUid, nodeId, shown !== null)
      backend.setProgress(packId, nodeId, shown)
    },
    createState() {
      return createNodeState(signal)
    }
  }
}

export function createQueueService(
  host: ExtApiHost,
  presentation: PresentationRegistry,
  promptPipeline: PromptPipelineRegistry,
  components: ComponentsRegistry,
  overlays: NodeOverlayService,
  onAuditedEdit: (
    req: AuditedEditRequest,
    build: (tx: EditBuilder) => void
  ) => void,
  packId: PackId,
  signal: AbortSignal
): QueueService {
  const makePresentWriter = (docUid: DocumentUid) =>
    presentation.createEphemeralWriter(packId, docUid, {
      setStatus: (nodeId, status) => overlays.setStatus(docUid, nodeId, status),
      setProgress: (nodeId, fraction) =>
        overlays.setProgress(docUid, nodeId, fraction),
      setEphemeralComponent: (nodeId, token, value) => {
        const backend = host.documents.get(docUid)
        if (!backend) return false
        const validation = components.validateWrite(token.key, value)
        if (!validation.ok || validation.persist) return false
        return components.writeComponent(
          backend,
          token.key,
          nodeId,
          validation.parsed,
          false,
          validation.target
        )
      },
      onAuditedEdit
    })

  return {
    run: (docUid, options) => host.queue.run(docUid, options),
    interrupt: () => host.queue.interrupt(),
    pending: () => host.queue.pending(),
    onAfterRun: (listener) =>
      bindAutoDispose(signal, () =>
        host.queue.onAfterRun((event) => {
          try {
            listener(event)
          } catch (error) {
            host.reportFailure(packId, 'queue.onAfterRun', error)
          }
        })
      ),
    onRejected: (listener) =>
      bindAutoDispose(signal, () =>
        host.queue.onRejected((docUid) => {
          try {
            listener(docUid)
          } catch (error) {
            host.reportFailure(packId, 'queue.onRejected', error)
          }
        })
      ),
    onPendingChanged: (listener) =>
      bindAutoDispose(signal, () =>
        host.queue.onPendingChanged((pending) => {
          try {
            listener(pending)
          } catch (error) {
            host.reportFailure(packId, 'queue.onPendingChanged', error)
          }
        })
      ),
    onExecutionStart: (listener) =>
      host.queue.onExecutionStart
        ? bindAutoDispose(signal, () =>
            host.queue.onExecutionStart!((event) => {
              try {
                runningAs({ kind: 'execution', packId }, () =>
                  listener(event, makePresentWriter(event.docUid))
                )
              } catch (error) {
                host.reportFailure(packId, 'queue.onExecutionStart', error)
              }
            })
          )
        : () => {},
    onNodeExecuting: (listener) =>
      host.queue.onNodeExecuting
        ? bindAutoDispose(signal, () =>
            host.queue.onNodeExecuting!((event) => {
              try {
                runningAs({ kind: 'execution', packId }, () =>
                  listener(event, makePresentWriter(event.docUid))
                )
              } catch (error) {
                host.reportFailure(packId, 'queue.onNodeExecuting', error)
              }
            })
          )
        : () => {},
    onNodeExecuted: (listener) =>
      bindAutoDispose(signal, () =>
        host.queue.onNodeExecuted((event) => {
          try {
            runningAs({ kind: 'execution', packId }, () =>
              listener(event, makePresentWriter(event.docUid))
            )
          } catch (error) {
            host.reportFailure(packId, 'queue.onNodeExecuted', error)
          }
        })
      ),
    onNodePreview: (listener) =>
      bindAutoDispose(signal, () =>
        host.queue.onNodePreview((event) => {
          try {
            runningAs({ kind: 'execution', packId }, () => listener(event))
          } catch (error) {
            host.reportFailure(packId, 'queue.onNodePreview', error)
          }
        })
      ),
    registerPromptTransform: (def) =>
      promptPipeline.registerTransform(packId, def, signal),
    registerLegacyVirtualResolver: (def) =>
      promptPipeline.registerLegacyVirtualResolver(packId, def, signal)
  }
}

export function createUiService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): UiService {
  return {
    addSidebarTab: (tab) =>
      bindAutoDispose(signal, () => host.ui.addSidebarTab(packId, tab)),
    addBottomPanel: (panel) =>
      bindAutoDispose(signal, () => host.ui.addBottomPanel(packId, panel)),
    addTopBarBadge(badge) {
      if (signal.aborted) {
        return { update: () => {}, remove: () => {} }
      }
      const handle = host.ui.addTopBarBadge(packId, badge)
      const dispose = bindAutoDispose(signal, () => () => handle.remove())
      return {
        update: (patch) => {
          if (!signal.aborted) handle.update(patch)
        },
        remove: dispose
      }
    },
    addActionBarButton(button) {
      if (signal.aborted) {
        return { remove: () => {} }
      }
      const handle = host.ui.addActionBarButton(packId, button)
      const dispose = bindAutoDispose(signal, () => () => handle.remove())
      return { remove: dispose }
    },
    openDialog(dialog) {
      if (signal.aborted) {
        return { close: () => {} }
      }
      const handle = host.ui.openDialog(packId, dialog)
      const dispose = bindAutoDispose(signal, () => () => handle.close())
      return { close: dispose }
    },
    prompt: (opts) => host.ui.prompt(opts),
    notify: (opts) => host.ui.notify(opts)
  }
}

function isCommandToken(value: unknown): value is CommandToken {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__tokenKind' in value &&
    value.__tokenKind === 'CommandToken'
  )
}

function isSettingToken(
  value: unknown
): value is SettingToken<string | number | boolean> {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__tokenKind' in value &&
    value.__tokenKind === 'SettingToken'
  )
}

function isStorageToken(value: unknown): value is StorageToken {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__tokenKind' in value &&
    value.__tokenKind === 'StorageToken'
  )
}

export function createCommandsService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): CommandsService {
  const register: CommandsService['register'] = (
    cmdOrToken:
      | CommandToken
      | {
          readonly id: string
          readonly label: string
          readonly keybinding?: string
          readonly scope?: 'global' | 'canvas'
          run(): void | Promise<void>
        },
    runFn?: () => void | Promise<void>
  ) => {
    const cmd = isCommandToken(cmdOrToken)
      ? {
          id: cmdOrToken.id,
          label: cmdOrToken.label,
          keybinding: cmdOrToken.keybinding,
          scope: cmdOrToken.scope,
          run: runFn ?? (() => {})
        }
      : cmdOrToken
    function run() {
      return runningUserAction(packId, () => cmd.run())
    }
    return bindAutoDispose(signal, () =>
      host.commands.register(packId, { ...cmd, run })
    )
  }

  return {
    register,
    run: (idOrToken) =>
      editRefusal('commands.run')
        ? Promise.resolve(false)
        : host.commands.run(
            typeof idOrToken === 'string' ? idOrToken : idOrToken.id
          )
  }
}

export function createSettingsService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): SettingsService {
  const get = ((
    idOrToken: string | SettingToken<string | number | boolean>
  ) => {
    if (!isSettingToken(idOrToken)) return host.settings.get(idOrToken)
    const raw = host.settings.get(idOrToken.id)
    const parsed = idOrToken.schema.parse(raw)
    return parsed !== undefined ? parsed : idOrToken.defaultValue
  }) as SettingsService['get']

  const set = (async (
    idOrToken: string | SettingToken<string | number | boolean>,
    value: JsonValue
  ) => {
    if (!isSettingToken(idOrToken)) {
      await host.settings.set(idOrToken, value)
      return
    }
    const parsed = idOrToken.schema.parse(value)
    if (parsed === undefined) {
      throw new TypeError(`Invalid value for setting "${idOrToken.id}"`)
    }
    await host.settings.set(idOrToken.id, parsed)
  }) as SettingsService['set']

  const onChange = ((
    idOrToken: string | SettingToken<string | number | boolean>,
    listener: (value: never, previous: never) => void
  ) => {
    const id = isSettingToken(idOrToken) ? idOrToken.id : idOrToken
    return bindAutoDispose(signal, () =>
      host.settings.onChange(id, (value, previous) => {
        try {
          if (isSettingToken(idOrToken)) {
            const next = idOrToken.schema.parse(value) ?? idOrToken.defaultValue
            const prev =
              idOrToken.schema.parse(previous) ?? idOrToken.defaultValue
            listener(next as never, prev as never)
          } else {
            listener(value as never, previous as never)
          }
        } catch (error) {
          host.reportFailure(packId, `settings.onChange:${id}`, error)
        }
      })
    )
  }) as SettingsService['onChange']

  return {
    declare: (def) => {
      if (!signal.aborted) host.settings.declare(packId, def)
    },
    register: (token) => {
      if (!signal.aborted) host.settings.declare(packId, token.definition)
    },
    get,
    set,
    onChange
  }
}

/** A pack's `ctx.storage`, under `extensions/<packId>/`; once `signal` aborts, every call returns no data and sends no request. */
export function createStorageService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): StorageService {
  function scopedPath(relativePath: string): string | undefined {
    return signal.aborted
      ? undefined
      : resolveScopedStoragePath(packId, relativePath)
  }

  const get = (async (pathOrToken: string | StorageToken) => {
    if (!isStorageToken(pathOrToken)) {
      const scoped = scopedPath(pathOrToken)
      if (!scoped) return undefined
      return host.storage.get(scoped)
    }
    const scoped = scopedPath(pathOrToken.path)
    if (!scoped) return pathOrToken.defaultValue
    const rawText = await host.storage.get(scoped)
    if (rawText === undefined) return pathOrToken.defaultValue
    try {
      const parsed = pathOrToken.parse(JSON.parse(rawText))
      return parsed !== undefined ? parsed : pathOrToken.defaultValue
    } catch {
      return pathOrToken.defaultValue
    }
  }) as StorageService['get']

  const set = (async (pathOrToken: string | StorageToken, value: unknown) => {
    if (!isStorageToken(pathOrToken)) {
      const scoped = scopedPath(pathOrToken)
      if (!scoped) return false
      return host.storage.set(scoped, String(value))
    }
    const scoped = scopedPath(pathOrToken.path)
    if (!scoped) return false
    const parsed = pathOrToken.parse(value)
    if (parsed === undefined || !isSavableJsonValue(parsed)) return false
    return host.storage.set(scoped, JSON.stringify(parsed))
  }) as StorageService['set']

  return {
    get,
    set,
    async remove(relativePath) {
      const scoped = scopedPath(relativePath)
      if (!scoped) return false
      return host.storage.remove(scoped)
    },
    async list(folder) {
      const scoped = signal.aborted
        ? undefined
        : resolveScopedStorageFolder(packId, folder)
      if (!scoped) return undefined
      return host.storage.list(scoped)
    }
  }
}

export function createBackendService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): BackendService {
  return {
    url: (route) => host.backend.url(route),
    assetUrl: (route) => host.backend.assetUrl(route),
    fetch: (route, init) => host.backend.fetch(route, init),
    on: (event, listener) =>
      bindAutoDispose(signal, () =>
        host.backend.on(event, (payload) => {
          try {
            listener(payload)
          } catch (error) {
            host.reportFailure(packId, `backend.on:${event}`, error)
          }
        })
      ),
    getApiVersion: () => host.backend.getApiVersion(),
    hasFeature: (name) => host.backend.hasFeature(name)
  }
}

export function createModelsService(host: ExtApiHost): ModelsService {
  return {
    list: (folder) => host.models.list(folder)
  }
}
