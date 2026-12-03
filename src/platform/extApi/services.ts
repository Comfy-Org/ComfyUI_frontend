import type { ExtApiHost } from './host'
import type {
  BackendService,
  CommandsService,
  DefinitionsService,
  ModelsService,
  PackId,
  QueueService,
  SettingsService,
  StorageService,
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
  packId: PackId,
  signal: AbortSignal
): DefinitionsService {
  return {
    get: (type) => host.defs.get(type),
    has: (type) => host.defs.has(type),
    all: () => host.defs.all(),
    isTypeCompatible: (outType, inType) =>
      host.defs.isTypeCompatible(outType, inType),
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

export function createQueueService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): QueueService {
  return {
    run: (docUid, options) => host.queue.run(docUid, options),
    interrupt: () => host.queue.interrupt(),
    pending: () => host.queue.pending(),
    onBeforeRun: (listener) =>
      bindAutoDispose(signal, () =>
        host.queue.onBeforeRun(async (docUid) => {
          try {
            return await listener(docUid)
          } catch (error) {
            host.reportFailure(packId, 'queue.onBeforeRun', error)
            return undefined
          }
        })
      ),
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
    onNodeExecuted: (listener) =>
      bindAutoDispose(signal, () =>
        host.queue.onNodeExecuted((event) => {
          try {
            listener(event)
          } catch (error) {
            host.reportFailure(packId, 'queue.onNodeExecuted', error)
          }
        })
      ),
    onNodePreview: (listener) =>
      bindAutoDispose(signal, () =>
        host.queue.onNodePreview((event) => {
          try {
            listener(event)
          } catch (error) {
            host.reportFailure(packId, 'queue.onNodePreview', error)
          }
        })
      )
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

export function createCommandsService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): CommandsService {
  return {
    register: (cmd) =>
      bindAutoDispose(signal, () => host.commands.register(packId, cmd)),
    run: (id) => host.commands.run(id)
  }
}

export function createSettingsService(
  host: ExtApiHost,
  packId: PackId,
  signal: AbortSignal
): SettingsService {
  return {
    declare: (def) => {
      if (!signal.aborted) host.settings.declare(packId, def)
    },
    get: (id) => host.settings.get(id),
    set: (id, value) => host.settings.set(id, value),
    onChange: (id, listener) =>
      bindAutoDispose(signal, () =>
        host.settings.onChange(id, (value, previous) => {
          try {
            listener(value, previous)
          } catch (error) {
            host.reportFailure(packId, `settings.onChange:${id}`, error)
          }
        })
      )
  }
}

export function createStorageService(
  host: ExtApiHost,
  packId: PackId
): StorageService {
  return {
    async get(relativePath) {
      const scoped = resolveScopedStoragePath(packId, relativePath)
      if (!scoped) return undefined
      return host.storage.get(scoped)
    },
    async set(relativePath, text) {
      const scoped = resolveScopedStoragePath(packId, relativePath)
      if (!scoped) return false
      return host.storage.set(scoped, text)
    },
    async remove(relativePath) {
      const scoped = resolveScopedStoragePath(packId, relativePath)
      if (!scoped) return false
      return host.storage.remove(scoped)
    },
    async list(folder) {
      const scoped = resolveScopedStorageFolder(packId, folder)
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
      )
  }
}

export function createModelsService(host: ExtApiHost): ModelsService {
  return {
    list: (folder) => host.models.list(folder)
  }
}
