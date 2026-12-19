import { parseBillingEntry } from '@comfyorg/billing-contract'

const STORAGE_KEY = 'comfy.billing-web.workspace.v1'

function readStorage(): string | undefined {
  try {
    return globalThis.sessionStorage.getItem(STORAGE_KEY) ?? undefined
  } catch {
    return undefined
  }
}

function persistBindingWhereStorageAllows(id: string): void {
  try {
    globalThis.sessionStorage.setItem(STORAGE_KEY, id)
  } catch {}
}

function fromLocation(): string | undefined {
  const result = parseBillingEntry(window.location.href)
  return result.status === 'ok' ? result.entry.workspaceId : undefined
}

let bound: string | undefined = fromLocation() ?? readStorage()
if (bound !== undefined) persistBindingWhereStorageAllows(bound)

export function boundWorkspaceId(): string | undefined {
  return bound
}

export function bindEntryWorkspace(id: string): boolean {
  if (id === bound) return false
  bound = id
  persistBindingWhereStorageAllows(id)
  return true
}
