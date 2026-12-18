import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'

import {
  isValueControlWidget,
  numberControlRange,
} from '@/core/graph/widgets/valueControl'
import type { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import {
  applyGraphRewrite,
  rewriteBlocker,
} from '@/platform/graphRepair/graphRewrite'
import type {
  GraphRewrite,
  RewriteBlocker,
  RewriteNode,
} from '@/platform/graphRepair/graphRewrite'
import { processDynamicPrompt } from '@/utils/formatUtil'

export type PrimitiveNodeSkipReason =
  | RewriteBlocker
  | 'noOutput'
  | 'combo'
  | 'unsupportedType'
  | 'unsupportedTarget'
  | 'textReplacement'
  | 'dynamicPrompts'
  | 'controlMode'
  | 'rounding'
  | 'valueChanged'

type RangeProperties = Record<string, number>

interface PrimitiveNodeConversion {
  node: LGraphNode
  rewrite: GraphRewrite
}

export interface PrimitiveNodeConversionPlan {
  convertible: PrimitiveNodeConversion[]
  skipped: { node: LGraphNode; reason: PrimitiveNodeSkipReason }[]
}

type Planned =
  | { ok: true; target: RewriteNode; output: string }
  | { ok: false; reason: PrimitiveNodeSkipReason }

interface DrivenWidget {
  node: LGraphNode
  widget: IBaseWidget
  inputType: string
}

const textReplacementProperty = 'Run widget replace on values'

const rangePropertiesByType: Record<string, readonly string[]> = {
  PrimitiveInt: ['min', 'max', 'step'],
  PrimitiveFloat: ['min', 'max', 'step', 'precision', 'round'],
}

export function isPrimitiveNode(node: LGraphNode): boolean {
  return node.type === 'PrimitiveNode'
}

function skip(reason: PrimitiveNodeSkipReason): Planned {
  return { ok: false, reason }
}

function drivenWidgets(
  graph: LGraph,
  node: LGraphNode,
): DrivenWidget[] | PrimitiveNodeSkipReason {
  const driven: DrivenWidget[] = []
  for (const link of outputLinks(graph, node.id, 0)) {
    const target = graph.getNodeById(link.target_id)
    const input = target?.inputs.at(link.target_slot)
    const widget = target?.widgets?.find(
      (candidate) => candidate.name === input?.widget?.name,
    )
    if (
      !target ||
      target.isVirtualNode ||
      !widget ||
      typeof input?.type !== 'string'
    )
      return 'unsupportedTarget'
    driven.push({ node: target, widget, inputType: input.type })
  }
  return driven
}

function candidateTypes(drivenType: string, source: IBaseWidget): string[] {
  switch (drivenType) {
    case 'INT':
      return ['PrimitiveInt', 'SeedNode']
    case 'FLOAT':
      return ['PrimitiveFloat']
    case 'BOOLEAN':
      return ['PrimitiveBoolean']
    case 'STRING':
      return [
        source.type === 'customtext'
          ? 'PrimitiveStringMultiline'
          : 'PrimitiveString',
      ]
    default:
      return []
  }
}

function expandsDynamicPrompts(driven: DrivenWidget[], value: unknown) {
  return (
    typeof value === 'string' &&
    driven.some(({ widget }) => widget.dynamicPrompts) &&
    processDynamicPrompt(value) !== value
  )
}

function sameControlRange(a: IBaseWidget, b: IBaseWidget): boolean {
  const left = numberControlRange(a)
  const right = numberControlRange(b)
  return (
    left.min === right.min &&
    left.max === right.max &&
    left.step2 === right.step2
  )
}

function legacyRange(type: string, source: IBaseWidget): RangeProperties {
  const { min, max, step2, precision, round } = source.options
  const limits: Record<string, unknown> = {
    min,
    max,
    step: step2,
    precision,
    round,
  }
  return Object.fromEntries(
    (rangePropertiesByType[type] ?? []).flatMap((key) => {
      const value = limits[key]
      return typeof value === 'number' && Number.isFinite(value)
        ? [[key, value]]
        : []
    }),
  )
}

function rounding(widget: IBaseWidget): number | undefined {
  const { round } = widget.options
  return typeof round === 'number' && round > 0 ? round : undefined
}

function keepsValue(widget: IBaseWidget, value: IBaseWidget['value']) {
  try {
    widget.value = value
    widget.callback?.(widget.value)
    return widget.value === value
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_probing_primitive_conversion_value',
    })
    return false
  }
}

function targetBehavior(
  valueWidget: IBaseWidget,
  source: IBaseWidget,
  control: IBaseWidget | undefined,
  mode: IBaseWidget['value'],
): PrimitiveNodeSkipReason | undefined {
  if (mode !== 'fixed' && (!control || !sameControlRange(valueWidget, source)))
    return 'controlMode'
  if (rounding(valueWidget) !== rounding(source)) return 'rounding'
  if (!keepsValue(valueWidget, source.value)) return 'valueChanged'
}

function planTarget(
  type: string,
  node: LGraphNode,
  source: IBaseWidget,
  sourceControl: IBaseWidget | undefined,
): Planned {
  const probe = LiteGraph.createNode(type)
  const valueWidget = probe?.widgets?.at(0)
  const output = probe?.outputs.at(0)
  if (!probe || !valueWidget || !output || valueWidget.type !== source.type)
    return skip('unsupportedTarget')
  const properties = legacyRange(type, source)
  Object.assign(probe.properties, properties)
  const control = probe.widgets?.slice(1).find(isValueControlWidget)
  const mode = sourceControl?.value ?? 'fixed'
  const reason = targetBehavior(valueWidget, source, control, mode)
  if (reason) return skip(reason)

  return {
    ok: true,
    target: {
      type,
      replaces: node,
      widgets: {
        [valueWidget.name]: source.value,
        ...(control ? { [control.name]: mode } : {}),
      },
      properties,
    },
    output: output.name,
  }
}

function drivenBehavior(
  graph: LGraph,
  node: LGraphNode,
  drivenType: string,
  value: IBaseWidget['value'],
): PrimitiveNodeSkipReason | undefined {
  const driven = drivenWidgets(graph, node)
  if (typeof driven === 'string') return driven
  if (
    driven.some(
      ({ inputType }) => !LiteGraph.isValidConnection(drivenType, inputType),
    )
  )
    return 'unsupportedTarget'
  if (drivenType === 'STRING' && node.properties[textReplacementProperty])
    return 'textReplacement'
  if (expandsDynamicPrompts(driven, value)) return 'dynamicPrompts'
}

function planCandidates(
  node: LGraphNode,
  source: IBaseWidget,
  candidates: readonly string[],
): Planned {
  const sourceControl = node.widgets?.slice(1).find(isValueControlWidget)
  const planned = candidates.map((type) =>
    planTarget(type, node, source, sourceControl),
  )
  return planned.find((plan) => plan.ok) ?? planned[0]
}

function planConversion(graph: LGraph, node: LGraphNode): Planned {
  const blocker = rewriteBlocker(graph, node)
  if (blocker) return skip(blocker)
  const source = node.widgets?.at(0)
  if (!source || !outputLinks(graph, node.id, 0).length) return skip('noOutput')
  const drivenType = node.outputs[0]?.type
  if (drivenType === 'COMBO') return skip('combo')
  if (typeof drivenType !== 'string') return skip('unsupportedType')
  const candidates = candidateTypes(drivenType, source)
  if (!candidates.length) return skip('unsupportedType')
  const reason = drivenBehavior(graph, node, drivenType, source.value)
  if (reason) return skip(reason)
  return planCandidates(node, source, candidates)
}

export function planPrimitiveNodeConversion(
  graph: LGraph,
  nodes: Iterable<LGraphNode>,
): PrimitiveNodeConversionPlan {
  const plan: PrimitiveNodeConversionPlan = { convertible: [], skipped: [] }
  for (const node of nodes) {
    if (!isPrimitiveNode(node) || node.graph !== graph) continue
    const planned = planConversion(graph, node)
    if (planned.ok)
      plan.convertible.push({
        node,
        rewrite: {
          remove: [],
          nodes: [planned.target],
          outputs: [
            {
              from: { node, slot: node.outputs[0] },
              to: { node: planned.target, output: planned.output },
            },
          ],
        },
      })
    else plan.skipped.push({ node, reason: planned.reason })
  }
  return plan
}

export function convertPrimitiveNodes(
  graph: LGraph,
  conversions: readonly PrimitiveNodeConversion[],
): LGraphNode[] {
  const converted = conversions.flatMap(({ node, rewrite }) => {
    if (node.graph !== graph || !applyGraphRewrite(graph, rewrite)) return []
    const replaced = graph.getNodeById(node.id)
    if (!replaced) return []
    delete replaced.properties[textReplacementProperty]
    return [replaced]
  })
  if (converted.length) {
    graph.rootGraph.updateExecutionOrder()
    graph.setDirtyCanvas(true, true)
  }
  return converted
}
