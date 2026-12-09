import {
  getComboSpecComboOptions,
  isComboInputSpec,
  isMediaUploadComboInput
} from '@comfyorg/object-info-parser'
import type {
  ComboInputSpec,
  ComboInputSpecV2
} from '@comfyorg/object-info-parser'
import type { SubgraphOutputNode } from '@comfyorg/graph-model/entityRegistry'
import type { IBaseWidget, IWidgetOptions } from '@comfyorg/graph-model/widgets'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import { addValueControlWidgets } from '@/core/graph/widgets/valueControlWidgets'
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
  INodeOutputSlot,
  ISlotType,
  LLink
} from '@/lib/litegraph/src/litegraph'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import type { NodeLike } from '@/lib/litegraph/src/types/NodeLike'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { ComfyExtension } from '@/types/comfy'
import { resolveComboValues } from '@/utils/litegraphUtil'
import { FrontendOnlyNodeType } from '@comfyorg/graph-model/frontendOnlyNodes'

import { applyFirstWidgetValueToGraph } from './widgetValuePropagation'

const SOURCE = 'source'
const VALUE = 'value'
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

function isLinked(node: LGraphNode): boolean {
  return !!node.outputs[0]?.links?.length
}

function linkedOptions(node: LGraphNode): unknown[] {
  const values = firstLinkedWidget(node)?.widget.options.values
  return Array.isArray(values) ? values : []
}

function sourceOptions(node: LGraphNode): unknown[] {
  const spec = boundSpec(node)
  return spec ? getComboSpecComboOptions(spec) : linkedOptions(node)
}

function requiredOptions(node: PrimitiveComboNode): unknown[] {
  const spec = boundSpec(node)
  return spec
    ? getComboSpecComboOptions(spec)
    : [...linkedOptions(node), node.valueWidget.value]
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
  node: PrimitiveComboNode,
  target: unknown,
  input: INodeInputSlot | SubgraphIO
): boolean {
  const widgetName = 'widget' in input ? input.widget?.name : undefined
  if (!(target instanceof LGraphNode) || !widgetName) return true
  const source = node.sourceWidget.value
  if (!parseComboSource(source) && !isLinked(node)) return true
  if (source === linkedComboSource(target, widgetName)) return true
  const targetValues = comboValueSet(findWidget(target, widgetName))
  return requiredOptions(node).every((option) => targetValues.has(option))
}

function valueOptions(node: LGraphNode): IWidgetOptions {
  return {
    get values() {
      return sourceOptions(node)
    }
  }
}

/** A frontend-only Combo whose options come from one node input, recorded in its `source` widget; it writes its value into linked widgets at queue time. */
export class PrimitiveComboNode extends LGraphNode {
  static override category: string
  readonly valueWidget: IBaseWidget
  readonly sourceWidget: IBaseWidget
  private readonly clearWidget: IBaseWidget
  private sourceInputLabel?: string

  constructor(title: string) {
    super(title)
    this.addOutput('COMBO', 'COMBO')
    this.serialize_widgets = true
    this.isVirtualNode = true
    this.valueWidget = this.addWidget(
      'combo',
      VALUE,
      '',
      () => {},
      valueOptions(this)
    )
    this.sourceWidget = this.addWidget(
      'combo',
      SOURCE,
      '',
      (source) => this.bindToSource(source),
      {
        values: bindableSources,
        getOptionLabel: sourceLabel,
        getOptionPath: sourcePath,
        placeholder: t('primitiveCombo.chooseSource')
      }
    )
    const controls = addValueControlWidgets(this, this.valueWidget, 'fixed', {
      controlFilterListName: 'options_filter'
    })
    this.valueWidget.linkedWidgets = controls
    const filter = controls.at(1)
    if (filter) filter.label = t('g.options_filter')
    this.clearWidget = this.addWidget('button', CLEAR, CLEAR, () =>
      this.clearSource()
    )
    this.clearWidget.label = t('primitiveCombo.clearSource')
    this.clearWidget.serialize = false
    this.syncPresentation()
  }

  override applyToGraph(extraLinks: LLink[] = []) {
    applyFirstWidgetValueToGraph(this, extraLinks)
  }

  override canConnectTo(
    target: NodeLike,
    toSlot: INodeInputSlot | SubgraphIO,
    fromSlot: INodeOutputSlot | SubgraphIO
  ) {
    return (
      super.canConnectTo(target, toSlot, fromSlot) &&
      acceptsTarget(this, target, toSlot)
    )
  }

  // fallow-ignore-next-line unused-class-member
  override onConnectOutput(
    _slot: number,
    _type: unknown,
    input: INodeInputSlot | SubgraphIO,
    target: number | LGraphNode | SubgraphOutputNode
  ) {
    return acceptsTarget(this, target, input)
  }

  override onConnectionsChange(type: ISlotType) {
    if (type === NodeSlotType.OUTPUT && !useApp().configuringGraph)
      this.bindFromFirstLink()
    this.syncPresentation()
  }

  override onConfigure() {
    this.syncPresentation()
  }

  override refreshComboInNode() {
    this.syncPresentation()
  }

  private syncPresentation() {
    const inputName = parseComboSource(this.sourceWidget.value)?.inputName
    const linked = isLinked(this)
    this.syncValueLabel(inputName)
    for (const widget of [
      this.valueWidget,
      ...(this.valueWidget.linkedWidgets ?? [])
    ])
      widget.hidden = !inputName && !linked
    this.sourceWidget.hidden = linked && boundSpec(this) !== undefined
    this.clearWidget.hidden = !this.sourceWidget.value
    this.setDirtyCanvas(true, true)
  }

  private syncValueLabel(inputName: string | undefined) {
    const { label } = this.valueWidget
    if (label === undefined || label === this.sourceInputLabel)
      this.valueWidget.label = inputName
    this.sourceInputLabel = inputName
  }

  private bind(source: string, value: unknown) {
    this.sourceWidget.value = source
    if (typeof value === 'string' || typeof value === 'number') {
      this.valueWidget.value = value
      this.valueWidget.callback?.(value)
    }
    this.syncPresentation()
  }

  private bindToSource(source: unknown) {
    const parsed = parseComboSource(source)
    const nodeDef =
      parsed && useNodeDefStore().getNodeDefByName(parsed.nodeClass)
    const spec = nodeDef && comboSpec(nodeDef, parsed.inputName)
    if (!spec || typeof source !== 'string') return
    this.bind(source, spec[1]?.default ?? getComboSpecComboOptions(spec).at(0))
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
  }

  private bindFromFirstLink() {
    if (parseComboSource(this.sourceWidget.value)) return
    const linked = firstLinkedWidget(this)
    const linkedSource =
      linked && linkedComboSource(linked.target, linked.widget.name)
    if (linked && linkedSource) this.bind(linkedSource, linked.widget.value)
  }

  private clearSource() {
    this.disconnectOutput(0)
    this.sourceWidget.value = ''
    this.syncPresentation()
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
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
