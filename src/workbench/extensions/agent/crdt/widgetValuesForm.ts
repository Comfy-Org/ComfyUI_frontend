import type { WidgetValuesForm } from '@comfyorg/comfy-multi-player'

import { assert } from '@/base/assert'
import { inputSpecTree } from '@/core/graph/nodeDef/inputSpecInterpreter'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { ISerialisedNode } from '@comfyorg/graph-model/serialisation'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { WidgetState } from '@comfyorg/graph-model/widgetState'
import { widgetId } from '@comfyorg/graph-model/widgetId'

import { isReplicatedValueWidget } from './replicatedValueWidget'

type SerializedWidgetValues = Pick<ISerialisedNode, 'widgets_values_named'>

type WidgetFormInvariantViolation =
  | 'order_names_unserialized_widget'
  | 'declared_keys_disagree'
  | 'hook_changed_serialized_widgets'
  | 'value_dependent_layout'

type UndescribableWidgetForm =
  | 'shell_last_serialization'
  | 'serialization_failed'
  | 'value_has_no_live_widget'
  | 'no_value_widgets'
  | 'unnamed_value_widget'
  | 'duplicate_widget_name'

type WidgetFormSuppression =
  | WidgetFormInvariantViolation
  | UndescribableWidgetForm

const UNREPORTED: ReadonlySet<WidgetFormSuppression> = new Set([
  'no_value_widgets',
])

type SuppressedWidgetFormVerdict = {
  readonly declared: false
  readonly reason: WidgetFormSuppression
  readonly detail?: Record<string, unknown>
}

export type WidgetFormVerdict =
  | { readonly declared: true; readonly form: WidgetValuesForm }
  | SuppressedWidgetFormVerdict

const ADR =
  'docs/adr/WIDGET-SERIALIZATION-agent-wire-widget-form-is-proven-not-derived.md'

const INVARIANT_MESSAGES: Partial<Record<WidgetFormSuppression, string>> = {
  order_names_unserialized_widget:
    'Agent widget form invariant 1: a declared order entry names no live widget with serialize !== false, so the form orders a widget core never serialises — ' +
    `see ${ADR}`,
  declared_keys_disagree:
    'Agent widget form invariant 2: the declared order and the object-shaped widgets_values keys differ in one direction or the other, so the form either orders an absent value or drops a stored one — ' +
    `see ${ADR}`,
  hook_changed_serialized_widgets:
    'Agent widget form invariant 3: the extension serialize hook changed which live value widgets reach the Agent wire, so the form no longer describes the values sent — ' +
    `see ${ADR}`,
}

const UNDECLARED_FORM_MESSAGE =
  'Agent widget form invariant 4: object-shaped widget values with no declared form'

const UNSUPPORTED_VALUE_DEPENDENT_INPUT_TYPES = new Set([
  'COMFY_AUTOGROW_V3',
  'COMFY_DYNAMICGROUP_V3',
])

export interface WidgetFormSuppressionTally {
  readonly nodeType: string
  readonly reason: WidgetFormSuppression
  readonly count: number
}

const tally = new Map<
  string,
  { nodeType: string; reason: WidgetFormSuppression; count: number }
>()
const reported = new Set<string>()
const MAX_SUPPRESSION_KEYS = 100

const tallyKey = (nodeType: string, reason: WidgetFormSuppression): string =>
  JSON.stringify([nodeType, reason])

export function widgetFormSuppressionTally(): WidgetFormSuppressionTally[] {
  return [...tally.values()].map((entry) => ({ ...entry }))
}

export function resetWidgetFormSuppressionTally(): void {
  tally.clear()
  reported.clear()
}

function record(nodeType: string, reason: WidgetFormSuppression): void {
  const key = tallyKey(nodeType, reason)
  const seen = tally.get(key)
  if (seen) {
    seen.count += 1
    return
  }
  if (tally.size >= MAX_SUPPRESSION_KEYS) return
  tally.set(key, { nodeType, reason, count: 1 })
}

function firstReport(nodeType: string, reason: WidgetFormSuppression): boolean {
  const key = tallyKey(nodeType, reason)
  if (reported.has(key) || reported.size >= MAX_SUPPRESSION_KEYS) return false
  reported.add(key)
  return true
}

function suppressed(
  reason: WidgetFormSuppression,
  detail?: Record<string, unknown>,
): SuppressedWidgetFormVerdict {
  return detail
    ? { declared: false, reason, detail }
    : { declared: false, reason }
}

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  const a = new Set(left)
  const b = new Set(right)
  return a.size === b.size && [...a].every((name) => b.has(name))
}

export function isValueWidget(
  widget: IBaseWidget | undefined,
  stored?: WidgetState,
): boolean {
  if (!widget && !stored) return false
  const { type = stored?.type, serialize = stored?.serialize } = widget ?? {}
  return type !== 'button' && serialize !== false
}

export function valueWidgetsOnly(
  node: LGraphNode,
  named: object,
): Record<string, unknown> {
  const filtered: Record<string, unknown> = Object.create(null)
  const rootGraphId = node.graph?.rootGraph.id
  const widgetValueStore = useWidgetValueStore()
  for (const [name, value] of Object.entries(named)) {
    const stored = rootGraphId
      ? widgetValueStore.getWidget(widgetId(rootGraphId, node.id, name))
      : undefined
    const carriesValue = node.widgets?.some(
      (candidate) =>
        candidate.name === name && isReplicatedValueWidget(candidate, stored),
    )
    if (carriesValue)
      Object.defineProperty(filtered, name, {
        value,
        writable: true,
        enumerable: true,
        configurable: true,
      })
  }
  return filtered
}

export function replicatedWidgetValues(
  node: LGraphNode,
  named: object,
): Record<string, unknown> {
  const values = valueWidgetsOnly(node, named)
  const rootGraphId = node.graph?.rootGraph.id
  const widgetValueStore = useWidgetValueStore()
  for (const widget of node.widgets ?? []) {
    if (!widget.name || Object.hasOwn(values, widget.name)) continue
    const stored = rootGraphId
      ? widgetValueStore.getWidget(widgetId(rootGraphId, node.id, widget.name))
      : undefined
    if (
      isValueWidget(widget, stored) ||
      !isReplicatedValueWidget(widget, stored)
    )
      continue
    Object.defineProperty(values, widget.name, {
      value: widget.value,
      writable: true,
      enumerable: true,
      configurable: true,
    })
  }
  return values
}

interface FormProof {
  readonly liveNames: readonly string[]
  readonly valueWidgetNames: readonly string[]
  readonly valueNames: readonly string[]
  readonly order: readonly string[]
}

function formProof(
  node: LGraphNode,
  values: Record<string, unknown>,
  _serialized: SerializedWidgetValues,
): FormProof {
  const live = node.widgets ?? []
  const rootGraphId = node.graph?.rootGraph.id
  const widgetValueStore = useWidgetValueStore()
  const valueWidgetNames = live
    .filter((widget) => {
      const stored = rootGraphId
        ? widgetValueStore.getWidget(
            widgetId(rootGraphId, node.id, widget.name),
          )
        : undefined
      return isReplicatedValueWidget(widget, stored)
    })
    .map((widget) => widget.name)
  return {
    liveNames: live.map((widget) => widget.name),
    valueWidgetNames,
    valueNames: Object.keys(values),
    order: valueWidgetNames.filter((name) => Object.hasOwn(values, name)),
  }
}

type FormProbe = (proof: FormProof) => WidgetFormVerdict | undefined

const hookKeptTheSerializedWidgets: FormProbe = ({
  valueNames,
  valueWidgetNames,
}) =>
  sameNames(valueNames, valueWidgetNames)
    ? undefined
    : suppressed('hook_changed_serialized_widgets', {
        wire: valueNames,
        live: valueWidgetNames,
      })

const everyValueHasALiveWidget: FormProbe = ({ valueNames, liveNames }) => {
  const unbacked = valueNames.filter((name) => !liveNames.includes(name))
  return unbacked.length
    ? suppressed('value_has_no_live_widget', { names: unbacked })
    : undefined
}

const orderNamesSerializedWidgets: FormProbe = ({
  order,
  valueWidgetNames,
}) => {
  const unserialized = order.filter((name) => !valueWidgetNames.includes(name))
  return unserialized.length
    ? suppressed('order_names_unserialized_widget', { names: unserialized })
    : undefined
}

const declaredKeysAgree: FormProbe = ({ valueNames, order }) => {
  const undeclared = valueNames.filter((name) => !order.includes(name))
  const unvalued = order.filter((name) => !valueNames.includes(name))
  return undeclared.length || unvalued.length
    ? suppressed('declared_keys_disagree', { undeclared, unvalued })
    : undefined
}

const orderIsAddressable: FormProbe = ({ order }) => {
  if (!order.length) return suppressed('no_value_widgets')
  if (order.some((name) => !name.length))
    return suppressed('unnamed_value_widget')
  if (new Set(order).size !== order.length)
    return suppressed('duplicate_widget_name', { order })
  return undefined
}

const FORM_PROBES: readonly FormProbe[] = [
  everyValueHasALiveWidget,
  orderNamesSerializedWidgets,
  declaredKeysAgree,
  hookKeptTheSerializedWidgets,
  orderIsAddressable,
]

export function classifyWidgetValuesForm(
  node: LGraphNode,
  values: Record<string, unknown>,
  serialized: SerializedWidgetValues,
): WidgetFormVerdict {
  if (layoutDependsOnUnsupportedValues(node))
    return suppressed('value_dependent_layout')

  if (node.last_serialization) return suppressed('shell_last_serialization')

  const proof = formProof(node, values, serialized)
  for (const probe of FORM_PROBES) {
    const failed = probe(proof)
    if (failed) return failed
  }
  return { declared: true, form: { order: [...proof.order] } }
}

function layoutDependsOnUnsupportedValues(node: LGraphNode): boolean {
  const definition = useNodeDefStore().fromLGraphNode(node)
  return Object.values(definition?.inputs ?? {})
    .flatMap(inputSpecTree)
    .some((spec) => UNSUPPORTED_VALUE_DEPENDENT_INPUT_TYPES.has(spec.type))
}

export function widgetValuesFormVerdict(node: LGraphNode): WidgetFormVerdict {
  if (node.last_serialization) {
    const verdict = suppressed('shell_last_serialization')
    record(node.type, verdict.reason)
    return verdict
  }
  let serialized: ISerialisedNode
  try {
    serialized = node.serialize()
  } catch {
    const verdict = suppressed('serialization_failed')
    record(node.type, verdict.reason)
    return verdict
  }
  const named = serialized.widgets_values_named
  if (!named) {
    const verdict = suppressed('no_value_widgets')
    record(node.type, verdict.reason)
    return verdict
  }
  const verdict = classifyWidgetValuesForm(
    node,
    replicatedWidgetValues(node, named),
    serialized,
  )
  if (!verdict.declared) record(node.type, verdict.reason)
  return verdict
}

export function provenWidgetValuesForm(
  node: LGraphNode,
  values: Record<string, unknown>,
  serialized: SerializedWidgetValues,
): WidgetValuesForm | undefined {
  const verdict = classifyWidgetValuesForm(node, values, serialized)
  if (verdict.declared) return verdict.form

  const nodeType = node.type
  record(nodeType, verdict.reason)
  const first =
    !UNREPORTED.has(verdict.reason) && firstReport(nodeType, verdict.reason)

  const invariantMessage = INVARIANT_MESSAGES[verdict.reason]
  if (first && invariantMessage) {
    try {
      assert(false, invariantMessage, { nodeType, ...verdict.detail })
    } catch {}
  }

  if (first) {
    reportError(new Error(UNDECLARED_FORM_MESSAGE), {
      errorType: 'agent_widget_form_undeclared',
      surface: 'agent',
      level: 'warning',
      tags: { node_type: nodeType, reason: verdict.reason },
      fingerprint: ['agent_widget_form_undeclared', verdict.reason, nodeType],
      context: { adr: ADR, ...verdict.detail },
    })
  }

  return undefined
}
