import { createComfyExtApiHost } from './hostAdapter'
import { setActiveExtensionRuntime } from './registryAccess'
import { createExtensionRuntime } from './runtime'
import type { ExtensionRuntime, PackActivationResult } from './runtime'
import type { ExtensionActivate } from './types'

let sharedRuntime: ExtensionRuntime | undefined

export function getSharedExtensionRuntime(): ExtensionRuntime {
  if (!sharedRuntime) {
    sharedRuntime = createExtensionRuntime(createComfyExtApiHost())
    setActiveExtensionRuntime(sharedRuntime)
  }
  return sharedRuntime
}

/** Extracts a `ExtensionActivate` function from an imported ES module if present. */
export function extractExtensionActivate(
  moduleExports: unknown
): ExtensionActivate | undefined {
  if (typeof moduleExports !== 'object' || moduleExports === null) {
    return undefined
  }
  const record = moduleExports as Record<string, unknown>
  if (typeof record.activate === 'function') {
    return record.activate as ExtensionActivate
  }
  if (typeof record.default === 'function') {
    return record.default as ExtensionActivate
  }
  return undefined
}

/** Derives a pack identifier from a served `/extensions/<packId>/...` script path. */
export function packIdFromScriptPath(scriptPath: string): string {
  const match = scriptPath.match(/\/extensions\/([^/]+)\//)
  return match?.[1] ?? scriptPath
}

/** Lazily activates a custom node module exporting `activate(ctx)` or a default function. */
export async function activateExtensionModule(
  scriptPath: string,
  moduleExports: unknown,
  options?: { readonly version?: string; readonly signal?: AbortSignal }
): Promise<PackActivationResult | undefined> {
  const activate = extractExtensionActivate(moduleExports)
  if (!activate) return undefined
  const packId = packIdFromScriptPath(scriptPath)
  return getSharedExtensionRuntime().activatePack(packId, activate, options)
}
