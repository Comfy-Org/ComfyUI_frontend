import type {
  BaseLGraph,
  LGraph,
  SubgraphId,
  LGraphCanvas,
  ResolvedConnection,
  GraphOrSubgraph,
  Subgraph,
  SubgraphInput
} from '@comfyorg/graph-model/entityRegistry'
import { combineAbortSignals } from '@comfyorg/api-client/abortSignal'
import { once, uniqBy } from 'es-toolkit'
import cloneDeep from 'es-toolkit/compat/cloneDeep'

import type { LGraphButton } from '@/lib/litegraph/src/LGraphButton'

import { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { DrawTitleBoxOptions } from '@/lib/litegraph/src/LGraphNode'
import { LLink } from '@/lib/litegraph/src/LLink'

import { NullGraphError } from '@/lib/litegraph/src/infrastructure/NullGraphError'
import { RecursionError } from '@/lib/litegraph/src/infrastructure/RecursionError'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import type {
  ISubgraphInput,
  INodeInputSlot
} from '@comfyorg/graph-model/slots'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { NodeInputSlot } from '@/lib/litegraph/src/node/NodeInputSlot'
import { NodeOutputSlot } from '@/lib/litegraph/src/node/NodeOutputSlot'
import { UNASSIGNED_NODE_ID, toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId, SerializedNodeId } from '@comfyorg/graph-model/nodeId'

import type {
  ExportedSubgraphInstance,
  ISerialisedNode
} from '@comfyorg/graph-model/serialisation'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import type {
  IBaseWidget,
  IWidgetLocator,
  TWidgetValue
} from '@comfyorg/graph-model/widgets'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import { isNodeBindable } from '@/lib/litegraph/src/utils/type'
import {
  deriveWidgetRenderState,
  widgetRenderer
} from '@/lib/litegraph/src/utils/widget'
import { toConcreteWidget } from '@/lib/litegraph/src/widgets/widgetMap'
import type { WidgetTypeMap } from '@/lib/litegraph/src/widgets/widgetMap'
import { resolveConcretePromotedWidget } from '@/core/graph/subgraph/resolveConcretePromotedWidget'
import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import { parsePreviewExposures } from '@/core/schemas/previewExposureSchema'
import { previewSourceName } from '@/core/graph/subgraph/preview/mediaPreviewName'
import { parseProxyWidgetErrorQuarantine } from '@/core/schemas/proxyWidgetQuarantineSchema'
import {
  getPreviewExposureHostLocator,
  tryGetPreviewExposureHostLocator,
  usePreviewExposureStore
} from '@/stores/previewExposureStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { deriveWidgetVisibility } from '@/types/widgetVisibility'
import type { WidgetVisibilityComponent } from '@/types/widgetVisibility'

import { ExecutableNodeDTO } from './ExecutableNodeDTO'
import { hostInputOf } from './hostInput'
import {
  followSubgraphInputOrder,
  followSubgraphOutputOrder
} from './hostSlotOrder'
import type { ExecutableLGraphNode, ExecutionId } from './ExecutableNodeDTO'
import { createPromotedWidgetStoreProjection } from './promotedWidgetStoreProjection'
import { registerSubgraphNodeLifetime } from './subgraphNodeLifetime'

import { createBitmapCache } from './svgBitmapCache'

const getWorkflowBitmapCache = once((requestRedraw: () => void) => {
  const workflowSvg = new Image()
  workflowSvg.src =
    "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16' width='16' height='16'%3E%3Csvg xmlns='http://www.w3.org/2000/svg' fill='none' viewBox='0 0 16 16'%3E%3Cpath stroke='white' stroke-linecap='round' stroke-width='1.3' d='M9.18613 3.09999H6.81377M9.18613 12.9H7.55288c-3.08678 0-5.35171-2.99581-4.60305-6.08843l.3054-1.26158M14.7486 2.1721l-.5931 2.45c-.132.54533-.6065.92789-1.1508.92789h-2.2993c-.77173 0-1.33797-.74895-1.1508-1.5221l.5931-2.45c.132-.54533.6065-.9279 1.1508-.9279h2.2993c.7717 0 1.3379.74896 1.1508 1.52211Zm-8.3033 0-.59309 2.45c-.13201.54533-.60646.92789-1.15076.92789H2.4021c-.7717 0-1.33793-.74895-1.15077-1.5221l.59309-2.45c.13201-.54533.60647-.9279 1.15077-.9279h2.29935c.77169 0 1.33792.74896 1.15076 1.52211Zm8.3033 9.8-.5931 2.45c-.132.5453-.6065.9279-1.1508.9279h-2.2993c-.77173 0-1.33797-.749-1.1508-1.5221l.5931-2.45c.132-.5453.6065-.9279 1.1508-.9279h2.2993c.7717 0 1.3379.7489 1.1508 1.5221Z'/%3E%3C/svg%3E %3C/svg%3E"
  workflowSvg.addEventListener('load', requestRedraw, { once: true })
  return createBitmapCache(workflowSvg, 32)
})

export class SubgraphNode extends LGraphNode implements BaseLGraph {
  override get inputs(): (INodeInputSlot & Partial<ISubgraphInput>)[] {
    return super.inputs
  }

  override set inputs(value: (INodeInputSlot & Partial<ISubgraphInput>)[]) {
    super.inputs = value
  }

  override get type(): SubgraphId {
    return super.type
  }

  override set type(value: string) {
    super.type = value
  }

  override readonly isVirtualNode = true as const
  override graph: GraphOrSubgraph | null

  get rootGraph(): LGraph {
    if (!this.graph)
      throw new NullGraphError(`SubgraphNode ${this.id} has no graph`)
    return this.graph.rootGraph
  }

  get isDetached(): boolean {
    return !this.graph
  }

  override get displayType(): string {
    return 'Subgraph node'
  }

  override isSubgraphNode(): this is SubgraphNode {
    return true
  }

  declare widgets: IBaseWidget[]

  /** Widgets added programmatically (e.g. addDOMWidget) outside the promotion system. */
  private readonly _extraWidgets: IBaseWidget[] = []

  /**
   * Retained as a no-op for extension compatibility: promoted host widgets are
   * now store-backed and addressed by widgetId, so there is no view cache to
   * invalidate.
   */
  invalidatePromotedViews(): void {}

  /**
   * Saved Hide names (`properties.hiddenInputs`) read by `configure`, waiting
   * for the host widgets to register. A clone configures before it has an id
   * and registers its widgets in `onAdded`, so the names are applied there.
   */
  private readonly _pendingHiddenInputNames = new Set<string>()
  private _hasPendingHiddenInputs = false

  private _hostWidgetVisibility(
    name: string
  ): WidgetVisibilityComponent | undefined {
    const input = this.inputs.find((candidate) => candidate.name === name)
    if (!input?.widgetId) return undefined
    return useWidgetValueStore().getWidgetVisibility(input.widgetId)
  }

  /**
   * Whether the user hid this promoted input on this instance. The state is
   * `suppression.byUser` on the host widget, so every surface that resolves
   * visibility through the widget store already honors it.
   */
  isInputHidden(name: string): boolean {
    return this._hostWidgetVisibility(name)?.suppression.byUser === true
  }

  hideInput(name: string): void {
    this._setInputHidden(name, true)
  }

  showInput(name: string): void {
    this._setInputHidden(name, false)
  }

  private _setInputHidden(name: string, hidden: boolean): void {
    const input = this.inputs.find((candidate) => candidate.name === name)
    const visibility = this._hostWidgetVisibility(name)
    if (!input || !visibility) return
    if ((visibility.suppression.byUser === true) === hidden) return
    visibility.suppression.byUser = hidden
    this._syncHostWidgetHide(input)
    this.setDirtyCanvas(true, true)
  }

  private _clearInputHide(input: INodeInputSlot): void {
    if (!input.widgetId) return
    const visibility = useWidgetValueStore().getWidgetVisibility(input.widgetId)
    if (!visibility?.suppression.byUser) return
    visibility.suppression.byUser = false
    this._syncHostWidgetHide(input)
  }

  /**
   * A DOM host widget (promoted multiline text) keeps its own visibility
   * component instead of reading the store entry; mirror the Hide onto it so
   * the legacy canvas and the DOM overlay agree.
   */
  private _syncHostWidgetHide(input: INodeInputSlot): void {
    const hostVisibility = input._widget?.visibility
    if (!hostVisibility || !input.widgetId) return
    const visibility = useWidgetValueStore().getWidgetVisibility(input.widgetId)
    if (!visibility || hostVisibility === visibility) return
    hostVisibility.suppression.byUser = visibility.suppression.byUser === true
  }

  private _parseHiddenInputNames(property: unknown): Set<string> {
    if (!Array.isArray(property)) return new Set()
    return new Set(
      property.filter((name): name is string => typeof name === 'string')
    )
  }

  /**
   * Applies the names read by `configure` once the host widgets are
   * registered. Only promoted widget inputs can be hidden; any other name is
   * dropped here, which is the same filter `serialize` writes with.
   */
  private _applyPendingHiddenInputs(): void {
    if (!this._hasPendingHiddenInputs || this.id === UNASSIGNED_NODE_ID) return
    for (const input of this.inputs) {
      if (!input.widgetId) continue
      this._setInputHidden(
        input.name,
        this._pendingHiddenInputNames.has(input.name)
      )
    }
    this._pendingHiddenInputNames.clear()
    this._hasPendingHiddenInputs = false
  }

  override setProperty(name: string, value: TWidgetValue): void {
    if (name !== 'hiddenInputs') return super.setProperty(name, value)
    const next = this._parseHiddenInputNames(value)
    for (const input of this.inputs) {
      if (input.widgetId) this._setInputHidden(input.name, next.has(input.name))
    }
    delete this.properties.hiddenInputs
  }

  private _eventAbortController: AbortController

  constructor(
    graph: GraphOrSubgraph,
    readonly subgraph: Subgraph,
    instanceData: ExportedSubgraphInstance,
    eventAbortController = new AbortController()
  ) {
    super(subgraph.name, subgraph.id)
    this._eventAbortController = eventAbortController
    registerSubgraphNodeLifetime(this, eventAbortController)
    this.graph = graph

    Object.defineProperty(this, 'widgets', {
      get: () => {
        const widgets = this.inputs.flatMap((input) => {
          const widget =
            this._projectPromotedWidget(input) ??
            this._extraWidgets.find((w) => w.name === input.widget?.name)
          return widget ? [widget] : []
        })
        return [
          ...widgets,
          ...this._extraWidgets.filter((widget) => !widgets.includes(widget))
        ]
      },
      set: () => {
        if (import.meta.env.DEV)
          console.warn(
            'Cannot manually set widgets on SubgraphNode; use the promotion system.'
          )
      },
      configurable: true,
      enumerable: true
    })

    const subgraphEvents = this.subgraph.events
    const { signal } = this._eventAbortController

    subgraphEvents.addEventListener(
      'input-added',
      (e) => {
        const subgraphInput = e.detail.input
        const { name, type } = subgraphInput
        const existingInput = this.inputs.find(
          (input) =>
            input._subgraphSlot === subgraphInput ||
            (input._subgraphSlot && input._subgraphSlot.id === subgraphInput.id)
        )
        if (existingInput) {
          this._addSubgraphInputListeners(subgraphInput, existingInput)
          const linkId = subgraphInput.linkIds[0]

          const link = this.subgraph.getLink(linkId)
          if (!link) return

          const { inputNode, input } = link.resolve(subgraph)
          if (!inputNode || !input) return
          if (this.bindDynamicInput(existingInput, inputNode, input)) return

          const widget = inputNode.getWidgetFromSlot(input)
          if (widget)
            this._setWidget(subgraphInput, existingInput, widget, input.widget)
          return
        }
        const input = this.addInput(name, type, {
          _subgraphSlot: subgraphInput
        })
        this.invalidatePromotedViews()

        this._addSubgraphInputListeners(subgraphInput, input)
      },
      { signal }
    )

    subgraphEvents.addEventListener(
      'removing-input',
      (e) => {
        const input = hostInputOf(this, e.detail.input)
        const widget = input?._widget ?? e.detail.input._widget
        const id = input?.widgetId
        if (input) {
          this._clearInputHide(input)
          input._listenerController?.abort()
          this.unbindDynamicInput(input)
        }
        this.removeInput(input ? this.inputs.indexOf(input) : e.detail.index)
        if (input) this._demoteInputWidget(input, widget, id)
        else if (widget) this.ensureWidgetRemoved(widget)
        this.invalidatePromotedViews()
        this.setDirtyCanvas(true, true)
      },
      { signal }
    )

    subgraphEvents.addEventListener(
      'output-added',
      (e) => {
        const { name, type } = e.detail.output
        this.addOutput(name, type)
      },
      { signal }
    )

    subgraphEvents.addEventListener(
      'removing-output',
      (e) => {
        this.removeOutput(e.detail.index)
        this.setDirtyCanvas(true, true)
      },
      { signal }
    )

    subgraphEvents.addEventListener(
      'inputs-reordered',
      () => {
        if (!followSubgraphInputOrder(this)) return
        this.invalidatePromotedViews()
        orderHostWidgetsByInputs(this)
        this.setDirtyCanvas(true, true)
      },
      { signal }
    )

    subgraphEvents.addEventListener(
      'outputs-reordered',
      (e) => {
        followSubgraphOutputOrder(this, e.detail.oldOrder, e.detail.newOrder)
        this.setDirtyCanvas(true, true)
      },
      { signal }
    )

    subgraphEvents.addEventListener(
      'renaming-input',
      (e) => {
        const { oldName, newName } = e.detail
        const input = hostInputOf(this, e.detail.input)
        if (!input) {
          console.error('Subgraph input not found')
          return
        }

        const previousLabel = input.label ?? input.name
        if (previousLabel === oldName) input.label = newName
        if (input.widgetId) {
          const store = useWidgetValueStore()
          const widgetLabel =
            store.getWidget(input.widgetId)?.label ?? previousLabel
          if (widgetLabel === oldName) store.setLabel(input.widgetId, newName)
        }
        this.invalidatePromotedViews()
        this.graph?.trigger('node:slot-label:changed', {
          nodeId: this.id,
          slotType: NodeSlotType.INPUT
        })
      },
      { signal }
    )

    subgraphEvents.addEventListener(
      'renaming-output',
      (e) => {
        const { index, newName } = e.detail
        const output = this.outputs.at(index)
        if (!output) {
          console.error('Subgraph output not found')
          return
        }

        output.label = newName
        this.graph?.trigger('node:slot-label:changed', {
          nodeId: this.id,
          slotType: NodeSlotType.OUTPUT
        })
      },
      { signal }
    )

    this.configure(instanceData)

    this.addTitleButton({
      name: 'enter_subgraph',
      text: '\uE93B',
      yOffset: 0,
      xOffset: -10,
      fontSize: 16
    })
  }

  override onTitleButtonClick(
    button: LGraphButton,
    canvas: LGraphCanvas
  ): void {
    if (button.name === 'enter_subgraph') {
      canvas.openSubgraph(this.subgraph, this)
    } else {
      super.onTitleButtonClick(button, canvas)
    }
  }

  private _projectPromotedWidget(
    input: INodeInputSlot
  ): IBaseWidget | undefined {
    if (input._widget) return input._widget

    const id = input.widgetId
    if (!id) return

    input._widget = createPromotedWidgetStoreProjection(input, id)
    return input._widget
  }

  private _addSubgraphInputListeners(
    subgraphInput: SubgraphInput,
    input: INodeInputSlot & Partial<ISubgraphInput>
  ) {
    input._subgraphSlot = subgraphInput

    if (
      input._listenerController &&
      typeof input._listenerController.abort === 'function'
    ) {
      input._listenerController.abort()
    }
    input._listenerController = new AbortController()
    const signal = combineAbortSignals([
      input._listenerController.signal,
      this._eventAbortController.signal
    ])

    subgraphInput.events.addEventListener(
      'input-connected',
      (e) => {
        input.shape = this.getSlotShape(subgraphInput, e.detail.input)
        const rewired = input._pendingDemotionToken !== undefined
        input._pendingDemotionToken = undefined
        // A Hide belongs to the widget the user saw. Rewiring the slot to
        // another interior widget clears it now, not in the demotion microtask.
        this._clearInputHide(input)
        if (!e.detail.node) return
        if (this.bindDynamicInput(input, e.detail.node, e.detail.input)) return
        if (rewired) this.unbindDynamicInput(input)
        if (!e.detail.widget) return

        this._setWidget(
          subgraphInput,
          input,
          e.detail.widget,
          e.detail.input.widget
        )
      },
      { signal }
    )

    subgraphInput.events.addEventListener(
      'input-disconnected',
      () => {
        this.invalidatePromotedViews()
        input.shape = this.getSlotShape(subgraphInput)

        const connectedWidgets = subgraphInput.getConnectedWidgets()
        if (connectedWidgets.length > 0) {
          this._clearInputHide(input)
          this._resolveInputWidget(subgraphInput, input)
          this.invalidatePromotedViews()
          return
        }
        const widget = input._widget
        const id = input.widgetId
        if (this._bindsRemainingLink(subgraphInput, input)) {
          if (widget) this._demoteInputWidget(input, widget, id)
          return
        }

        const token = Symbol()
        input._pendingDemotionToken = token
        queueMicrotask(() => {
          if (signal.aborted || input._pendingDemotionToken !== token) return
          input._pendingDemotionToken = undefined
          this.unbindDynamicInput(input)
          this._demoteInputWidget(input, widget, id)
        })
      },
      { signal }
    )
  }

  private _demoteInputWidget(
    input: INodeInputSlot,
    widget: IBaseWidget | undefined,
    id: WidgetId | undefined
  ): void {
    if (widget) this.ensureWidgetRemoved(widget)
    const store = useWidgetValueStore()
    if (id && !this.inputs.some((i) => i.widgetId === id)) {
      store.deleteWidget(id)
    }
    if (id && !this.inputs.some((i) => i !== input && i.widgetId === id))
      store.removeNodeWidgetOrder(id)

    this._clearInputHide(input)
    input.pos = undefined
    input.widget = undefined
    input.widgetId = undefined
    input._widget = undefined
    this.invalidatePromotedViews()
  }

  private _rebindInputSubgraphSlots(): void {
    this.invalidatePromotedViews()

    const subgraphSlots = [...this.subgraph.inputNode.slots]
    const slotsBySignature = new Map<string, SubgraphInput[]>()
    const slotsByName = new Map<string, SubgraphInput[]>()

    for (const slot of subgraphSlots) {
      const signature = `${slot.name}:${slot.type}`
      const signatureSlots = slotsBySignature.get(signature)
      if (signatureSlots) {
        signatureSlots.push(slot)
      } else {
        slotsBySignature.set(signature, [slot])
      }

      const nameSlots = slotsByName.get(slot.name)
      if (nameSlots) {
        nameSlots.push(slot)
      } else {
        slotsByName.set(slot.name, [slot])
      }
    }

    const assignedSlotIds = new Set<string>()
    const takeUnassignedSlot = (
      slots: SubgraphInput[] | undefined
    ): SubgraphInput | undefined => {
      if (!slots) return undefined
      return slots.find((slot) => !assignedSlotIds.has(slot.id))
    }

    for (const input of this.inputs) {
      const existingSlot = input._subgraphSlot
      if (
        existingSlot &&
        this.subgraph.inputNode.slots.some((slot) => slot === existingSlot)
      ) {
        assignedSlotIds.add(existingSlot.id)
        continue
      }

      const signature = `${input.name}:${String(input.type)}`
      const matchedSlot =
        takeUnassignedSlot(slotsBySignature.get(signature)) ??
        takeUnassignedSlot(slotsByName.get(input.name))

      if (matchedSlot) {
        input._subgraphSlot = matchedSlot
        assignedSlotIds.add(matchedSlot.id)
      } else {
        delete input._subgraphSlot
      }
    }
  }

  override configure(info: ExportedSubgraphInstance): void {
    for (const input of this.inputs) {
      this._clearPromotedWidget(input)
      if (
        input._listenerController &&
        typeof input._listenerController.abort === 'function'
      ) {
        input._listenerController.abort()
      }
    }

    this.inputs.length = 0
    this.inputs.push(
      ...this.subgraph.inputNode.slots.map((slot) =>
        Object.assign(
          new NodeInputSlot(
            {
              name: slot.name,
              localized_name: slot.localized_name,
              label: slot.label,
              shape: this.getSlotShape(slot),
              type: slot.type,
              link: null
            },
            this
          ),
          {
            _subgraphSlot: slot
          }
        )
      )
    )
    this.invalidatePromotedViews()

    this.outputs.length = 0
    this.outputs.push(
      ...this.subgraph.outputNode.slots.map(
        (slot) =>
          new NodeOutputSlot(
            {
              name: slot.name,
              localized_name: slot.localized_name,
              label: slot.label,
              type: slot.type,
              links: null
            },
            this
          )
      )
    )

    this._pendingHiddenInputNames.clear()
    for (const name of this._parseHiddenInputNames(
      info.properties?.hiddenInputs
    ))
      this._pendingHiddenInputNames.add(name)
    this._hasPendingHiddenInputs = true
    super.configure(info)
    delete this.properties.hiddenInputs
    this._applyPendingHiddenInputs()
    if (!info.widgets_values_named || !LiteGraph.namedValuesRestore)
      this._applyPromotedWidgetValues(info.widgets_values)
  }

  private _applyPromotedWidgetValues(
    widgetValues: ExportedSubgraphInstance['widgets_values']
  ): void {
    const quarantineValuesByInputName = this._readQuarantineHostValuesByName()

    for (const [
      valueIndex,
      { input }
    ] of this._serializedInputWidgets().entries()) {
      if (!input.widgetId) continue
      const value = quarantineValuesByInputName.has(input.name)
        ? quarantineValuesByInputName.get(input.name)
        : widgetValues?.[valueIndex]
      if (value !== undefined) {
        useWidgetValueStore().restoreValue(input.widgetId, value)
      }
    }
  }

  private _serializedInputWidgets(): {
    input: INodeInputSlot
    value: unknown
  }[] {
    return this.inputs.flatMap((input) => {
      if (input.widgetId)
        return [
          {
            input,
            value: useWidgetValueStore().getWidget(input.widgetId)?.value
          }
        ]
      const owned = this._extraWidgets.find(
        (widget) => widget.name === input.widget?.name
      )
      return owned && owned.serialize !== false
        ? [{ input, value: owned.value }]
        : []
    })
  }

  private _readQuarantineHostValuesByName(): Map<string, TWidgetValue> {
    return new Map(
      [
        ...parseProxyWidgetErrorQuarantine(
          this.properties.proxyWidgetErrorQuarantine
        )
      ]
        .reverse()
        .flatMap(({ originalEntry: [sourceNodeId, name], hostValue }) =>
          sourceNodeId === '-1' && hostValue !== undefined
            ? [[name, hostValue] as const]
            : []
        )
    )
  }

  override _internalConfigureAfterSlots() {
    this._rebindInputSubgraphSlots()

    const groupNames = this.inputs.flatMap((input) =>
      input._subgraphSlot ? [`${input.name}.`] : []
    )
    this.inputs = this.inputs.filter(
      (input) =>
        input._subgraphSlot ||
        groupNames.some((groupName) => input.name.startsWith(groupName))
    )
    this.invalidatePromotedViews()

    this._hydratePreviewExposures()

    for (const input of this.inputs) {
      const subgraphInput = input._subgraphSlot
      if (!subgraphInput) continue

      this._addSubgraphInputListeners(subgraphInput, input)
      this._resolveInputWidget(subgraphInput, input)
    }
  }

  private _hydratePreviewExposures() {
    const store = usePreviewExposureStore()
    const rootGraphId = this.rootGraph.id
    const rawProperty = this.properties.previewExposures
    const hasExplicitProperty = Array.isArray(rawProperty)
    const fromProperty = uniqBy(
      parsePreviewExposures(rawProperty).map((exposure) => ({
        ...exposure,
        sourcePreviewName: previewSourceName(
          this.subgraph.getNodeById(exposure.sourceNodeId) ?? undefined,
          exposure.sourcePreviewName
        )
      })),
      ({ sourceNodeId, sourcePreviewName }) =>
        `${sourceNodeId}:${sourcePreviewName}`
    )
    if (fromProperty.length || hasExplicitProperty) {
      const hostLocator = tryGetPreviewExposureHostLocator(this)
      if (hostLocator)
        store.setExposures(rootGraphId, hostLocator, fromProperty)
      return
    }
    const legacyKey = createNodeLocatorId(null, this.id)
    const legacy = store.getExposures(rootGraphId, legacyKey)
    if (!legacy.length) return
    const hostLocator = getPreviewExposureHostLocator(this)
    if (!hostLocator) return
    store.setExposures(rootGraphId, hostLocator, [...legacy])
    if (legacyKey !== hostLocator) {
      store.setExposures(rootGraphId, legacyKey, [])
    }
  }

  rebuildInputWidgetBindings(): void {
    this.invalidatePromotedViews()

    const store = useWidgetValueStore()
    const previousBindings = new Map(
      this.inputs.flatMap((input) => {
        if (!input.widgetId) return []
        const state = store.getWidget(input.widgetId)
        return state
          ? [[input, { id: input.widgetId, value: state.value }]]
          : []
      })
    )

    for (const input of this.inputs) {
      const subgraphInput = input._subgraphSlot
      if (!subgraphInput) continue
      this._resolveInputWidget(subgraphInput, input)
      const previous = previousBindings.get(input)
      if (previous && input.widgetId) {
        store.setValue(input.widgetId, previous.value)
      }
    }

    const activeIds = new Set(this.inputs.map((input) => input.widgetId))
    for (const { id } of previousBindings.values()) {
      if (!activeIds.has(id)) store.deleteWidget(id)
    }

    this.invalidatePromotedViews()
  }

  private _bindsRemainingLink(
    subgraphInput: SubgraphInput,
    input: INodeInputSlot
  ): boolean {
    return subgraphInput.linkIds.some((linkId) => {
      const { inputNode, input: target } =
        this.subgraph.getLink(linkId)?.resolve(this.subgraph) ?? {}
      return (
        !!inputNode &&
        !!target &&
        this.bindDynamicInput(input, inputNode, target)
      )
    })
  }

  private _resolveInputWidget(
    subgraphInput: SubgraphInput,
    input: INodeInputSlot
  ) {
    for (const linkId of subgraphInput.linkIds) {
      const link = this.subgraph.getLink(linkId)
      if (!link) {
        console.warn(
          `[SubgraphNode.configure] No link found for link ID ${linkId}`,
          this
        )
        continue
      }

      const { inputNode, input: targetInput } = link.resolve(this.subgraph)
      if (!inputNode) {
        console.warn('Failed to resolve inputNode', link, this)
        continue
      }

      if (!targetInput) {
        console.warn('Failed to find corresponding input', link, inputNode)
        continue
      }
      if (this.bindDynamicInput(input, inputNode, targetInput)) break

      const widget = inputNode.getWidgetFromSlot(targetInput)
      if (widget) {
        this._setWidget(subgraphInput, input, widget, targetInput.widget)
        break
      }

      // Nested promotion: the source is itself a promoted subgraph input with
      // no concrete widget. Resolve the deepest interior widget so this input
      // still receives widget state and a widgetId.
      const nested = this._resolveNestedPromotedSource(inputNode, targetInput)
      if (nested) {
        this._setWidget(subgraphInput, input, nested.widget, targetInput.widget)
        break
      }
    }
  }

  private _resolveNestedPromotedSource(
    inputNode: LGraphNode,
    targetInput: INodeInputSlot
  ): { node: LGraphNode; widget: IBaseWidget } | undefined {
    if (!inputNode.isSubgraphNode()) return undefined

    const target = resolveSubgraphInputTarget(inputNode, targetInput.name)
    if (!target) return undefined

    const resolved = resolveConcretePromotedWidget(
      inputNode,
      target.nodeId,
      target.widgetName
    )
    return resolved.status === 'resolved' ? resolved.resolved : undefined
  }

  private _setWidget(
    subgraphInput: Readonly<SubgraphInput>,
    input: INodeInputSlot,
    interiorWidget: Readonly<IBaseWidget>,
    inputWidget: IWidgetLocator | undefined
  ) {
    this.invalidatePromotedViews()

    this._clearPromotedWidget(input)

    input.widget ??= { name: subgraphInput.name }
    input.widget.name = subgraphInput.name
    if (inputWidget) Object.setPrototypeOf(input.widget, inputWidget)

    if (this.id === UNASSIGNED_NODE_ID) {
      // Registering now would key the store under a construction-time id
      // shared by every not-yet-added SubgraphNode (e.g. a clipboard clone
      // that gets discarded), letting a later unrelated instance inherit
      // this value. onAdded() performs the deferred registration once a
      // real id is assigned.
      input.widgetId = undefined
      return
    }

    const id = widgetId(this.rootGraph.id, this.id, subgraphInput.name)
    const store = useWidgetValueStore()
    const visibility = cloneDeep(
      interiorWidget.visibility ?? deriveWidgetVisibility(interiorWidget)
    )
    visibility.suppression.byConnection = false
    // A Hide on a nested host is that instance's choice; it never carries up.
    delete visibility.suppression.byUser
    const registered = store.registerWidget(
      id,
      {
        type: interiorWidget.type,
        value: interiorWidget.value,
        options: cloneDeep(interiorWidget.options),
        label: input.label ?? subgraphInput.name,
        serialize: interiorWidget.serialize,
        disabled: interiorWidget.disabled
      },
      deriveWidgetRenderState(interiorWidget, interiorWidget.widgetId),
      visibility
    )
    if (!registered) {
      input.pos = undefined
      input.widget = undefined
      input.widgetId = undefined
      input._widget = undefined
      return
    }

    input.widgetId = id
    const target = resolveSubgraphInputTarget(this, input.name)
    const resolution =
      target &&
      resolveConcretePromotedWidget(this, target.nodeId, target.widgetName)
    const sourceWidgetId =
      resolution?.status === 'resolved'
        ? resolution.resolved.widget.widgetId
        : undefined
    store.setWidgetRenderFacts(id, {
      promotion:
        resolution?.status === 'resolved' && sourceWidgetId
          ? { sourceWidgetId, nodePath: resolution.resolved.nodePath }
          : undefined
    })
    const hostWidget = this.createPromotedHostWidget(input, id, interiorWidget)
    if (hostWidget) registered.type = hostWidget.type
    input._widget = hostWidget ?? this._projectPromotedWidget(input)
    this._syncHostWidgetHide(input)
    orderHostWidgetsByInputs(this)
    store.setWidgetRenderFacts(id, {
      renderer: input._widget && widgetRenderer(input._widget)
    })
    this._setConcreteSlots()

    this.subgraph.events.dispatch('widget-promoted', {
      widget: interiorWidget,
      subgraphNode: this
    })
  }

  /**
   * App-layer hook to build a promoted DOM widget; the default falls back to the
   * store-backed projection. Litegraph core stays free of Vue/Pinia/DOM.
   */
  protected createPromotedHostWidget(
    _input: INodeInputSlot,
    _id: WidgetId,
    _sourceWidget: Readonly<IBaseWidget>
  ): IBaseWidget | undefined {
    return undefined
  }

  /** Binds an input linked to an interior dynamic input group, if it is one. */
  protected bindDynamicInput(
    _input: INodeInputSlot,
    _interiorNode: LGraphNode,
    _interiorInput: INodeInputSlot
  ): boolean {
    return false
  }

  /** Releases an input bound by {@link bindDynamicInput}, if it was. */
  protected unbindDynamicInput(_input: INodeInputSlot): boolean {
    return false
  }

  /**
   * Runs the host widget's `onRemove` (unregistering DOM widgets) and clears it.
   * Unlike {@link ensureWidgetRemoved}, dispatches no demotion event, so it is
   * safe on re-resolution.
   */
  private _clearPromotedWidget(input: INodeInputSlot): void {
    input._widget?.onRemove?.()
    input._widget = undefined
  }

  override onAdded(_graph: LGraph): void {
    const store = useWidgetValueStore()
    for (const input of this.inputs) {
      const previousId = input.widgetId
      if (!previousId) {
        // Registration deferred by _setWidget while this.id was still
        // UNASSIGNED_NODE_ID (e.g. widget resolution during construction).
        // Perform it now that a real id is assigned.
        if (input._subgraphSlot)
          this._resolveInputWidget(input._subgraphSlot, input)
        continue
      }
      const nextId = widgetId(this.rootGraph.id, this.id, input.name)
      if (nextId === previousId) continue

      const state = store.getWidget(previousId)
      if (!state) continue
      const renderState = store.getWidgetRenderState(previousId)
      const visibility = store.getWidgetVisibility(previousId)
      if (!visibility) continue
      const migratedVisibility = cloneDeep(visibility)
      migratedVisibility.suppression.byConnection = false
      const migrated = store.registerWidget(
        nextId,
        { ...state },
        { ...renderState },
        migratedVisibility
      )
      if (!migrated) continue
      store.setValue(nextId, state.value)
      store.deleteWidget(previousId)
      input.widgetId = nextId
      this._clearPromotedWidget(input)
      if (input._subgraphSlot) {
        this._resolveInputWidget(input._subgraphSlot, input)
      }
      input._widget ??= this._projectPromotedWidget(input)
    }
    this._applyPendingHiddenInputs()
  }

  /**
   * @param name The name of the input slot.
   * @param type The type of the input slot.
   * @param inputProperties Properties that are directly assigned to the created input. Default: a new, empty object.
   * @returns The new input slot.
   */
  override addInput<TInput extends Partial<ISubgraphInput>>(
    name: string,
    type: ISlotType,
    inputProperties: TInput = {} as TInput
  ): INodeInputSlot & TInput {
    return super.addInput(name, type, inputProperties)
  }

  override getSlotFromWidget(
    widget: IBaseWidget | undefined
  ): INodeInputSlot | undefined {
    if (widget?.widgetId) {
      const promotedInput = this.inputs.find(
        (input) => input.widgetId === widget.widgetId
      )
      if (promotedInput) return promotedInput
    }
    return super.getSlotFromWidget(widget)
  }

  override getWidgetFromSlot(slot: INodeInputSlot): IBaseWidget | undefined {
    if (slot._widget) return slot._widget
    return super.getWidgetFromSlot(slot)
  }

  resolvePromotedTarget(
    inputName: string
  ): { nodeId: NodeId; widgetName: string } | undefined {
    return resolveSubgraphInputTarget(this, inputName)
  }

  override getInputLink(slot: number): LLink | null {
    const innerLink = this.subgraph.outputNode.slots[slot].getLinks().at(0)
    if (!innerLink) {
      console.warn(
        `SubgraphNode.getInputLink: no inner link found for slot ${slot}`
      )
      return null
    }

    const newLink = LLink.create(innerLink)
    newLink.origin_id = toNodeId(`${this.id}:${innerLink.origin_id}`)
    newLink.origin_slot = innerLink.origin_slot

    return newLink
  }

  /**
   * @param slot The slot index
   * @returns The resolved connections, or undefined if no input node is found.
   */
  resolveSubgraphInputLinks(slot: number): ResolvedConnection[] {
    const inputSlot = this.subgraph.inputNode.slots[slot]
    const innerLinks = inputSlot.getLinks()
    if (innerLinks.length === 0) {
      console.warn(
        `[SubgraphNode.resolveSubgraphInputLinks] No inner links found for input slot [${slot}] ${inputSlot.name}`,
        this
      )
      return []
    }
    return innerLinks.map((link) => link.resolve(this.subgraph))
  }

  /**
   * @param slot The slot index
   * @returns The output node if found, otherwise undefined.
   */
  resolveSubgraphOutputLink(slot: number): ResolvedConnection | undefined {
    const outputSlot = this.subgraph.outputNode.slots[slot]
    const innerLink = outputSlot.getLinks().at(0)
    if (innerLink) {
      return innerLink.resolve(this.subgraph)
    }
    console.warn(
      `[SubgraphNode.resolveSubgraphOutputLink] No inner link found for output slot [${slot}] ${outputSlot.name}`,
      this
    )
  }

  override getInnerNodes(
    executableNodes: Map<ExecutionId, ExecutableLGraphNode>,
    subgraphNodePath: readonly SerializedNodeId[] = [],
    nodes: ExecutableLGraphNode[] = [],
    visited = new Set<SubgraphNode>()
  ): ExecutableLGraphNode[] {
    if (visited.has(this)) {
      const nodeInfo = `${this.id}${this.title ? ` (${this.title})` : ''}`
      const subgraphInfo = `'${this.subgraph.name || 'Unnamed Subgraph'}'`
      const depth = subgraphNodePath.length
      throw new RecursionError(
        `Circular reference detected at depth ${depth} in node ${nodeInfo} of subgraph ${subgraphInfo}. ` +
          `This creates an infinite loop in the subgraph hierarchy.`
      )
    }
    visited.add(this)

    const subgraphInstanceIdPath = [...subgraphNodePath, this.id]

    const parentSubgraphNode = this.rootGraph
      .resolveSubgraphIdPath(subgraphNodePath.map(toNodeId))
      .at(-1)
    const subgraphNodeDto = new ExecutableNodeDTO(
      this,
      subgraphNodePath,
      executableNodes,
      parentSubgraphNode
    )
    executableNodes.set(subgraphNodeDto.id, subgraphNodeDto)

    for (const node of this.subgraph.nodes) {
      if ('getInnerNodes' in node && node.getInnerNodes) {
        node.getInnerNodes(
          executableNodes,
          subgraphInstanceIdPath,
          nodes,
          new Set(visited)
        )
      } else {
        const aVeryRealNode = new ExecutableNodeDTO(
          node,
          subgraphInstanceIdPath,
          executableNodes,
          this
        )
        executableNodes.set(aVeryRealNode.id, aVeryRealNode)
        nodes.push(aVeryRealNode)
      }
    }
    return nodes
  }

  override addCustomWidget<TPlainWidget extends IBaseWidget>(
    customWidget: TPlainWidget
  ): TPlainWidget | WidgetTypeMap[TPlainWidget['type']] {
    const widget = toConcreteWidget(customWidget, this, false) ?? customWidget
    this._extraWidgets.push(widget)
    this._widgetSlotsDirty = true

    if (this.id !== UNASSIGNED_NODE_ID && isNodeBindable(widget)) {
      widget.setNodeId(this.id)
    }

    return widget
  }

  override removeWidget(widget: IBaseWidget): void {
    this.ensureWidgetRemoved(widget)
  }

  override ensureWidgetRemoved(widget: IBaseWidget): void {
    widget.onRemove?.()

    const index = this._extraWidgets.indexOf(widget)
    if (index !== -1) {
      this._extraWidgets.splice(index, 1)
      this._widgetSlotsDirty = true
      if (widget.widgetId) useWidgetValueStore().deleteWidget(widget.widgetId)
      return
    }

    this.subgraph.events.dispatch('widget-demoted', {
      widget,
      subgraphNode: this
    })
  }

  override onRemoved(): void {
    this._eventAbortController.abort()

    for (const input of this.inputs) {
      if (
        input._listenerController &&
        typeof input._listenerController.abort === 'function'
      ) {
        input._listenerController.abort()
      }
      this._clearPromotedWidget(input)
    }
    for (const widget of this._extraWidgets) widget.onRemove?.()
  }
  override drawTitleBox(
    ctx: CanvasRenderingContext2D,
    {
      scale,
      low_quality = false,
      title_height = LiteGraph.NODE_TITLE_HEIGHT,
      box_size = 10
    }: DrawTitleBoxOptions
  ): void {
    if (this.onDrawTitleBox) {
      this.onDrawTitleBox(ctx, title_height, this.renderingSize, scale)
      return
    }
    ctx.save()
    ctx.fillStyle = '#3b82f6'
    ctx.beginPath()
    ctx.roundRect(6, -24.5, 22, 20, 5)
    ctx.fill()
    if (!low_quality) {
      ctx.translate(25, 23)
      ctx.scale(-1.5, 1.5)
      ctx.drawImage(
        getWorkflowBitmapCache(() => this.setDirtyCanvas(true, false)).get(),
        0,
        -title_height,
        box_size,
        box_size
      )
    }
    ctx.restore()
  }

  override serialize(): ISerialisedNode {
    return this.serializeFromStoreState(this._state)
  }

  override serializeFromStoreState(state: NodeState): ISerialisedNode {
    const serialized = super.serializeFromStoreState(state)
    const serializedProperties = { ...serialized.properties }
    const rootGraphId = this.rootGraph.id
    const hostLocator = tryGetPreviewExposureHostLocator(this)

    const previewExposures = hostLocator
      ? usePreviewExposureStore().getExposures(rootGraphId, hostLocator)
      : []
    serializedProperties.previewExposures = previewExposures.map((entry) => ({
      ...entry
    }))

    const serializedInputs = this._serializedInputWidgets()
    const widgetValues = serializedInputs.map(({ value }) =>
      isWidgetValue(value) ? value : undefined
    )

    const inputNamesWithSavedValue = new Set(
      serializedInputs.flatMap(({ input }, index) =>
        input.widgetId && widgetValues[index] !== undefined ? [input.name] : []
      )
    )
    const quarantine = parseProxyWidgetErrorQuarantine(
      this.properties.proxyWidgetErrorQuarantine
    )
    if (quarantine.length === 0) {
      delete serializedProperties.proxyWidgetErrorQuarantine
    } else {
      serializedProperties.proxyWidgetErrorQuarantine = quarantine.map(
        (entry) => {
          const [sourceNodeId, inputName] = entry.originalEntry
          if (sourceNodeId !== '-1' || !inputNamesWithSavedValue.has(inputName))
            return { ...entry }
          const { hostValue: _hostValueNowSaved, ...rest } = entry
          return rest
        }
      )
    }

    const hiddenInputs = this.inputs
      .filter((input) => input.widgetId && this.isInputHidden(input.name))
      .map((input) => input.name)
    if (hiddenInputs.length === 0) {
      delete serializedProperties.hiddenInputs
    } else {
      serializedProperties.hiddenInputs = hiddenInputs
    }

    serialized.properties = serializedProperties

    if (widgetValues.some((value) => value !== undefined)) {
      serialized.widgets_values = widgetValues
    } else {
      delete serialized.widgets_values
    }

    return serialized
  }

  override clone() {
    const clone = super.clone()

    // TODO: Consider deep cloning subgraphs here.

    return clone
  }
  getSlotShape(slot: SubgraphInput, extraInput?: INodeInputSlot) {
    const shapes = slot.linkIds.map(
      (id) => this.subgraph.getLink(id)?.resolve(this.subgraph).input?.shape
    )
    if (extraInput) shapes.push(extraInput.shape)
    return shapes.every((shape) => shape === shapes[0]) ? shapes[0] : undefined
  }
}

function orderHostWidgetsByInputs(host: SubgraphNode): void {
  useWidgetValueStore().setNodeWidgetOrder(
    host.rootGraph.id,
    host.id,
    host.inputs.flatMap((input) => {
      const id = input.widgetId ?? host.getWidgetFromSlot(input)?.widgetId
      return id ? [id] : []
    })
  )
}

type RegisteredSubgraphNode = SubgraphNode

declare module '@comfyorg/graph-model/entityRegistry' {
  interface SubgraphNode extends RegisteredSubgraphNode {}
}
