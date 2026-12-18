import type { ExtensionRuntime } from '@/platform/extApi/runtime'
import type { ComfyExtensionContext } from '@/platform/extApi/types'

import type { PackLookup } from './packIdentity'
import { provideDocumentReaders } from './shared/edits'
import { invalidArgumentText } from './shared/invalidArgument'
import { reportWarning } from './shared/reportWarning'

/** The one runtime every served version is built over. */
export interface NodeApiRuntime {
  isInteracting(): boolean
  /** The context of the pack whose module `meta` is; a refused module gets an aborted context, one per refusal, reported once. */
  registerPack(meta: unknown): ComfyExtensionContext
}

/** Joins pack identity to the extension runtime that holds each pack's context. */
export function createNodeApiRuntime(
  identifyPack: (meta: unknown) => PackLookup,
  extensions: ExtensionRuntime,
  isInteracting: () => boolean = () => false
): NodeApiRuntime {
  const refusals = new Map<string, ComfyExtensionContext>()
  provideDocumentReaders((uid) => extensions.getDocumentReader(uid))

  function refusal(message: string): ComfyExtensionContext {
    const known = refusals.get(message)
    if (known) return known
    reportWarning('failure_registering_node_api_pack', message)
    const ctx = extensions.refusedContext(message)
    refusals.set(message, ctx)
    return ctx
  }

  return {
    isInteracting,
    registerPack(meta) {
      const found = identifyPack(meta)
      if (found.ok) {
        return extensions.packContext(found.pack.id, found.pack.version)
      }
      return refusal(
        invalidArgumentText('registerPack', found.needed, found.received)
      )
    }
  }
}
