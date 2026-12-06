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

import { useToast } from '@/components/ui/toast/toastStore'
import { useChainCallback } from '@/composables/functional/useChainCallback'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import { addValueControlWidgets } from '@/core/graph/widgets/valueControlWidgets'
import { t } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'

import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type {
  IContextMenuValue,
  ISlotType
} from '@/lib/litegraph/src/litegraph'
import { outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'

const SOURCE = 'source'
const VALUE = 'value'
const PICKER = 'choose_source'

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

function sourceLabel(node: LGraphNode): string {
  const raw = findWidget(node, SOURCE)?.value
  const source = parseComboSource(raw)
  if (!source) return t('primitiveCombo.chooseSource')
  const nodeDef = useNodeDefStore().getNodeDefByName(source.nodeClass)
  if (!nodeDef) return t('primitiveCombo.sourceNotInstalled', { source: raw })
  if (!comboSpec(nodeDef, source.inputName))
    return t('primitiveCombo.sourceInputMissing', { source: raw })
  return `${nodeDef.display_name} · ${source.inputName}`
}

function syncPresentation(node: LGraphNode) {
  const source = parseComboSource(findWidget(node, SOURCE)?.value)
  const valueWidget = findWidget(node, VALUE)
  if (valueWidget)
    valueWidget.hidden = !source && !node.outputs[0]?.links?.length
  const picker = findWidget(node, PICKER)
  if (picker) {
    picker.label = sourceLabel(node)
    picker.options.iconClass =
      source && !boundSpec(node) ? 'icon-[lucide--triangle-alert]' : undefined
  }
  node.setDirtyCanvas(true, true)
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

function bindToInput(
  node: LGraphNode,
  nodeDef: ComfyNodeDefImpl,
  inputName: string
) {
  const spec = comboSpec(nodeDef, inputName)
  if (!spec) return
  const value = spec[1]?.default ?? getComboSpecComboOptions(spec).at(0)
  bind(node, `${nodeDef.name}.${inputName}`, value)
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}

function chooseInput(node: LGraphNode, nodeDef: ComfyNodeDefImpl) {
  const inputs = bindableComboInputs(nodeDef)
  if (inputs.length === 1) return bindToInput(node, nodeDef, inputs[0])
  if (!inputs.length) {
    useToast().warning(
      t('primitiveCombo.noBindableInput', { node: nodeDef.display_name })
    )
    return
  }
  const [clientX, clientY] = useApp().canvasPosToClientPos([
    node.pos[0],
    node.pos[1]
  ])
  new LiteGraph.ContextMenu(inputs, {
    event: new MouseEvent('click', { clientX, clientY }),
    title: nodeDef.display_name,
    callback: (inputName: unknown) => {
      if (typeof inputName === 'string') bindToInput(node, nodeDef, inputName)
    }
  })
}

async function chooseSource(node: LGraphNode) {
  const nodeDef = await useSearchBoxStore().pickNodeDef()
  if (nodeDef) chooseInput(node, nodeDef)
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

/** Node menu items for a core Combo primitive. */
export function primitiveComboMenuItems(node: LGraphNode): IContextMenuValue[] {
  if (node.type !== 'PrimitiveCombo') return []
  return [
    {
      content: t('primitiveCombo.changeSource'),
      callback: () => void chooseSource(node)
    }
  ]
}

/** Binds a core Combo primitive's options to one node input, recorded in its `source` widget. */
export function onPrimitiveComboCreated(this: LGraphNode) {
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
  const picker = this.addWidget('button', PICKER, PICKER, () => {
    void chooseSource(this)
  })
  picker.serialize = false
  picker.options.serialize = false
  this.refreshComboInNode = () => syncPresentation(this)

  this.onConfigure = useChainCallback(this.onConfigure, function () {
    syncPresentation(this)
  })
  this.onConnectionsChange = useChainCallback(
    this.onConnectionsChange,
    onConnectionsChange
  )
  syncPresentation(this)
}
