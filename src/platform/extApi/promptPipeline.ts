import { isSavableJsonValue } from './schema'
import { runningAs } from '@/platform/nodeApi/shared/runningAs'
import type {
  DocumentReader,
  JsonValue,
  LegacyVirtualResolverDefinition,
  NodeRecord,
  PackId,
  PromptAbortSignal,
  PromptPipelineAbort,
  PromptPipelineResult,
  PromptTransformContext,
  PromptTransformDefinition,
  PromptTransformInput,
  PromptTransformStage,
  Unsubscribe
} from './types'

const STAGE_ORDER: readonly PromptTransformStage[] = [
  'prepare',
  'expand',
  'template'
]

/** Returns a value-based prompt abort sentinel (preferred over throwing). */
export function abortPrompt(reason: string): PromptAbortSignal {
  return { __abortPrompt: true, reason }
}

function isPromptAbort(value: unknown): value is PromptAbortSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__abortPrompt' in value &&
    value.__abortPrompt === true
  )
}

interface OwnedTransform {
  readonly packId: PackId
  readonly order: number
  readonly def: PromptTransformDefinition
}

function isNodeTargetedTransform(def: PromptTransformDefinition): boolean {
  return Boolean(def.nodeTypes && def.nodeTypes.length > 0)
}

function matchesTransformNodeType(
  def: PromptTransformDefinition,
  nodeType: string
): boolean {
  return !isNodeTargetedTransform(def) || def.nodeTypes!.includes(nodeType)
}

function compareStageTransforms(a: OwnedTransform, b: OwnedTransform): number {
  const aTier = isNodeTargetedTransform(a.def) ? 0 : 1
  const bTier = isNodeTargetedTransform(b.def) ? 0 : 1
  if (aTier !== bTier) return aTier - bTier
  const packCmp = a.packId.localeCompare(b.packId)
  if (packCmp !== 0) return packCmp
  const idCmp = a.def.id.localeCompare(b.def.id)
  return idCmp !== 0 ? idCmp : a.order - b.order
}

interface OwnedLegacyResolver {
  readonly packId: PackId
  readonly order: number
  readonly def: LegacyVirtualResolverDefinition
}

export interface PromptPipelineRegistry {
  registerTransform(
    packId: PackId,
    def: PromptTransformDefinition,
    signal: AbortSignal
  ): Unsubscribe
  /**
   * @deprecated Opt-in sunset bridge for virtual-graph resolution.
   * Emits a deprecation notice to the host telemetry callback.
   */
  registerLegacyVirtualResolver(
    packId: PackId,
    def: LegacyVirtualResolverDefinition,
    signal: AbortSignal
  ): Unsubscribe
  runWidgetTransforms(
    input: PromptTransformInput,
    makeContext: (packId: PackId) => PromptTransformContext
  ): Promise<PromptPipelineResult | PromptPipelineAbort>
  resolveLegacyVirtualNode(
    doc: DocumentReader,
    node: NodeRecord
  ): {
    readonly omitFromPrompt: boolean
    readonly overrides: Readonly<Record<string, JsonValue>>
  }
  listDeprecatedResolvers(): readonly {
    readonly packId: PackId
    readonly id: string
    readonly nodeTypes: readonly string[]
  }[]
  hasTransforms(): boolean
  hasLegacyVirtualResolvers(): boolean
}

function bindDispose(signal: AbortSignal, cleanup: () => void): Unsubscribe {
  if (signal.aborted) {
    cleanup()
    return () => {}
  }
  let done = false
  const dispose = () => {
    if (done) return
    done = true
    signal.removeEventListener('abort', dispose)
    cleanup()
  }
  signal.addEventListener('abort', dispose, { once: true })
  return dispose
}

export function createPromptPipelineRegistry(
  reportFailure: (packId: PackId, area: string, error: unknown) => void,
  reportDeprecation?: (packId: PackId, feature: string, detail: string) => void
): PromptPipelineRegistry {
  let nextOrder = 1
  const transforms: OwnedTransform[] = []
  const legacyResolvers: OwnedLegacyResolver[] = []

  async function runSingleTransform(
    entry: OwnedTransform,
    stage: PromptTransformStage,
    input: PromptTransformInput,
    currentValue: JsonValue,
    runtimeCtx: PromptTransformContext
  ): Promise<
    | { readonly kind: 'value'; readonly value: JsonValue }
    | { readonly kind: 'skip' }
    | { readonly kind: 'abort'; readonly abort: PromptPipelineAbort }
  > {
    if (runtimeCtx.signal.aborted) {
      return {
        kind: 'abort',
        abort: {
          ok: false,
          failedTransformId: entry.def.id,
          stage,
          cause: new Error('Prompt transform aborted')
        }
      }
    }
    try {
      const next = await runningAs(
        { kind: 'prompt', packId: entry.packId },
        () => entry.def.transform({ ...input, value: currentValue }, runtimeCtx)
      )
      if (isPromptAbort(next)) {
        return {
          kind: 'abort',
          abort: {
            ok: false,
            failedTransformId: entry.def.id,
            stage,
            cause: new Error(next.reason)
          }
        }
      }
      if (!isSavableJsonValue(next)) {
        const err = new TypeError(
          `Prompt transform "${entry.def.id}" returned a non-savable value`
        )
        reportFailure(
          entry.packId,
          `queue.promptTransform:${stage}:${entry.def.id}`,
          err
        )
        return stage === 'prepare'
          ? {
              kind: 'abort',
              abort: {
                ok: false,
                failedTransformId: entry.def.id,
                stage,
                cause: err
              }
            }
          : { kind: 'skip' }
      }
      return { kind: 'value', value: next }
    } catch (cause) {
      reportFailure(
        entry.packId,
        `queue.promptTransform:${stage}:${entry.def.id}`,
        cause
      )
      return stage === 'prepare'
        ? {
            kind: 'abort',
            abort: {
              ok: false,
              failedTransformId: entry.def.id,
              stage,
              cause
            }
          }
        : { kind: 'skip' }
    }
  }

  function applyLegacyOverrides(
    overrides: Record<string, JsonValue>,
    incoming: Readonly<Record<string, JsonValue>> | undefined
  ): void {
    for (const [k, v] of Object.entries(incoming ?? {})) {
      if (isSavableJsonValue(v)) overrides[k] = v
    }
  }

  return {
    registerTransform(packId, def, signal) {
      if (signal.aborted) return () => {}
      const entry: OwnedTransform = { packId, order: nextOrder++, def }
      transforms.push(entry)
      return bindDispose(signal, () => {
        const idx = transforms.indexOf(entry)
        if (idx !== -1) transforms.splice(idx, 1)
      })
    },

    registerLegacyVirtualResolver(packId, def, signal) {
      if (signal.aborted) return () => {}
      reportDeprecation?.(
        packId,
        'queue.registerLegacyVirtualResolver',
        `Virtual resolver "${def.id}" is deprecated; migrate graph expansion to Python V3.`
      )
      const entry: OwnedLegacyResolver = { packId, order: nextOrder++, def }
      legacyResolvers.push(entry)
      return bindDispose(signal, () => {
        const idx = legacyResolvers.indexOf(entry)
        if (idx !== -1) legacyResolvers.splice(idx, 1)
      })
    },

    async runWidgetTransforms(input, makeContext) {
      let currentValue = input.value
      for (const stage of STAGE_ORDER) {
        const stageEntries = transforms
          .filter(
            (entry) =>
              entry.def.stage === stage &&
              matchesTransformNodeType(entry.def, input.node.type)
          )
          .sort(compareStageTransforms)

        for (const entry of stageEntries) {
          const outcome = await runSingleTransform(
            entry,
            stage,
            input,
            currentValue,
            makeContext(entry.packId)
          )
          if (outcome.kind === 'abort') return outcome.abort
          if (outcome.kind === 'value') currentValue = outcome.value
        }
      }
      return { ok: true, value: currentValue }
    },

    resolveLegacyVirtualNode(doc, node) {
      let omitFromPrompt = false
      const overrides: Record<string, JsonValue> = {}
      const matching = legacyResolvers
        .filter((r) => r.def.nodeTypes.includes(node.type))
        .sort((a, b) => a.order - b.order)

      for (const entry of matching) {
        try {
          const result = runningAs(
            { kind: 'prompt', packId: entry.packId },
            () => entry.def.resolve({ doc, nodeId: node.id })
          )
          if (result?.omitFromPrompt) omitFromPrompt = true
          applyLegacyOverrides(overrides, result?.overrides)
        } catch (error) {
          reportFailure(
            entry.packId,
            `queue.legacyVirtualResolver:${entry.def.id}`,
            error
          )
        }
      }
      return { omitFromPrompt, overrides }
    },

    listDeprecatedResolvers() {
      return legacyResolvers.map((entry) => ({
        packId: entry.packId,
        id: entry.def.id,
        nodeTypes: entry.def.nodeTypes
      }))
    },

    hasTransforms: () => transforms.length > 0,

    hasLegacyVirtualResolvers: () => legacyResolvers.length > 0
  }
}
