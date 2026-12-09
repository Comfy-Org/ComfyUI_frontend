import {
  getComboSpecComboOptions,
  isComboInputSpec,
  isMediaUploadComboInput
} from '@comfyorg/object-info-parser'
import type {
  ComboInputSpec,
  ComboInputSpecV2
} from '@comfyorg/object-info-parser'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'

import { useChainCallback } from '@/composables/functional/useChainCallback'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import {
  addValueControlWidgets,
  pinControlFilterLabel
} from '@/core/graph/widgets/valueControlWidgets'
import { t } from '@/i18n'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import type { SubgraphIO } from '@comfyorg/graph-model/serialisation'

import {
  LGraphNode,
  LiteGraph,
  isComboWidget
} from '@/lib/litegraph/src/litegraph'
import type {
  INodeInputSlot,
  ISlotType,
  LLink
} from '@/lib/litegraph/src/litegraph'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { ComfyExtension } from '@/types/comfy'
import { resolveComboValues } from '@/utils/litegraphUtil'
import { FrontendOnlyNodeType } from '@comfyorg/graph-model/frontendOnlyNodes'

import { applyFirstWidgetValueToGraph } from './widgetValuePropagation'

const SOURCE = 'source'
const VALUE = 'value'
const PICKER = 'options_source'
const CLEAR = 'clear_source'

interface ComboSource {
  nodeClass: string
  inputName: string
}

type ComboSpec = ComboInputSpec | ComboInputSpecV2

/** Splits a `NodeClass.input_name` source at its last dot, as the backend does. */
export function parseComboSource(source: unknown): ComboSource | undefined {
  if (typeof source !== 'string') return undefined
  const dot = source.lastIndexOf('.')
  if (dot <= 0 || dot === source.length - 1) return undefined
  return { nodeClass: source.slice(0, dot), inputName: source.slice(dot + 1) }
}

function comboSpec(
  nodeDef: ComfyNodeDefImpl,
  inputName: string
): ComboSpec | undefined {
  const spec =
    nodeDef.input.required?.[inputName] ?? nodeDef.input.optional?.[inputName]
  if (!spec || !isComboInputSpec(spec) || spec[1]?.remote) return undefined
  return spec
}

/** The combo inputs of a node definition a Combo primitive can take its options from. */
export function bindableComboInputs(nodeDef: ComfyNodeDefImpl): string[] {
  return Object.keys({
    ...nodeDef.input.required,
    ...nodeDef.input.optional
  }).filter((name) => {
    const spec = comboSpec(nodeDef, name)
    return spec !== undefined && !isMediaUploadComboInput(spec)
  })
}

/** The `NodeClass.input_name` a link into this input binds to, looking through subgraph inputs. */
export function linkedComboSource(
  node: LGraphNode,
  inputName: string
): string | undefined {
  if (!node.isSubgraphNode()) return node.type && `${node.type}.${inputName}`
  const inner = resolveSubgraphInputTarget(node, inputName)
  const innerNode = inner && node.subgraph.getNodeById(inner.nodeId)
  return innerNode ? linkedComboSource(innerNode, inner.widgetName) : undefined
}

function findWidget(node: LGraphNode, name: string): IBaseWidget | undefined {
  return node.widgets?.find((widget) => widget.name === name)
}

function boundSpec(node: LGraphNode): ComboSpec | undefined {
  const source = parseComboSource(findWidget(node, SOURCE)?.value)
  const nodeDef = source && useNodeDefStore().getNodeDefByName(source.nodeClass)
  return nodeDef && comboSpec(nodeDef, source.inputName)
}

function firstLinkedWidget(node: LGraphNode) {
  const graph = node.graph
  const link = graph && outputLinks(graph, node.id, 0).at(0)
  if (!link) return undefined
  const target = graph.getNodeById(link.target_id)
  const name = target?.inputs.at(link.target_slot)?.widget?.name
  if (!target || !name) return undefined
  const widget = findWidget(target, name)
  return widget && { target, widget }
}

function sourceOptions(node: LGraphNode): unknown[] {
  const spec = boundSpec(node)
  if (spec) return getComboSpecComboOptions(spec)
  const values = firstLinkedWidget(node)?.widget.options.values
  return Array.isArray(values) ? values : []
}

function sourceLabel(source?: string | null): string {
  const parsed = parseComboSource(source)
  if (!parsed) return source || t('primitiveCombo.chooseSource')
  const nodeDef = useNodeDefStore().getNodeDefByName(parsed.nodeClass)
  return nodeDef && comboSpec(nodeDef, parsed.inputName)
    ? `${nodeDef.display_name} · ${parsed.inputName}`
    : String(source)
}

function packName(nodeDef: ComfyNodeDefImpl): string {
  return nodeDef.isCoreNode
    ? t('primitiveCombo.corePack')
    : nodeDef.nodeSource.displayText
}

function sourcePath(source: string): string[] {
  const parsed = parseComboSource(source)
  const nodeDef = parsed && useNodeDefStore().getNodeDefByName(parsed.nodeClass)
  return nodeDef
    ? [packName(nodeDef), nodeDef.display_name, parsed.inputName]
    : [source]
}

function bindableSources(): string[] {
  return Object.values(useNodeDefStore().nodeDefsByName)
    .flatMap((nodeDef) =>
      bindableComboInputs(nodeDef).map((input) => ({
        source: `${nodeDef.name}.${input}`,
        label: `${nodeDef.display_name} · ${input}`
      }))
    )
    .sort((a, b) => a.label.localeCompare(b.label))
    .map(({ source }) => source)
}

function comboValueSet(widget: IBaseWidget | undefined): Set<unknown> {
  if (!widget || !isComboWidget(widget)) return new Set()
  try {
    return new Set(resolveComboValues(widget))
  } catch (error) {
    console.error('[PrimitiveCombo] Failed to read combo options', error)
    return new Set()
  }
}

function acceptsTarget(
  node: LGraphNode,
  target: unknown,
  input: INodeInputSlot | SubgraphIO
): boolean {
  const widgetName = 'widget' in input ? input.widget?.name : undefined
  if (!(target instanceof LGraphNode) || !widgetName) return true
  const source = findWidget(node, SOURCE)?.value
  if (!parseComboSource(source) && !node.outputs[0]?.links?.length) return true
  if (source === linkedComboSource(target, widgetName)) return true
  const targetValues = comboValueSet(findWidget(target, widgetName))
  return sourceOptions(node).every((option) => targetValues.has(option))
}

function syncPresentation(node: LGraphNode) {
  const source = findWidget(node, SOURCE)?.value
  const valueWidget = findWidget(node, VALUE)
  const parsed = parseComboSource(source)
  const hasSource = !!parsed
  const linked = !!node.outputs[0]?.links?.length
  if (valueWidget) valueWidget.label = parsed?.inputName
  for (const widget of [valueWidget, ...(valueWidget?.linkedWidgets ?? [])])
    if (widget) widget.hidden = !hasSource && !linked
  const picker = findWidget(node, PICKER)
  if (picker) picker.hidden = linked && boundSpec(node) !== undefined
  if (picker && typeof source === 'string' && picker.value !== source)
    picker.value = source
  const clear = findWidget(node, CLEAR)
  if (clear) clear.hidden = !source
  node.setDirtyCanvas(true, true)
}

function clearSource(node: LGraphNode) {
  const sourceWidget = findWidget(node, SOURCE)
  if (!sourceWidget) return
  node.disconnectOutput(0)
  sourceWidget.value = ''
  syncPresentation(node)
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}

function bind(node: LGraphNode, source: string, value: unknown) {
  const sourceWidget = findWidget(node, SOURCE)
  const valueWidget = findWidget(node, VALUE)
  if (!sourceWidget || !valueWidget) return
  sourceWidget.value = source
  if (typeof value === 'string' || typeof value === 'number') {
    valueWidget.value = value
    valueWidget.callback?.(value)
  }
  syncPresentation(node)
}

function bindToSource(node: LGraphNode, source: unknown) {
  const parsed = parseComboSource(source)
  const nodeDef = parsed && useNodeDefStore().getNodeDefByName(parsed.nodeClass)
  const spec = nodeDef && comboSpec(nodeDef, parsed.inputName)
  if (!spec || typeof source !== 'string') return
  bind(node, source, spec[1]?.default ?? getComboSpecComboOptions(spec).at(0))
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}

function bindFromFirstLink(node: LGraphNode) {
  const source = findWidget(node, SOURCE)
  if (!source || parseComboSource(source.value)) return
  const linked = firstLinkedWidget(node)
  const linkedSource =
    linked && linkedComboSource(linked.target, linked.widget.name)
  if (linked && linkedSource) bind(node, linkedSource, linked.widget.value)
}

function onConnectionsChange(
  this: LGraphNode,
  type: ISlotType,
  _slot: number,
  connected: boolean
) {
  if (type === NodeSlotType.OUTPUT && connected && !useApp().configuringGraph)
    bindFromFirstLink(this)
  syncPresentation(this)
}

function syncPresentationOnWrite(node: LGraphNode, widget: IBaseWidget) {
  let owner: object | null = Object.getPrototypeOf(widget)
  let accessor = owner && Object.getOwnPropertyDescriptor(owner, 'value')
  while (owner && !accessor) {
    owner = Object.getPrototypeOf(owner)
    accessor = owner && Object.getOwnPropertyDescriptor(owner, 'value')
  }
  const { get, set } = accessor ?? {}
  if (!get || !set) return
  Object.defineProperty(widget, 'value', {
    configurable: true,
    enumerable: true,
    get() {
      return get.call(this)
    },
    set(value) {
      set.call(this, value)
      syncPresentation(node)
    }
  })
}

function onPrimitiveComboCreated(this: LGraphNode) {
  const valueWidget = findWidget(this, VALUE)
  const sourceWidget = findWidget(this, SOURCE)
  if (!valueWidget || !sourceWidget) return

  Object.defineProperty(valueWidget.options, 'values', {
    configurable: true,
    enumerable: true,
    get: () => sourceOptions(this),
    set: () => {}
  })
  sourceWidget.hidden = true
  syncPresentationOnWrite(this, sourceWidget)
  valueWidget.linkedWidgets = addValueControlWidgets(this, valueWidget, 'fixed')
  const filter = valueWidget.linkedWidgets.at(1)
  if (filter) pinControlFilterLabel(filter)
  const picker = this.addWidget(
    'combo',
    PICKER,
    String(sourceWidget.value ?? ''),
    (source) => bindToSource(this, source),
    {
      values: bindableSources,
      getOptionLabel: sourceLabel,
      getOptionPath: sourcePath,
      placeholder: t('primitiveCombo.chooseSource')
    }
  )
  picker.label = t('primitiveCombo.sourceLabel')
  picker.serialize = false
  picker.options.serialize = false
  const clear = this.addWidget('button', CLEAR, CLEAR, () => clearSource(this))
  clear.label = t('primitiveCombo.clearSource')
  clear.serialize = false
  clear.options.serialize = false
  this.refreshComboInNode = () => syncPresentation(this)

  this.onConfigure = useChainCallback(this.onConfigure, function () {
    syncPresentation(this)
  })
  this.onConnectionsChange = useChainCallback(
    this.onConnectionsChange,
    onConnectionsChange
  )
  const connectsByType = this.canConnectTo
  this.canConnectTo = function (target, toSlot, fromSlot) {
    return (
      connectsByType.call(this, target, toSlot, fromSlot) &&
      acceptsTarget(this, target, toSlot)
    )
  }
  this.onConnectOutput = function (_slot, _type, input, target) {
    return acceptsTarget(this, target, input)
  }
  syncPresentation(this)
}

/** A frontend-only Combo whose options come from one node input, recorded in its `source` widget; it writes its value into linked widgets at queue time. */
export class PrimitiveComboNode extends LGraphNode {
  static override category: string
  constructor(title: string) {
    super(title)
    this.addOutput('COMBO', 'COMBO')
    this.addWidget('combo', VALUE, '', () => {}, { values: [] })
    this.addWidget('text', SOURCE, '', () => {})
    this.serialize_widgets = true
    this.isVirtualNode = true
    onPrimitiveComboCreated.call(this)
  }

  override applyToGraph(extraLinks: LLink[] = []) {
    applyFirstWidgetValueToGraph(this, extraLinks)
  }
}

export const primitiveComboExtension: ComfyExtension = {
  name: 'Comfy.PrimitiveCombo',
  registerCustomNodes() {
    LiteGraph.registerNodeType(
      FrontendOnlyNodeType.PrimitiveCombo,
      Object.assign(PrimitiveComboNode, { title: 'Combo' })
    )
    PrimitiveComboNode.category = 'utilities/primitive'
  }
}
