import { reportError } from '@comfyorg/telemetry/reportError'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { primitiveComboSourceOf } from '@/extensions/core/primitiveCombo'
import {
  isValueControlWidget,
  numberControlRange
} from '@/core/graph/widgets/valueControl'
import { SUBGRAPH_OUTPUT_ID } from '@/lib/litegraph/src/constants'
import type {
  INodeInputSlot,
  LGraph,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { processDynamicPrompt } from '@/utils/formatUtil'
import type { NodeReplacement } from '@/platform/workflowErrors/nodeReplacement/types'
import { replacePlaceholder } from '@/platform/workflowErrors/nodeReplacement/useNodeReplacement'
import { FrontendOnlyNodeType } from '@comfyorg/graph-model/frontendOnlyNodes'

export type PrimitiveNodeSkipReason =
  | 'bypassed'
  | 'locked'
  | 'noOutput'
  | 'comboSource'
  | 'comboTargets'
  | 'comboFilter'
  | 'unsupportedType'
  | 'subgraphIO'
  | 'unsupportedTarget'
  | 'textReplacement'
  | 'dynamicPrompts'
  | 'controlMode'
  | 'rounding'
  | 'valueChanged'

type RangeProperties = Record<string, number>

interface PrimitiveNodeConversion {
  node: LGraphNode
  replacement: NodeReplacement
  properties: RangeProperties
}

export interface PrimitiveNodeConversionPlan {
  convertible: PrimitiveNodeConversion[]
  skipped: { node: LGraphNode; reason: PrimitiveNodeSkipReason }[]
}

type Planned =
  | { ok: true; replacement: NodeReplacement; properties: RangeProperties }
  | { ok: false; reason: PrimitiveNodeSkipReason }

interface DrivenWidget {
  node: LGraphNode
  input: INodeInputSlot
  widget: IBaseWidget
  inputType: string
}

const textReplacementProperty = 'Run widget replace on values'
const legacyComboFilter = 'control_filter_list'

const rangePropertiesByType: Record<string, readonly string[]> = {
  PrimitiveInt: ['min', 'max', 'step'],
  PrimitiveFloat: ['min', 'max', 'step', 'precision', 'round']
}

export function isPrimitiveNode(node: LGraphNode): boolean {
  return node.type === 'PrimitiveNode'
}

function skip(reason: PrimitiveNodeSkipReason): Planned {
  return { ok: false, reason }
}

function drivenWidgets(
  graph: LGraph,
  node: LGraphNode
): DrivenWidget[] | PrimitiveNodeSkipReason {
  const driven: DrivenWidget[] = []
  for (const link of outputLinks(graph, node.id, 0)) {
    if (link.target_id === SUBGRAPH_OUTPUT_ID) return 'subgraphIO'
    const target = graph.getNodeById(link.target_id)
    const input = target?.inputs.at(link.target_slot)
    const widget = target?.widgets?.find(
      (candidate) => candidate.name === input?.widget?.name
    )
    if (
      !target ||
      target.isVirtualNode ||
      !input ||
      !widget ||
      typeof input.type !== 'string'
    )
      return 'unsupportedTarget'
    driven.push({ node: target, input, widget, inputType: input.type })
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
          : 'PrimitiveString'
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
    round
  }
  return Object.fromEntries(
    (rangePropertiesByType[type] ?? []).flatMap((key) => {
      const value = limits[key]
      return typeof value === 'number' && Number.isFinite(value)
        ? [[key, value]]
        : []
    })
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
      errorType: 'failure_probing_primitive_conversion_value'
    })
    return false
  }
}

function planTarget(
  type: string,
  source: IBaseWidget,
  sourceControl: IBaseWidget | undefined
): Planned {
  const probe = LiteGraph.createNode(type)
  const valueWidget = probe?.widgets?.at(0)
  if (!probe || !valueWidget || valueWidget.type !== source.type)
    return skip('unsupportedTarget')
  const properties = legacyRange(type, source)
  Object.assign(probe.properties, properties)
  const control = probe.widgets?.slice(1).find(isValueControlWidget)
  const mode = sourceControl?.value ?? 'fixed'
  if (mode !== 'fixed' && (!control || !sameControlRange(valueWidget, source)))
    return skip('controlMode')
  if (rounding(valueWidget) !== rounding(source)) return skip('rounding')
  if (!keepsValue(valueWidget, source.value)) return skip('valueChanged')

  const inputMapping: NonNullable<NodeReplacement['input_mapping']> = [
    { old_id: source.name, new_id: valueWidget.name }
  ]
  if (control && sourceControl)
    inputMapping.push({ old_id: sourceControl.name, new_id: control.name })
  else if (control) inputMapping.push({ new_id: control.name, set_value: mode })
  return {
    ok: true,
    replacement: {
      old_node_id: 'PrimitiveNode',
      new_node_id: type,
      old_widget_ids: [
        source.name,
        ...(sourceControl ? [sourceControl.name] : [])
      ],
      input_mapping: inputMapping,
      output_mapping: null,
      editorOnly: true
    },
    properties
  }
}

function comboOptions(widget: IBaseWidget): unknown[] {
  const { values } = widget.options
  const options: unknown = typeof values === 'function' ? values() : values
  return Array.isArray(options) ? options : []
}

function comboProbe(comboSource: string) {
  const node = LiteGraph.createNode(FrontendOnlyNodeType.PrimitiveCombo)
  const value = node?.widgets?.at(0)
  const source = node?.widgets?.at(1)
  const control = value?.linkedWidgets?.at(0)
  const filter = value?.linkedWidgets?.at(1)
  const output = node?.outputs.at(0)
  if (!node || !output || !value || !source || !control || !filter)
    return undefined
  source.value = comboSource
  return { node, output, value, source, control, filter }
}

function comboMapping(
  widgets: IBaseWidget[],
  probe: NonNullable<ReturnType<typeof comboProbe>>,
  comboSource: string
): NonNullable<NodeReplacement['input_mapping']> {
  const [value, ...controls] = widgets
  const sourceControl = controls.find(isValueControlWidget)
  const sourceFilter = controls.find(({ name }) => name === legacyComboFilter)
  return [
    { new_id: probe.source.name, set_value: comboSource },
    { old_id: value.name, new_id: probe.value.name },
    sourceControl
      ? { old_id: sourceControl.name, new_id: probe.control.name }
      : { new_id: probe.control.name, set_value: 'fixed' },
    ...(sourceFilter
      ? [{ old_id: sourceFilter.name, new_id: probe.filter.name }]
      : [])
  ]
}

function wouldActivateIgnoredFilter(
  source: IBaseWidget,
  controls: IBaseWidget[]
): boolean {
  const control = controls.find(isValueControlWidget)
  const filter = controls.find(({ name }) => name === legacyComboFilter)
  return (
    (control?.value ?? 'fixed') !== 'fixed' &&
    !!filter?.value &&
    !source.linkedWidgets?.includes(filter)
  )
}

function planCombo(
  graph: LGraph,
  node: LGraphNode,
  source: IBaseWidget
): Planned {
  const driven = drivenWidgets(graph, node)
  if (typeof driven === 'string') return skip(driven)
  const widgets = node.widgets ?? []
  const first = driven.at(0)
  const comboSource =
    first && primitiveComboSourceOf(first.node, first.widget.name)
  const probe = comboSource && comboProbe(comboSource)
  if (!comboSource || !probe) return skip('comboSource')
  if (source.type !== probe.value.type) return skip('unsupportedTarget')
  if (
    !driven.every(({ node, input }) =>
      probe.node.canConnectTo(node, input, probe.output)
    )
  )
    return skip('comboTargets')
  if (!comboOptions(probe.value).includes(source.value))
    return skip('valueChanged')
  if (wouldActivateIgnoredFilter(source, widgets.slice(1)))
    return skip('comboFilter')
  return {
    ok: true,
    replacement: {
      old_node_id: 'PrimitiveNode',
      new_node_id: FrontendOnlyNodeType.PrimitiveCombo,
      old_widget_ids: widgets.map(({ name }) => name),
      input_mapping: comboMapping(widgets, probe, comboSource),
      output_mapping: null,
      editorOnly: true
    },
    properties: {}
  }
}

function planConversion(graph: LGraph, node: LGraphNode): Planned {
  if (node.mode !== LGraphEventMode.ALWAYS) return skip('bypassed')
  if (node.removable === false || node.block_delete || node.ignore_remove)
    return skip('locked')
  const source = node.widgets?.at(0)
  if (!source || !outputLinks(graph, node.id, 0).length) return skip('noOutput')
  const drivenType = node.outputs[0]?.type
  if (typeof drivenType !== 'string') return skip('unsupportedType')
  if (drivenType === 'COMBO') return planCombo(graph, node, source)
  const candidates = candidateTypes(drivenType, source)
  if (!candidates.length) return skip('unsupportedType')

  const driven = drivenWidgets(graph, node)
  if (typeof driven === 'string') return skip(driven)
  if (
    driven.some(
      ({ inputType }) => !LiteGraph.isValidConnection(drivenType, inputType)
    )
  )
    return skip('unsupportedTarget')
  if (drivenType === 'STRING' && node.properties[textReplacementProperty])
    return skip('textReplacement')
  if (expandsDynamicPrompts(driven, source.value)) return skip('dynamicPrompts')

  const sourceControl = node.widgets?.slice(1).find(isValueControlWidget)
  const planned = candidates.map((type) =>
    planTarget(type, source, sourceControl)
  )
  return planned.find((plan) => plan.ok) ?? planned[0]
}

/** Splits legacy Primitive nodes into those that can become typed core primitives and those left unchanged, with the reason. */
export function planPrimitiveNodeConversion(
  graph: LGraph,
  nodes: Iterable<LGraphNode>
): PrimitiveNodeConversionPlan {
  const plan: PrimitiveNodeConversionPlan = { convertible: [], skipped: [] }
  for (const node of nodes) {
    if (!isPrimitiveNode(node) || node.graph !== graph) continue
    const planned = planConversion(graph, node)
    if (planned.ok)
      plan.convertible.push({
        node,
        replacement: planned.replacement,
        properties: planned.properties
      })
    else plan.skipped.push({ node, reason: planned.reason })
  }
  return plan
}

/** Replaces each planned Primitive node with its core primitive in place; returns the replacements. */
export function convertPrimitiveNodes(
  graph: LGraph,
  conversions: readonly PrimitiveNodeConversion[]
): LGraphNode[] {
  const converted = conversions.flatMap(({ node, replacement, properties }) => {
    if (node.graph !== graph || !replacePlaceholder(node, replacement))
      return []
    const replaced = graph.getNodeById(node.id)
    if (!replaced) return []
    delete replaced.properties[textReplacementProperty]
    Object.assign(replaced.properties, properties)
    return [replaced]
  })
  if (converted.length) {
    graph.rootGraph.updateExecutionOrder()
    graph.setDirtyCanvas(true, true)
  }
  return converted
}
