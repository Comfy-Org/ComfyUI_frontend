import { isJsonValue } from './schema'
import { Assets } from './tokens'
import { assertEphemeralToken } from './world'
import type { EcsRegistries, OwnedPromptTransform } from './registries'
import type {
  AssetsResource,
  ExecCtx,
  PromptAbortSignal,
  PromptTransformContext,
  PromptTransformInput,
  PromptTransformStage,
  WidgetValue,
  WorldReader
} from './types'
import type { EcsWorld } from './world'

export const PROMPT_TRANSFORM_STAGES: readonly PromptTransformStage[] = [
  'prepare',
  'expand',
  'template'
] as const

/** Creates a value-based prompt abort sentinel (preferred over throwing). */
export function abortPrompt(reason: string): PromptAbortSignal {
  return { __abortPrompt: true, reason }
}

/** Type guard for value-based prompt abort sentinels. */
export function isPromptAbortSignal(
  value: unknown
): value is PromptAbortSignal {
  return (
    typeof value === 'object' &&
    value !== null &&
    '__abortPrompt' in value &&
    (value as { readonly __abortPrompt?: unknown }).__abortPrompt === true
  )
}

export interface EcsPromptTransformRuntimeContext extends PromptTransformContext {
  /** Value-based abort helper; cleanly aborts prompt submission without throwing. */
  abortPrompt(reason: string): PromptAbortSignal
}

export interface RunEcsPromptPipelineOptions {
  readonly assets?: AssetsResource
  readonly world?: EcsWorld
  readonly exec?: ExecCtx
  readonly createExecCtx?: (packId: string) => ExecCtx
  readonly signal?: AbortSignal
  readonly onError?: (
    packId: string,
    transformId: string,
    stage: PromptTransformStage,
    error: unknown
  ) => void
}

export interface AppliedPromptTransformRecord {
  readonly packId: string
  readonly id: string
  readonly stage: PromptTransformStage
}

export type EcsPromptPipelineResult =
  | {
      readonly aborted: false
      readonly output: WidgetValue
      readonly appliedTransforms: readonly AppliedPromptTransformRecord[]
    }
  | {
      readonly aborted: true
      readonly reason: string
      readonly stage?: PromptTransformStage
      readonly packId?: string
      readonly transformId?: string
    }

function isSignalAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

function extractAbortReason(signal: AbortSignal): string {
  if (typeof signal.reason === 'string' && signal.reason.length > 0) {
    return signal.reason
  }
  if (signal.reason instanceof Error && signal.reason.message) {
    return signal.reason.message
  }
  return 'Prompt pipeline aborted'
}

function createFallbackAssetsResource(): AssetsResource {
  return {
    async upload() {
      return undefined
    },
    url(route: string) {
      return route
    },
    assetUrl(route: string) {
      return route
    },
    fetch(route: string, init?: RequestInit) {
      return globalThis.fetch(route, init)
    }
  }
}

function resolveAssetsResource(
  worldReader: WorldReader,
  explicit?: AssetsResource
): AssetsResource {
  if (explicit) return explicit
  try {
    return worldReader.resource(Assets)
  } catch {
    return createFallbackAssetsResource()
  }
}

function createFallbackExecCtx(
  worldReader: WorldReader,
  packId: string
): ExecCtx {
  return {
    ...worldReader,
    get docUid() {
      return worldReader.docUid
    },
    get tick() {
      return worldReader.tick
    },
    set(_entity, token) {
      assertEphemeralToken(token, 'ExecCtx.set', packId)
    },
    setBadge() {},
    setPreview() {},
    setProgress() {},
    notify() {}
  }
}

function resolveExecCtx(
  worldReader: WorldReader,
  packId: string,
  opts?: RunEcsPromptPipelineOptions
): ExecCtx {
  if (opts?.createExecCtx) return opts.createExecCtx(packId)
  if (opts?.exec) return opts.exec
  if (opts?.world) return opts.world.createExecCtx(packId)
  return createFallbackExecCtx(worldReader, packId)
}

function matchesTransform(
  entry: OwnedPromptTransform,
  input: PromptTransformInput
): boolean {
  const { nodeTypes, widgetNames } = entry.contribution
  if (
    nodeTypes &&
    nodeTypes.length > 0 &&
    !nodeTypes.includes(input.nodeType)
  ) {
    return false
  }
  if (
    widgetNames &&
    widgetNames.length > 0 &&
    !widgetNames.includes(input.widgetName)
  ) {
    return false
  }
  return true
}

interface TransformRunContext {
  readonly registries: EcsRegistries
  readonly input: PromptTransformInput
  readonly assets: AssetsResource
  readonly signal: AbortSignal
  readonly opts?: RunEcsPromptPipelineOptions
}

type SingleTransformOutcome =
  | { readonly kind: 'aborted'; readonly result: EcsPromptPipelineResult }
  | { readonly kind: 'applied'; readonly value: WidgetValue }
  | { readonly kind: 'skipped' }

function makeAbortedResult(
  reason: string,
  stage: PromptTransformStage,
  entry: OwnedPromptTransform
): EcsPromptPipelineResult {
  return {
    aborted: true,
    reason,
    stage,
    packId: entry.packId,
    transformId: entry.contribution.id
  }
}

function reportTransformError(
  ctx: TransformRunContext,
  entry: OwnedPromptTransform,
  stage: PromptTransformStage,
  error: unknown
): void {
  if (ctx.opts?.onError) {
    ctx.opts.onError(entry.packId, entry.contribution.id, stage, error)
  } else {
    ctx.registries.reportError(
      entry.packId,
      `promptPipeline:${stage}:${entry.contribution.id}`,
      error
    )
  }
}

function evaluateTransformResult(
  ctx: TransformRunContext,
  entry: OwnedPromptTransform,
  stage: PromptTransformStage,
  result: WidgetValue | PromptAbortSignal,
  abortedReason: string | undefined
): SingleTransformOutcome {
  if (isPromptAbortSignal(result)) {
    return {
      kind: 'aborted',
      result: makeAbortedResult(result.reason, stage, entry)
    }
  }

  if (abortedReason !== undefined) {
    return {
      kind: 'aborted',
      result: makeAbortedResult(abortedReason, stage, entry)
    }
  }

  if (isSignalAborted(ctx.signal)) {
    return {
      kind: 'aborted',
      result: makeAbortedResult(extractAbortReason(ctx.signal), stage, entry)
    }
  }

  if (result !== undefined && !isJsonValue(result)) {
    const err = new TypeError(
      `Prompt transform "${entry.contribution.id}" returned a non-savable value`
    )
    reportTransformError(ctx, entry, stage, err)
    return { kind: 'skipped' }
  }

  return { kind: 'applied', value: result }
}

async function runSingleTransform(
  ctx: TransformRunContext,
  entry: OwnedPromptTransform,
  stage: PromptTransformStage,
  currentValue: WidgetValue
): Promise<SingleTransformOutcome> {
  let abortedReason: string | undefined
  const exec = resolveExecCtx(ctx.input.world, entry.packId, ctx.opts)
  const runtimeCtx: EcsPromptTransformRuntimeContext = {
    assets: ctx.assets,
    exec,
    signal: ctx.signal,
    abortPrompt(reason: string): PromptAbortSignal {
      abortedReason = reason
      return abortPrompt(reason)
    }
  }

  try {
    const result = await entry.contribution.transform(
      { ...ctx.input, value: currentValue },
      runtimeCtx
    )
    return evaluateTransformResult(ctx, entry, stage, result, abortedReason)
  } catch (error) {
    reportTransformError(ctx, entry, stage, error)
    return { kind: 'skipped' }
  }
}

type StageRunOutcome =
  | { readonly aborted: true; readonly result: EcsPromptPipelineResult }
  | { readonly aborted: false; readonly value: WidgetValue }

async function runStageTransforms(
  ctx: TransformRunContext,
  stage: PromptTransformStage,
  initialValue: WidgetValue,
  appliedTransforms: AppliedPromptTransformRecord[]
): Promise<StageRunOutcome> {
  let currentValue = initialValue
  const entries = ctx.registries.listPromptTransforms(stage)

  for (const entry of entries) {
    if (isSignalAborted(ctx.signal)) {
      return {
        aborted: true,
        result: makeAbortedResult(extractAbortReason(ctx.signal), stage, entry)
      }
    }

    if (!matchesTransform(entry, ctx.input)) {
      continue
    }

    const outcome = await runSingleTransform(ctx, entry, stage, currentValue)
    if (outcome.kind === 'aborted') {
      return { aborted: true, result: outcome.result }
    }
    if (outcome.kind === 'applied') {
      currentValue = outcome.value
      appliedTransforms.push({
        packId: entry.packId,
        id: entry.contribution.id,
        stage
      })
    }
  }

  return { aborted: false, value: currentValue }
}

/**
 * Runs the async staged ECS prompt pipeline (`prepare` → `expand` → `template`)
 * in deterministic `(stage, nodeTargetedBeforeWildcard, order ?? 0, packId, id)` order.
 *
 * - Value-based `ctx.abortPrompt(reason)` (or returning `abortPrompt(reason)`)
 *   cleanly aborts submission without throwing uncaught exceptions.
 * - Honors `opts.signal` (`AbortSignal`) before and between transforms.
 * - Catches and isolates pack exceptions and non-savable return values so
 *   peer transforms continue running safely.
 */
export async function runEcsPromptPipeline(
  registries: EcsRegistries,
  input: PromptTransformInput,
  opts?: RunEcsPromptPipelineOptions
): Promise<EcsPromptPipelineResult> {
  const signal = opts?.signal ?? new AbortController().signal
  if (isSignalAborted(signal)) {
    return {
      aborted: true,
      reason: extractAbortReason(signal)
    }
  }

  const ctx: TransformRunContext = {
    registries,
    input,
    assets: resolveAssetsResource(input.world, opts?.assets),
    signal,
    opts
  }
  const appliedTransforms: AppliedPromptTransformRecord[] = []
  let currentValue: WidgetValue = input.value

  for (const stage of PROMPT_TRANSFORM_STAGES) {
    const stageOutcome = await runStageTransforms(
      ctx,
      stage,
      currentValue,
      appliedTransforms
    )
    if (stageOutcome.aborted) {
      return stageOutcome.result
    }
    currentValue = stageOutcome.value
  }

  return {
    aborted: false,
    output: currentValue,
    appliedTransforms
  }
}
