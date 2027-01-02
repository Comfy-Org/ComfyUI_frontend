import { FrontendOnlyNodeType } from '@comfyorg/graph-model/frontendOnlyNodes'
import type { IBaseWidget, IWidgetLocator } from '@comfyorg/graph-model/widgets'
import { CONFIG, GET_CONFIG } from '@comfyorg/graph-model/widgets'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import {
  getComboSpecComboOptions,
  isComboInputSpec,
} from '@comfyorg/object-info-parser'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import { intersection } from 'es-toolkit/compat'

import { useChainCallback } from '@/composables/functional/useChainCallback'
import { addValueControlWidgets } from '@/core/graph/widgets/valueControlWidgets'
import { createWidgetRestorationState } from '@/lib/litegraph/src/LGraphNode'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type {
  INodeInputSlot,
  INodeOutputSlot,
  ISerialisedNode,
  ISlotType,
  LLink,
} from '@/lib/litegraph/src/litegraph'
import { NodeSlot } from '@/lib/litegraph/src/node/NodeSlot'
import { outputHasLinks, outputLinks } from '@/lib/litegraph/src/node/slotLinks'
import { nodeDefinition } from '@/lib/litegraph/src/nodeConstruction'
import { createAssetWidget } from '@/platform/assets/integration/createAssetWidget'
import { assetService } from '@/platform/assets/services/assetService'
import { useApp } from '@/scripts/appInstance'
import { ComfyWidgets, isValidWidgetType } from '@/scripts/widgets'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { ComfyExtension } from '@/types/comfy'
import { mergeInputSpec } from '@/utils/nodeDefUtil'
import { applyTextReplacements } from '@/utils/searchAndReplace'

import { applyFirstWidgetValueToGraph } from './widgetValuePropagation'

const replacePropertyName = 'Run widget replace on values'

const HOST_BOUND_WIDGET_TYPES: ReadonlySet<string> = new Set([
  'AUDIOUPLOAD',
  'IMAGEUPLOAD',
  'WEBCAM',
])

function canDriveFromPrimitive(input: INodeInputSlot): boolean {
  const type = input.widget?.[GET_CONFIG]?.()?.[0] ?? input.type
  return !(typeof type === 'string' && HOST_BOUND_WIDGET_TYPES.has(type))
}

const isPrimitiveNode = (
  node: LGraphNode,
): node is PrimitiveNode & LGraphNode => node.type === 'PrimitiveNode'

export class PrimitiveNode extends LGraphNode {
  controlValues?: WidgetValue[]
  lastType?: string
  static override category: string
  constructor(title: string) {
    super(title)
    this.addOutput('connect to widget input', '*')
    this.serialize_widgets = true
    this.isVirtualNode = true

    if (!(replacePropertyName in this.properties)) {
      this.addProperty(replacePropertyName, false, 'boolean')
    }
  }

  override applyToGraph(extraLinks: LLink[] = []) {
    applyFirstWidgetValueToGraph(this, extraLinks, (value) =>
      this._applyTextReplacements(value),
    )
  }

  override resolveVirtualValue() {
    const widget = this.widgets?.[0]
    if (!widget) return
    return this._applyTextReplacements(
      widget.serializeValue ? widget.serializeValue(this, 0) : widget.value,
    )
  }

  private _applyTextReplacements<T>(value: T): T | string {
    return typeof value === 'string' &&
      this.properties[replacePropertyName] &&
      this.graph
      ? applyTextReplacements(this.graph, value)
      : value
  }

  override refreshComboInNode(defs?: Record<string, ComfyNodeDef>): void {
    const widget = this.widgets?.[0]
    if (widget?.type !== 'combo') return

    const newValues = this._resolveComboValues(defs)
    if (newValues === undefined) return

    widget.options.values = newValues

    const value = widget.value
    if (
      (typeof value !== 'string' && typeof value !== 'number') ||
      !newValues.includes(value)
    ) {
      widget.value = newValues[0]
      widget.callback?.(widget.value)
    }
  }

  private _resolveComboValues(
    defs?: Partial<Record<string, ComfyNodeDef>>,
  ): (string | number)[] | undefined {
    const fromDefs = defs ? this._comboValuesFromDefs(defs) : undefined
    if (fromDefs !== undefined) return fromDefs

    const slotWidget = this.outputs[0].widget
    const config = slotWidget?.[GET_CONFIG]?.()
    if (!config || !isComboInputSpec(config)) return undefined

    return getComboSpecComboOptions(config)
  }

  private _comboValuesFromDefs(
    defs: Partial<Record<string, ComfyNodeDef>>,
  ): (string | number)[] | undefined {
    const graph = this.graph
    const links = graph ? outputLinks(graph, this.id, 0) : []
    if (!graph || !links.length) return undefined

    let values: (string | number)[] | undefined
    for (const link of links) {
      const targetNode = graph.getNodeById(link.target_id)
      const targetType = targetNode?.type
      const targetInput = targetNode?.inputs.at(link.target_slot)
      const inputName = targetInput?.widget?.name ?? targetInput?.name
      if (!targetType || !inputName) return undefined

      const def = defs[targetType]
      const inputSpec =
        def?.input?.required?.[inputName] ?? def?.input?.optional?.[inputName]
      if (!inputSpec || !isComboInputSpec(inputSpec)) return undefined

      const options = getComboSpecComboOptions(inputSpec)
      values = values === undefined ? options : intersection(values, options)
    }

    return values
  }

  override configure(
    serializedNode: ISerialisedNode,
    options?: Parameters<LGraphNode['configure']>[1],
  ) {
    const type = serializedNode.outputs?.[0]?.type
    super.configure(serializedNode, options)
    if (
      !this.graph ||
      this.widgets?.length ||
      typeof type !== 'string' ||
      !outputHasLinks(this.graph, this.id, 0)
    )
      return

    useWidgetValueStore().setNodeWidgetRestoration(
      this.graph.rootGraph.id,
      this.id,
      createWidgetRestorationState(serializedNode, undefined, options),
    )
  }

  override onAfterGraphConfigured() {
    if (
      this.graph &&
      outputHasLinks(this.graph, this.id, 0) &&
      !this.widgets?.length
    ) {
      this._onFirstConnection()

      // Merge values if required
      this._mergeWidgetConfig()
    }
  }

  private _clearWidgetRestoration() {
    if (this.graph)
      useWidgetValueStore().clearNodeWidgetRestoration(
        this.graph.rootGraph.id,
        this.id,
      )
  }

  override onConnectionsChange(
    _type: ISlotType,
    _index: number,
    connected: boolean,
  ) {
    if (useApp().configuringGraph) {
      // Dont run while the graph is still setting up
      return
    }

    const hasLinks = this.graph ? outputHasLinks(this.graph, this.id, 0) : false
    if (connected) {
      if (hasLinks && !this.widgets?.length) {
        this._onFirstConnection()
      }
    } else {
      // We may have removed a link that caused the constraints to change
      this._mergeWidgetConfig()

      if (!hasLinks) {
        this.onLastDisconnect()
      }
    }
  }

  override onConnectOutput(
    slot: number,
    _type: string,
    input: INodeInputSlot,
    target_node: LGraphNode,
    target_slot: number,
  ) {
    // Fires before the link is made allowing us to reject it if it isn't valid
    if (!canDriveFromPrimitive(input)) return false
    // No widget, we can't connect
    if (
      !input.widget &&
      (typeof input.type !== 'string' || !(input.type in ComfyWidgets))
    ) {
      return false
    }

    if (this.graph && outputHasLinks(this.graph, this.id, slot)) {
      const valid = this._isValidConnection(input)
      if (valid) {
        // On connect of additional outputs, copy our value to their widget
        this.applyToGraph([{ target_id: target_node.id, target_slot } as LLink])
      }
      return valid
    }

    return true
  }

  private _onFirstConnection(recreating = false) {
    if (!this.graph) {
      this.onLastDisconnect()
      return
    }
    for (const link of outputLinks(this.graph, this.id, 0)) {
      const targetNode = this.graph.getNodeById(link.target_id)
      const input = targetNode?.inputs.at(link.target_slot)
      if (input && !canDriveFromPrimitive(input)) {
        this.graph.removeLink(link.id)
      }
    }

    if (this.widgets?.length) return

    const link = outputLinks(this.graph, this.id, 0).at(0)
    if (!link) {
      if (outputHasLinks(this.graph, this.id, 0)) {
        console.warn(
          `PrimitiveNode ${this.id}: link store reports output 0 connected but no link resolves in the graph; resetting the widget.`,
        )
      }
      this.onLastDisconnect()
      return
    }

    const theirNode = this.graph.getNodeById(link.target_id)
    if (!theirNode) return

    const input = theirNode.inputs.at(link.target_slot)
    if (!input) return
    let widget: IWidgetLocator
    if (!input.widget) {
      const inputType = input.type
      if (typeof inputType !== 'string' || !(inputType in ComfyWidgets)) return
      widget = { name: input.name, [GET_CONFIG]: () => [inputType, {}] }
    } else {
      widget = input.widget
    }

    const config = widget[GET_CONFIG]?.()
    if (!config) return

    const { type } = getWidgetType(config)
    if (recreating || this.outputs[0].type !== type)
      this._clearWidgetRestoration()
    this.outputs[0].type = type
    this.outputs[0].name = type
    this.outputs[0].widget = widget

    this._createWidget(
      widget[CONFIG] ?? config,
      theirNode,
      widget.name,
      recreating,
    )
  }

  private _createWidget(
    inputData: InputSpec,
    node: LGraphNode,
    widgetName: string,
    recreating: boolean,
  ) {
    let type = inputData[0]

    if (type instanceof Array) {
      type = 'COMBO'
    }

    const [oldWidth, oldHeight] = this.size
    let widget: IBaseWidget

    try {
      if (
        type === 'COMBO' &&
        assetService.shouldUseWidgetAssetPicker(node.comfyClass, widgetName)
      ) {
        widget = this._createAssetWidget(node, widgetName, inputData)
        const theirWidget = node.widgets?.find((w) => w.name === widgetName)
        if (theirWidget) widget.value = theirWidget.value
        this._restoreSavedValue(widget)
        this._finalizeWidget(widget, oldWidth, oldHeight, recreating)
        return
      }

      if (isValidWidgetType(type)) {
        widget = ComfyWidgets[type](this, 'value', inputData, useApp()).widget
      } else {
        widget = this.addCustomWidget({
          type: type.toLowerCase(),
          name: 'value',
          value: null,
          callback: () => {},
          options: {},
          y: 0,
        })
      }

      if (node.widgets) {
        const theirWidget = node.widgets.find((w) => w.name === widgetName)
        if (theirWidget) {
          widget.value = theirWidget.value
        }
      }
      this._restoreSavedValue(widget)

      if (
        !inputData[1]?.control_after_generate &&
        (widget.type === 'number' || widget.type === 'combo')
      ) {
        addValueControlWidgets(this, widget, 'fixed', undefined, inputData)
        if (this.widgets?.[1]) widget.linkedWidgets = [this.widgets[1]]
      }
      for (const [index, control] of this.widgets?.slice(1).entries() ?? [])
        this._restoreSavedValue(control, index + 1)

      const controlValues = this.controlValues
      if (
        this.widgets &&
        this.lastType === this.widgets[0]?.type &&
        controlValues?.length === this.widgets.length - 1
      ) {
        for (let i = 0; i < controlValues.length; i++) {
          this.widgets[i + 1].value = controlValues[i]
        }
      }

      this._finalizeWidget(widget, oldWidth, oldHeight, recreating)
    } finally {
      this._clearWidgetRestoration()
    }
  }

  private _restoreSavedValue(widget: IBaseWidget, positionalIndex = 0) {
    if (!this.graph) return
    const restored = useWidgetValueStore().getRestoredWidgetValue(
      this.graph.rootGraph.id,
      this.id,
      widget,
      positionalIndex,
    )
    if (restored) widget.value = restored.value
  }

  private _createAssetWidget(
    targetNode: LGraphNode,
    targetInputName: string,
    inputData: InputSpec,
  ): IBaseWidget {
    const defaultValue = inputData[1]?.default as string | undefined
    return createAssetWidget({
      node: this,
      widgetName: 'value',
      nodeTypeForBrowser: targetNode.comfyClass ?? '',
      inputNameForBrowser: targetInputName,
      defaultValue,
    })
  }

  private _finalizeWidget(
    widget: IBaseWidget,
    oldWidth: number,
    oldHeight: number,
    recreating: boolean,
  ) {
    widget.callback = useChainCallback(widget.callback, () => {
      this.applyToGraph()
    })

    this.setSize([
      Math.max(this.size[0], oldWidth),
      Math.max(this.size[1], oldHeight),
    ])

    if (!recreating) {
      const sz = this.computeSize()
      this.size = [Math.max(this.size[0], sz[0]), Math.max(this.size[1], sz[1])]

      requestAnimationFrame(() => {
        this.onResize?.(this.size)
      })
    }
  }

  recreateWidget() {
    const values = this.widgets?.map((w) => w.value)
    this._removeWidgets()
    this._onFirstConnection(!!values?.length)
    if (values?.length && this.widgets) {
      for (let i = 0; i < this.widgets.length; i++)
        this.widgets[i].value = values[i]
    }
    return this.widgets?.[0]
  }

  private _mergeWidgetConfig() {
    // Merge widget configs if the node has multiple outputs
    const output = this.outputs[0]
    const links = this.graph ? outputLinks(this.graph, this.id, 0) : []

    const hasConfig = !!output.widget?.[CONFIG]
    if (hasConfig) {
      delete output.widget?.[CONFIG]
    }

    if (links.length < 2 && hasConfig) {
      // Copy the widget options from the source
      if (links.length) {
        this.recreateWidget()
      }

      return
    }
    const config1 = output.widget?.[GET_CONFIG]?.()
    if (!config1) return
    const isNumber = config1[0] === 'INT' || config1[0] === 'FLOAT'
    if (!isNumber || !this.graph) return

    for (const link of links) {
      const theirNode = this.graph.getNodeById(link.target_id)
      if (!theirNode) continue
      const theirInput = theirNode.inputs[link.target_slot]

      // Call is valid connection so it can merge the configs when validating
      this._isValidConnection(theirInput, hasConfig)
    }
  }

  private _isValidConnection(input: INodeInputSlot, forceUpdate?: boolean) {
    // Only allow connections where the configs match
    const output = this.outputs[0]
    const config2 = input.widget?.[GET_CONFIG]?.()
    if (!config2) return false

    return !!mergeIfValid(output, config2, forceUpdate, () =>
      this.recreateWidget(),
    )
  }

  private _removeWidgets() {
    if (this.widgets) {
      // Allow widgets to cleanup
      for (const w of this.widgets) {
        if (w.onRemove) {
          w.onRemove()
        }
      }

      // Temporarily store the current values in case the node is being recreated
      this.controlValues = []
      this.lastType = this.widgets[0]?.type
      for (let i = 1; i < this.widgets.length; i++) {
        this.controlValues.push(this.widgets[i].value)
      }
      setTimeout(() => {
        delete this.lastType
        delete this.controlValues
      }, 15)
      this.widgets.length = 0
    }
  }

  onLastDisconnect() {
    this._clearWidgetRestoration()
    // We can't remove + re-add the output here as if you drag a link over the same link
    // it removes, then re-adds, causing it to break
    this.outputs[0].type = '*'
    this.outputs[0].name = 'connect to widget input'
    delete this.outputs[0].widget

    this._removeWidgets()
  }
}

export function getWidgetConfig(
  slot: Pick<INodeInputSlot | INodeOutputSlot, 'widget'>,
): InputSpec {
  return slot.widget?.[CONFIG] ?? slot.widget?.[GET_CONFIG]?.() ?? ['*', {}]
}

function getConfig(this: LGraphNode, widgetName: string) {
  const nodeData = nodeDefinition(this)
  return (
    nodeData?.input?.required?.[widgetName] ??
    nodeData?.input?.optional?.[widgetName]
  )
}

/**
 * Convert a widget to an input slot.
 * @deprecated Widget to socket conversion is no longer necessary, as they co-exist now.
 * @param node The node to convert the widget to an input slot for.
 * @param widget The widget to convert to an input slot.
 * @returns The input slot that was converted from the widget or undefined if the widget is not found.
 */
export function convertToInput(
  node: LGraphNode,
  widget: IBaseWidget,
): INodeInputSlot | undefined {
  console.warn(
    'Please remove call to convertToInput. Widget to socket conversion is no longer necessary, as they co-exist now.',
  )
  return node.inputs.find((slot) => slot.widget?.name === widget.name)
}

function getWidgetType(config: InputSpec) {
  // Special handling for COMBO so we restrict links based on the entries
  let type = config[0]
  if (type instanceof Array) {
    type = 'COMBO'
  }
  return { type }
}

export function setWidgetConfig(slot: INodeInputSlot, config?: InputSpec) {
  if (!slot.widget) return
  if (config) {
    slot.widget[GET_CONFIG] = () => config
  } else {
    delete slot.widget
  }

  if (!(slot instanceof NodeSlot)) return
  const { node } = slot
  if (!node.graph) return
  const link = node.getInputLink(node.inputs.indexOf(slot))
  if (!link) return
  const originNode = node.graph.getNodeById(link.origin_id)
  if (!originNode || !isPrimitiveNode(originNode)) return
  if (config) {
    originNode.recreateWidget()
  } else if (!useApp().configuringGraph) {
    originNode.disconnectOutput(0)
    originNode.onLastDisconnect()
  }
}

export function mergeIfValid(
  output: Pick<INodeOutputSlot | INodeInputSlot, 'widget'>,
  config2: InputSpec,
  forceUpdate?: boolean,
  recreateWidget?: () => IBaseWidget | undefined | void,
  config1?: InputSpec,
): { customConfig: InputSpec[1] } {
  if (!config1) {
    config1 = getWidgetConfig(output)
  }

  const customSpec = mergeInputSpec(config1, config2)

  if (customSpec || forceUpdate) {
    if (customSpec) {
      if (output.widget) output.widget[CONFIG] = customSpec
    }

    const widget = recreateWidget?.()
    // When deleting a node this can be null
    if (widget) {
      const { min, max } = widget.options
      if (typeof widget.value === 'number') {
        if (min != null && widget.value < min) widget.value = min
        if (max != null && widget.value > max) widget.value = max
      }
      widget.callback?.(widget.value)
    }
  }

  return { customConfig: customSpec?.[1] ?? {} }
}

export const widgetInputsExtension: ComfyExtension = {
  name: 'Comfy.WidgetInputs',
  async beforeRegisterNodeDef(
    nodeType: typeof LGraphNode,
    _nodeData: ComfyNodeDef,
  ) {
    nodeType.prototype.convertWidgetToInput = function (this: LGraphNode) {
      console.warn(
        'Please remove call to convertWidgetToInput. Widget to socket conversion is no longer necessary, as they co-exist now.',
      )
      return false
    }

    nodeType.prototype.onGraphConfigured = useChainCallback(
      nodeType.prototype.onGraphConfigured,
      function (this: LGraphNode) {
        this.widgets ??= []

        for (const input of this.inputs) {
          if (input.widget) {
            const name = input.widget.name
            if (!input.widget[GET_CONFIG]) {
              input.widget[GET_CONFIG] = () => getConfig.call(this, name)
            }

            const w = this.widgets.find((w) => w.name === name)
            if (!w) {
              // A connected unnamed dynamic socket can carry an empty widget
              // marker without a widget. Keep its cable as an ordinary input.
              const slot = this.inputs.indexOf(input)
              if (
                name === '' &&
                input.name === '' &&
                this.isInputConnected(slot)
              ) {
                input.widget = undefined
                continue
              }
              this.removeInput(slot)
            }
          }
        }
      },
    )

    nodeType.prototype.onConfigure = useChainCallback(
      nodeType.prototype.onConfigure,
      function (this: LGraphNode) {
        if (!useApp().configuringGraph) {
          // On copy + paste of nodes, ensure that widget configs are set up
          for (const input of this.inputs) {
            if (input.widget && !input.widget[GET_CONFIG]) {
              const name = input.widget.name
              input.widget[GET_CONFIG] = () => getConfig.call(this, name)
            }
          }
        }
      },
    )

    // Double click a widget input to automatically attach a primitive
    const origOnInputDblClick = nodeType.prototype.onInputDblClick
    nodeType.prototype.onInputDblClick = function (
      this: LGraphNode,
      ...[slot, ...args]: Parameters<NonNullable<typeof origOnInputDblClick>>
    ) {
      const r = origOnInputDblClick?.apply(this, [slot, ...args])

      const input = this.inputs[slot]
      if (!canDriveFromPrimitive(input)) return r
      if (!input.widget) {
        // Not a widget input or already handled input
        if (typeof input.type !== 'string' || !(input.type in ComfyWidgets)) {
          return r //also Not a ComfyWidgets input or combo (do nothing)
        }
      }

      // Create a primitive node
      const graph = useApp().canvas.graph
      const node = LiteGraph.createNode('PrimitiveNode', undefined, {
        targetGraph: graph ?? undefined,
      })
      if (!node || !graph) return r

      graph.add(node)

      // Calculate a position that won't directly overlap another node
      const pos: [number, number] = [
        this.pos[0] - node.size[0] - 30,
        this.pos[1],
      ]
      while (graph.getNodeOnPos(pos[0], pos[1], graph.nodes))
        pos[1] += LiteGraph.NODE_TITLE_HEIGHT

      node.pos = pos
      node.connect(0, this, slot)
      node.title = input.name

      return r
    }
  },
  registerCustomNodes() {
    LiteGraph.registerNodeType(
      FrontendOnlyNodeType.PrimitiveNode,
      Object.assign(PrimitiveNode, {
        title: 'Primitive',
      }),
    )
    PrimitiveNode.category = 'utilities/primitive'
  },
}
