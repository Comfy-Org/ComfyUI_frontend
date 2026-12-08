import type { GraphIntentSource } from '@/lib/litegraph/src/graphIntents'
import { withGraphIntentSource } from '@/lib/litegraph/src/graphIntents'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'

import { createComfyExtApiHost } from './hostAdapter'
import { getExtensionNodeId } from './nodeIdentity'
import { abortPrompt } from './promptPipeline'
import {
  documentUidForGraphId,
  evaluateExtNodePresentationForNode,
  executeExtTextCommand,
  getExtNodeBadgesForNode,
  getExtNodePreviewsForNode,
  notifyExtExecutionStart,
  queryExtCompletions,
  setActiveExtensionRuntime
} from './registryAccess'
import { createExtensionRuntime } from './runtime'
import type { ExtensionRuntime, PackActivationResult } from './runtime'
import {
  SIMULACRUM_PACKS,
  activateSimulacrumPack,
  deactivateSimulacrumPack
} from './simulacra/catalog'
import type { ExtensionActivate } from './types'

export interface ExtApiDevGlobal {
  readonly runtime: ExtensionRuntime
  activatePack: ExtensionRuntime['activatePack']
  deactivatePack: ExtensionRuntime['deactivatePack']
  activePacks: () => readonly string[]
  getNodeId: (graph: LGraph, node: LGraphNode) => string
  documentUidForGraphId: typeof documentUidForGraphId
  evaluateNodePresentation: typeof evaluateExtNodePresentationForNode
  getNodeBadges: typeof getExtNodeBadgesForNode
  getNodePreviews: typeof getExtNodePreviewsForNode
  queryCompletions: typeof queryExtCompletions
  executeTextCommand: typeof executeExtTextCommand
  notifyExecutionStart: typeof notifyExtExecutionStart
  withGraphIntentSource: <T>(source: GraphIntentSource, fn: () => T) => T
  abortPrompt: typeof abortPrompt
}

export interface ExtApiSimulacraDevGlobal {
  readonly packs: readonly string[]
  enable: (id: string) => Promise<PackActivationResult | undefined>
  disable: (id: string) => boolean
  enableAll: () => Promise<readonly string[]>
  disableAll: () => readonly string[]
}

let sharedRuntime: ExtensionRuntime | undefined

export function getSharedExtensionRuntime(): ExtensionRuntime {
  if (!sharedRuntime) {
    sharedRuntime = createExtensionRuntime(createComfyExtApiHost())
    setActiveExtensionRuntime(sharedRuntime)
  }
  return sharedRuntime
}

/** Exposes `window.__comfyExtApi` and `window.__comfyExtApiSimulacra` in dev browser sessions. */
export function installExtApiDevGlobal(): ExtApiDevGlobal {
  const runtime = getSharedExtensionRuntime()
  const api: ExtApiDevGlobal = {
    runtime,
    activatePack: (packId, activate, options) =>
      runtime.activatePack(packId, activate, options),
    deactivatePack: (packId) => runtime.deactivatePack(packId),
    activePacks: () => runtime.activePacks(),
    getNodeId: (graph, node) => getExtensionNodeId(graph, node),
    documentUidForGraphId,
    evaluateNodePresentation: evaluateExtNodePresentationForNode,
    getNodeBadges: getExtNodeBadgesForNode,
    getNodePreviews: getExtNodePreviewsForNode,
    queryCompletions: queryExtCompletions,
    executeTextCommand: executeExtTextCommand,
    notifyExecutionStart: notifyExtExecutionStart,
    withGraphIntentSource,
    abortPrompt
  }
  const simulacra: ExtApiSimulacraDevGlobal = {
    packs: SIMULACRUM_PACKS.map((p) => p.id),
    enable: (id) => activateSimulacrumPack(runtime, id),
    disable: (id) => deactivateSimulacrumPack(runtime, id),
    async enableAll() {
      for (const pack of SIMULACRUM_PACKS) {
        await activateSimulacrumPack(runtime, pack.id)
      }
      return runtime.activePacks()
    },
    disableAll() {
      for (const packId of runtime.activePacks()) {
        runtime.deactivatePack(packId)
      }
      return runtime.activePacks()
    }
  }
  if (typeof globalThis.window !== 'undefined') {
    Object.assign(globalThis.window, {
      __comfyExtApi: api,
      __comfyExtApiSimulacra: simulacra
    })
  }
  return api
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
