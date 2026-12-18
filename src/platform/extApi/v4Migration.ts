import type {
  ComfyExtensionContext,
  DocumentReader,
  JsonValue,
  NodeId,
  PackId,
  Unsubscribe
} from './types'

/** @deprecated Use a prompt transform or Python graph expansion for new nodes. */
export interface LegacyVirtualResolverDefinition {
  readonly id: string
  readonly nodeTypes: readonly string[]
  /** Omit the current prompt entry or override its inputs synchronously. */
  resolve(input: { readonly doc: DocumentReader; readonly nodeId: NodeId }):
    | {
        readonly omitFromPrompt?: boolean
        readonly overrides?: Readonly<Record<string, JsonValue>>
      }
    | undefined
}

/** @deprecated Temporary help removing monkey patches. Future API versions will omit this module. */
export interface V4Migration {
  /** @deprecated Use Python graph expansion. A refused or inactive pack gets an inert disposer. */
  registerLegacyVirtualResolver(
    ctx: ComfyExtensionContext,
    def: LegacyVirtualResolverDefinition
  ): Unsubscribe
}

export type RegisterLegacyResolver = (
  packId: PackId,
  def: LegacyVirtualResolverDefinition,
  signal: AbortSignal
) => Unsubscribe

function resolverSnapshot(
  def: LegacyVirtualResolverDefinition
): LegacyVirtualResolverDefinition | undefined {
  const { id, nodeTypes, resolve } = def
  if (typeof id !== 'string' || !id.trim() || typeof resolve !== 'function')
    return
  if (!Array.isArray(nodeTypes) || !nodeTypes.length) return
  const types = [...nodeTypes]
  if (types.some((name) => typeof name !== 'string' || !name.trim())) return
  return { id, nodeTypes: types, resolve: resolve.bind(def) }
}

/** Binds the V4-only helper to the host's existing pack lifetime and prompt pipeline. */
export function createV4Migration(
  packs: ReadonlyMap<
    PackId,
    {
      readonly ctx: ComfyExtensionContext
      readonly controller: AbortController
    }
  >,
  register: RegisterLegacyResolver,
  reportFailure: (packId: PackId, area: string, error: unknown) => void
): V4Migration {
  return Object.freeze<V4Migration>({
    registerLegacyVirtualResolver(ctx, def) {
      let packId: PackId
      try {
        packId = ctx.pack.id
      } catch {
        return () => {}
      }
      const live = packs.get(packId)
      if (!live || live.ctx !== ctx) return () => {}
      try {
        const snapshot = resolverSnapshot(def)
        if (snapshot) {
          return register(packId, snapshot, live.controller.signal)
        }
        reportFailure(
          packId,
          'v4_migration.registerLegacyVirtualResolver',
          new TypeError('Expected an id, node types and a resolver function.')
        )
      } catch (error) {
        reportFailure(
          packId,
          'v4_migration.registerLegacyVirtualResolver',
          error
        )
      }
      return () => {}
    }
  })
}
