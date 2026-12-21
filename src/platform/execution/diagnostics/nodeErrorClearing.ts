import type { NodeError } from '@comfyorg/api-client/types'
import { tryNormalizeNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

import {
  getLiftedErrorSource,
  resolveLiftChain,
} from '@/core/graph/subgraph/liftNodeErrorsToBoundary'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import {
  SIMPLE_ERROR_TYPES,
  errorsForSlot,
  getInputConfigBounds,
  isValueStillOutOfRange,
} from '@/utils/executionErrorUtil'

interface SlotNodeErrorClearTarget {
  executionId: NodeExecutionId
  slotName: string
  useRecordedBounds?: boolean
}

function clearSimpleNodeErrorsFromRecord(
  nodeErrors: Record<string, NodeError>,
  executionId: NodeExecutionId,
  slotName?: string,
): Record<string, NodeError> | null {
  if (!(executionId in nodeErrors)) return null
  const nodeError = nodeErrors[executionId]

  const isSlotScoped = slotName !== undefined
  const relevantErrors = isSlotScoped
    ? errorsForSlot(nodeError.errors, slotName)
    : nodeError.errors

  if (relevantErrors.length === 0) return null
  if (!relevantErrors.every((e) => SIMPLE_ERROR_TYPES.has(e.type))) {
    return null
  }

  const updated = { ...nodeErrors }
  const remainingErrors = isSlotScoped
    ? nodeError.errors.filter((error) => !relevantErrors.includes(error))
    : []
  if (remainingErrors.length === 0) delete updated[executionId]
  else updated[executionId] = { ...nodeError, errors: remainingErrors }
  return updated
}

function getLiftedErrorSourceTargets(
  rootGraph: LGraph,
  surfaced: Record<string, NodeError> | null,
  executionId: NodeExecutionId,
  slotName: string,
): SlotNodeErrorClearTarget[] {
  if (!surfaced) return []

  return Object.values(surfaced).flatMap((surface) =>
    surface.errors.flatMap((error): SlotNodeErrorClearTarget[] => {
      const source = getLiftedErrorSource(error)
      if (!source) return []

      const sourceExecutionId = tryNormalizeNodeExecutionId(
        source.source_execution_id,
      )
      if (!sourceExecutionId) return []

      const clearsThisError = resolveLiftChain(
        rootGraph,
        sourceExecutionId,
        source.source_input_name,
      ).some(
        (level) =>
          level.hostExecId === executionId && level.hostInputName === slotName,
      )
      return clearsThisError
        ? [
            {
              executionId: sourceExecutionId,
              slotName: source.source_input_name,
              useRecordedBounds: true,
            },
          ]
        : []
    }),
  )
}

/** The slot itself plus every interior source whose error was lifted onto it. */
export function slotClearTargets(
  rootGraph: LGraph,
  surfaced: Record<string, NodeError> | null,
  executionId: NodeExecutionId,
  slotName: string,
): SlotNodeErrorClearTarget[] {
  return [
    { executionId, slotName },
    ...getLiftedErrorSourceTargets(rootGraph, surfaced, executionId, slotName),
  ]
}

function getTargetRangeOptions(
  errors: NodeError['errors'],
  fallback: { min?: number; max?: number },
): { min?: number; max?: number } {
  for (const error of errors) {
    const { min, max } = getInputConfigBounds(error)
    if (min === undefined && max === undefined) continue
    return {
      min: typeof min === 'number' ? min : fallback.min,
      max: typeof max === 'number' ? max : fallback.max,
    }
  }
  return fallback
}

/** Drops targets whose recorded range `value` still violates. */
export function targetsBackInRange(
  nodeErrors: Record<string, NodeError>,
  targets: SlotNodeErrorClearTarget[],
  value: unknown,
  callerOptions: { min?: number; max?: number } = {},
): SlotNodeErrorClearTarget[] {
  if (typeof value !== 'number') return targets
  return targets.filter(
    (target) =>
      !isTargetStillOutOfRange(nodeErrors, target, value, callerOptions),
  )
}

function isTargetStillOutOfRange(
  nodeErrors: Record<string, NodeError>,
  target: SlotNodeErrorClearTarget,
  value: number,
  callerOptions: { min?: number; max?: number },
): boolean {
  if (!(target.executionId in nodeErrors)) return false
  const nodeError = nodeErrors[target.executionId]

  const errors = errorsForSlot(nodeError.errors, target.slotName)
  const options = target.useRecordedBounds
    ? getTargetRangeOptions(errors, callerOptions)
    : callerOptions

  return isValueStillOutOfRange(value, errors, options)
}

/** `nodeErrors` without the targets' errors when they are all simple; the same record when nothing clears. */
export function withoutSimpleErrors(
  nodeErrors: Record<string, NodeError>,
  targets: { executionId: NodeExecutionId; slotName?: string }[],
): Record<string, NodeError> | null {
  let updated = nodeErrors
  for (const target of targets) {
    updated =
      clearSimpleNodeErrorsFromRecord(
        updated,
        target.executionId,
        target.slotName,
      ) ?? updated
  }
  if (updated === nodeErrors) return nodeErrors
  return Object.keys(updated).length > 0 ? updated : null
}
