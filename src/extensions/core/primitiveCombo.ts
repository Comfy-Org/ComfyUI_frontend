import type { SubgraphOutputNode } from '@comfyorg/graph-model/entityRegistry'
import { FrontendOnlyNodeType } from '@comfyorg/graph-model/frontendOnlyNodes'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import type { SubgraphIO } from '@comfyorg/graph-model/serialisation'
import type { IBaseWidget, IWidgetOptions } from '@comfyorg/graph-model/widgets'
import {
  getComboSpecComboOptions,
  isComboInputSpec,
  isMediaUploadComboInput,
} from '@comfyorg/object-info-parser'
import type {
  ComboInputSpec,
  ComboInputSpecV2,
} from '@comfyorg/object-info-parser'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import { addValueControlWidgets } from '@/core/graph/widgets/valueControlWidgets'
import { t } from '@/i18n'
import {
  LGraphNode,
  LiteGraph,
  isComboWidget,
} from '@/lib/litegraph/src/litegraph'
import type {
  INodeInputSlot,
  INodeOutputSlot,
  ISlotType,
  LLink,
} from '@/lib/litegraph/src/litegraph'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import type { NodeLike } from '@/lib/litegraph/src/types/NodeLike'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { ComfyExtension } from '@/types/comfy'
import { resolveComboValues } from '@/utils/litegraphUtil'

import { applyFirstWidgetValueToGraph } from './widgetValuePropagation'

const SOURCE = 'source'
const VALUE = 'value'
const CLEAR = 'clear_source'

type ComboValue = string | number
type ComboSpec = ComboInputSpec | ComboInputSpecV2

type SourceBinding =
  | { kind: 'unbound' }
  | { kind: 'missing'; source: string; inputName: string }
  | {
      kind: 'bound'
      source: string
      inputName: string
      nodeDef: ComfyNodeDefImpl
      options: ComboValue[]
      initialValue: ComboValue | undefined
    }

function comboSpec(
  nodeDef: ComfyNodeDefImpl,
  inputName: string,
): ComboSpec | undefined {
  const spec =
    nodeDef.input.required?.[inputName] ?? nodeDef.input.optional?.[inputName]
  if (!spec || !isComboInputSpec(spec) || spec[1]?.remote) return undefined
  return spec
}

function resolveBinding(source: unknown): SourceBinding {
  if (typeof source !== 'string') return { kind: 'unbound' }
  const dot = source.lastIndexOf('.')
  if (dot <= 0 || dot === source.length - 1) return { kind: 'unbound' }
  const inputName = source.slice(dot + 1)
  const nodeDef = useNodeDefStore().getNodeDefByName(source.slice(0, dot))
  const spec = nodeDef && comboSpec(nodeDef, inputName)
  if (!spec) return { kind: 'missing', source, inputName }
  const options = getComboSpecComboOptions(spec)
  const initialValue =
    options.find((option) => option === spec[1]?.default) ?? options.at(0)
  return { kind: 'bound', source, inputName, nodeDef, options, initialValue }
}

function bindableComboInputs(nodeDef: ComfyNodeDefImpl): string[] {
  return Object.keys({
    ...nodeDef.input.required,
    ...nodeDef.input.optional,
  }).filter((name) => {
    const spec = comboSpec(nodeDef, name)
    return spec !== undefined && !isMediaUploadComboInput(spec)
  })
}

function linkedComboSource(
  node: LGraphNode,
  inputName: string,
): string | undefined {
  if (!node.isSubgraphNode()) return node.type && `${node.type}.${inputName}`
  const inner = resolveSubgraphInputTarget(node, inputName)
  const innerNode = inner && node.subgraph.getNodeById(inner.nodeId)
  return innerNode ? linkedComboSource(innerNode, inner.widgetName) : undefined
}

/** The `source` a Combo primitive binds to for a node's combo input, or undefined when that input cannot be one. */
export function primitiveComboSourceOf(
  node: LGraphNode,
  inputName: string,
): string | undefined {
  const binding = resolveBinding(linkedComboSource(node, inputName))
  return binding.kind === 'bound' &&
    bindableComboInputs(binding.nodeDef).includes(binding.inputName)
    ? binding.source
    : undefined
}

function findWidget(node: LGraphNode, name: string): IBaseWidget | undefined {
  return node.widgets?.find((widget) => widget.name === name)
}

function comboValues(widget: IBaseWidget | undefined): ComboValue[] {
  if (!widget || !isComboWidget(widget)) return []
  try {
    return resolveComboValues(widget)
  } catch (error) {
    reportError(error, {
      errorType: 'error_reading_combo_options',
      surface: 'graph',
    })
    return []
  }
}

function firstLinkedWidget(node: LGraphNode) {
  const graph = node.graph
  const link = graph && outputLinks(graph, node.id, 0).at(0)
  if (!link) return undefined
  const target = graph.getNodeById(link.target_id)
  const name = target?.inputs.at(link.target_slot)?.widget?.name
  const widget = target && name && findWidget(target, name)
  return widget && isComboWidget(widget) ? { target, widget } : undefined
}

function linkedOptions(node: LGraphNode): ComboValue[] {
  return comboValues(firstLinkedWidget(node)?.widget)
}

function isLinked(node: LGraphNode): boolean {
  return !!node.outputs[0]?.links?.length
}

function valueOptions(node: LGraphNode): IWidgetOptions {
  return {
    get values() {
      const binding = resolveBinding(findWidget(node, SOURCE)?.value)
      return binding.kind === 'bound' ? binding.options : linkedOptions(node)
    },
  }
}

function bindingLabel(nodeDef: ComfyNodeDefImpl, inputName: string): string {
  return `${nodeDef.display_name} · ${inputName}`
}

function sourceLabel(source?: string | null): string {
  const binding = resolveBinding(source)
  return binding.kind === 'bound'
    ? bindingLabel(binding.nodeDef, binding.inputName)
    : source || t('primitiveCombo.chooseSource')
}

function packName(nodeDef: ComfyNodeDefImpl): string {
  return nodeDef.isCoreNode
    ? t('primitiveCombo.corePack')
    : nodeDef.nodeSource.displayText
}

function sourcePath(source: string): string[] {
  const binding = resolveBinding(source)
  return binding.kind === 'bound'
    ? [
        packName(binding.nodeDef),
        binding.nodeDef.display_name,
        binding.inputName,
      ]
    : [source]
}

function bindableSources(): string[] {
  return Object.values(useNodeDefStore().nodeDefsByName)
    .flatMap((nodeDef) =>
      bindableComboInputs(nodeDef).map((input) => ({
        source: `${nodeDef.name}.${input}`,
        label: bindingLabel(nodeDef, input),
      })),
    )
    .sort((a, b) => a.label.localeCompare(b.label))
    .map(({ source }) => source)
}

/** A frontend-only Combo whose options come from one node input, recorded in its `source` widget; it writes its value into linked widgets at queue time. */
export class PrimitiveComboNode extends LGraphNode {
  static override category: string
  private readonly valueWidget: IBaseWidget
  private readonly sourceWidget: IBaseWidget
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
      valueOptions(this),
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
        placeholder: t('primitiveCombo.chooseSource'),
      },
    )
    const controls = addValueControlWidgets(this, this.valueWidget, 'fixed', {
      controlFilterListName: 'options_filter',
    })
    this.valueWidget.linkedWidgets = controls
    const filter = controls.at(1)
    if (filter) filter.label = t('g.options_filter')
    this.clearWidget = this.addWidget('button', CLEAR, CLEAR, () =>
      this.clearSource(),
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
    fromSlot: INodeOutputSlot | SubgraphIO,
  ) {
    return (
      super.canConnectTo(target, toSlot, fromSlot) &&
      this.acceptsTarget(target, toSlot)
    )
  }

  // fallow-ignore-next-line unused-class-member
  override onConnectOutput(
    _slot: number,
    _type: unknown,
    input: INodeInputSlot | SubgraphIO,
    target: number | LGraphNode | SubgraphOutputNode,
  ) {
    return this.acceptsTarget(target, input)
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

  private get binding(): SourceBinding {
    return resolveBinding(this.sourceWidget.value)
  }

  private acceptsTarget(
    target: unknown,
    input: INodeInputSlot | SubgraphIO,
  ): boolean {
    const widgetName = 'widget' in input ? input.widget?.name : undefined
    if (!(target instanceof LGraphNode) || !widgetName) return true
    const binding = this.binding
    if (binding.kind === 'unbound') {
      if (!isLinked(this)) return true
    } else if (binding.source === linkedComboSource(target, widgetName)) {
      return true
    }
    const required: unknown[] =
      binding.kind === 'bound'
        ? binding.options
        : [...linkedOptions(this), this.valueWidget.value]
    const targetValues = new Set<unknown>(
      comboValues(findWidget(target, widgetName)),
    )
    return required.every((option) => targetValues.has(option))
  }

  private syncPresentation() {
    const binding = this.binding
    const linked = isLinked(this)
    this.syncValueLabel(
      binding.kind === 'unbound' ? undefined : binding.inputName,
    )
    for (const widget of [
      this.valueWidget,
      ...(this.valueWidget.linkedWidgets ?? []),
    ])
      widget.hidden = binding.kind === 'unbound' && !linked
    this.sourceWidget.hidden = linked && binding.kind === 'bound'
    this.clearWidget.hidden = !this.sourceWidget.value
    this.setDirtyCanvas(true, true)
  }

  private syncValueLabel(inputName: string | undefined) {
    const { label } = this.valueWidget
    if (label === undefined || label === this.sourceInputLabel)
      this.valueWidget.label = inputName
    this.sourceInputLabel = inputName
  }

  private bind(source: string, value: ComboValue | undefined) {
    this.sourceWidget.value = source
    if (value !== undefined) {
      this.valueWidget.value = value
      this.valueWidget.callback?.(value)
    }
    this.syncPresentation()
  }

  private bindToSource(source: unknown) {
    const binding = resolveBinding(source)
    if (binding.kind !== 'bound') return
    this.bind(binding.source, binding.initialValue)
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
  }

  private bindFromFirstLink() {
    if (this.binding.kind !== 'unbound') return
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
      Object.assign(PrimitiveComboNode, { title: 'Combo' }),
    )
    PrimitiveComboNode.category = 'utilities/primitive'
  },
}
