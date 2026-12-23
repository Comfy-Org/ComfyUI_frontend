export interface OperationNotice {
  readonly workspaceId: string
  readonly operationId: string
  readonly kind: 'started' | 'settled'
}

export interface OperationChannel {
  readonly publish: (notice: OperationNotice) => void
  readonly subscribe: (
    listener: (notice: OperationNotice) => void,
  ) => () => void
  readonly close: () => void
}

export function operationChannelName(uid: string, workspaceId: string): string {
  return `comfy:billing:op:${uid}:${workspaceId}`
}

const NOTICE_KIND: Readonly<Record<OperationNotice['kind'], true>> = {
  started: true,
  settled: true,
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isNotice(value: unknown): value is OperationNotice {
  if (!isRecord(value)) return false
  return (
    typeof value.workspaceId === 'string' &&
    typeof value.operationId === 'string' &&
    Object.hasOwn(NOTICE_KIND, String(value.kind))
  )
}

function scopedListener(
  workspaceId: string,
  listener: (notice: OperationNotice) => void,
): (value: unknown) => void {
  return (value) => {
    if (isNotice(value) && value.workspaceId === workspaceId) listener(value)
  }
}

function broadcastChannelAvailable(): boolean {
  if (typeof BroadcastChannel === 'undefined') return false
  try {
    new BroadcastChannel('@comfyorg/billing-web op-channel probe').close()
    return true
  } catch {
    return false
  }
}

function broadcastChannelOf(
  name: string,
  workspaceId: string,
): OperationChannel {
  const channel = new BroadcastChannel(name)
  return {
    publish: (notice) => channel.postMessage(notice),
    subscribe: (listener) => {
      const scoped = scopedListener(workspaceId, listener)
      const handler = (event: MessageEvent) => scoped(event.data)
      channel.addEventListener('message', handler)
      return () => channel.removeEventListener('message', handler)
    },
    close: () => channel.close(),
  }
}

function parsed(value: string): unknown {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

function storageChannelOf(
  name: string,
  workspaceId: string,
  storage: Storage,
  target: Window,
): OperationChannel {
  const handlers = new Set<(event: StorageEvent) => void>()
  return {
    publish: (notice) => {
      storage.setItem(
        name,
        JSON.stringify({ ...notice, at: Date.now(), nonce: Math.random() }),
      )
    },
    subscribe: (listener) => {
      const scoped = scopedListener(workspaceId, listener)
      const handler = (event: StorageEvent) => {
        if (event.key === name && event.newValue !== null)
          scoped(parsed(event.newValue))
      }
      handlers.add(handler)
      target.addEventListener('storage', handler)
      return () => {
        handlers.delete(handler)
        target.removeEventListener('storage', handler)
      }
    },
    close: () => {
      for (const handler of handlers)
        target.removeEventListener('storage', handler)
      handlers.clear()
    },
  }
}

function localStorageOf(): Storage | undefined {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

export function createOperationChannel(
  uid: string,
  workspaceId: string,
): OperationChannel | undefined {
  const name = operationChannelName(uid, workspaceId)
  if (broadcastChannelAvailable()) return broadcastChannelOf(name, workspaceId)
  const storage = localStorageOf()
  if (storage === undefined || typeof window === 'undefined') return undefined
  return storageChannelOf(name, workspaceId, storage, window)
}
