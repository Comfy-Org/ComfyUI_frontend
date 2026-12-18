import { isArrayLike } from 'es-toolkit/compat'
import type {
  Size2D,
  PointTuple as Point,
  ReadOnlyRect,
  Rect,
  SizeTuple as Size,
  CompassCorners
} from '@comfyorg/shared-frontend-utils/geometry'
import type {
  ExecutableLGraphNode,
  ExecutionId,
  LGraph,
  Subgraph,
  LGraphCanvas,
  Reroute,
  SubgraphNode,
  SubgraphInputNode,
  SubgraphOutputNode
} from '@comfyorg/graph-model/entityRegistry'
import type { LGraphNodeConstructor } from '@/lib/litegraph/src/types/nodeConstructor'
import { NODE_CREATION_GRAPH_FACTORY, nodeDefinition } from './nodeConstruction'
import type { NodeConstructionCapability } from './nodeConstruction'
import { shallowReactive, toValue } from 'vue'

import {
  createNodeShellState,
  setTrackedNodeState
} from '@/core/graph/nodeShell/nodeShellState'
import { adoptNodeComponents } from '@/core/graph/nodeShell/nodeShellLifecycle'
import {
  calculateInputSlotPosFromSlot,
  getSlotPosition
} from '@/renderer/core/canvas/litegraph/slotCalculations'
import type { SlotPositionContext } from '@/renderer/core/canvas/litegraph/slotCalculations'
import { isHiddenAutogrowGroupInput } from '@/lib/litegraph/src/node/autogrowGroupInput'
import {
  nodeGeometryBuffer,
  nodePositionBuffer,
  nodePositionView,
  nodeSizeBuffer,
  nodeSizeView,
  readNodePosition,
  readNodeRenderingSize,
  refreshNodeGeometry,
  setNodePosition,
  setNodeSize
} from '@/renderer/core/layout/operations/graphLayoutAttachment'
import { readMountedNodeSize } from '@/renderer/core/layout/store/mountedNodeSizes'
import { isSelectedIn, setSelectedIn } from '@/core/selection/selectionStore'
import { toSelectableKey } from '@/core/selection/selectionState'
import type {
  NodeExecutionOutput,
  ResultItem
} from '@comfyorg/api-client/executionTypes'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import type { DOMWidget, DOMWidgetOptions } from '@/types/domWidget'
import { useExecutionOrderStore } from '@/stores/executionOrderStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { useWidgetComponents } from '@/stores/widgetComponents'
import {
  followOutputMoves,
  readOutputNames
} from '@/core/graph/namedOutputs/namedOutputs'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { GraphScope } from '@comfyorg/graph-model/graphScopeId'
import {
  connect,
  connectFloatingReroute,
  connectSlots,
  disconnectInput,
  disconnectOutput
} from './connectivitySystem'
import type { ConnectSlotsOptions } from './connectivitySystem'
import {
  UNASSIGNED_NODE_ID,
  toNodeId,
  serializeNodeId
} from '@comfyorg/graph-model/nodeId'
import type { NodeId, SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import {
  deriveWidgetVisibility,
  isWidgetVisibleOnSurface,
  occupiesCanvasRow
} from '@/types/widgetVisibility'
import { adjustColor } from '@comfyorg/shared-frontend-utils/colorUtil'
import type { ColorAdjustOptions } from '@comfyorg/shared-frontend-utils/colorUtil'
import { zeroUuid } from '@comfyorg/graph-model/uuid'
import { isNodeBindable, toClass } from '@/lib/litegraph/src/utils/type'

import { cachedMeasureText } from '@/lib/litegraph/src/utils/textMeasureCache'
import type { DragAndScale } from './DragAndScale'

import { LGraphBadge } from './LGraphBadge'
import { badgeDrawObjects, badgeRows, statusProgress } from './nodeBadgeDraw'
import { isDrawnEmphasized } from './nodeEmphasis'
import { LGraphButton } from './LGraphButton'
import type { LGraphButtonOptions } from './LGraphButton'

import { canvasClass } from './canvas/canvasClassAccess'
import { realignGroupWidgetChildLinks } from './linkDeduplication'
import { slotFloatingLinks } from './LLink'
import type { LLink } from './LLink'
import {
  inputHasLink,
  inputLink,
  captureInputLayout,
  replaceNodeInputs,
  outputHasLinks,
  outputLinks
} from './node/slotLinks'
import {
  createInputSlotView,
  createOutputSlotView,
  resolveInputSlotView
} from './node/slotDescriptorView'
import {
  clearWidgetRestorationSlots,
  getWidgetRestorationSlot,
  initializeWidgetsView
} from './node/widgetsView'
import type { NodeCanonicalField } from './extensionPersistence'
import {
  extensionConfigureView,
  hydrateExtensionPayload,
  isNodeCanonicalField,
  NODE_CANONICAL_FIELDS,
  runExtensionSerializeHook
} from './extensionPersistence'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'
import { getNodeInputOnPos, getNodeOutputOnPos } from './canvas/measureSlots'
import type { IDrawBoundingOptions } from './draw'
import { savedStateApplied } from './awaitingSavedState'
import { emitNodeFieldWrite } from './graphIntents'
import { NullGraphError } from './infrastructure/NullGraphError'
import type { ReadOnlyRectangle } from './infrastructure/Rectangle'
import { Rectangle } from './infrastructure/Rectangle'
import type {
  ColorOption,
  DefaultConnectionColors,
  Dictionary,
  IColorable,
  INodeFlags,
  INodeSlot,
  IPinnable,
  ISlotType,
  Positionable,
  SlotIndex
} from '@comfyorg/graph-model/interfaces'
import type { IContextMenuValue } from './types/contextMenu'
import type {
  IFoundSlot,
  INodeInputSlot,
  INodeOutputSlot,
  INodeSlotContextItem
} from '@comfyorg/graph-model/slots'
import type { Panel } from './types/panel'
import { LiteGraph } from './litegraphInstance'

import {
  createBounds,
  isInRect,
  isInRectangle,
  isPointInRect,
  snapPoint
} from './measure'
import { NodeInputSlot } from './node/NodeInputSlot'
import { isOwnedPayload } from './ownedPayload'
import { NodeOutputSlot } from './node/NodeOutputSlot'
import {
  inputAsSerializable,
  isWidgetInputSlot,
  outputAsSerializable
} from './node/slotUtils'
import type { NodeLike } from './types/NodeLike'
import { linkQuestion, slotsMayLink } from './linkQuestion'
import type { LinkQuestion } from './linkQuestion'
import type {
  CanvasMouseEvent,
  CanvasPointerEvent
} from '@comfyorg/graph-model/events'
import {
  LGraphEventMode,
  NodeSlotType,
  RenderShape,
  TitleMode
} from '@comfyorg/graph-model/globalEnums'
import type {
  ISerialisedNode,
  SubgraphIO
} from '@comfyorg/graph-model/serialisation'
import type {
  IBaseWidget,
  IWidgetOptions,
  TWidgetType,
  TWidgetValue
} from '@comfyorg/graph-model/widgets'
import {
  findFreeSlotOfType,
  legacyArrayItem,
  provideGraphNodeGuard
} from './utils/collections'
import { warnDeprecated } from './utils/feedback'
import {
  computeLegacyWidgetShadow,
  diffNamedValuesShadow
} from './utils/namedValuesShadowDiff'
import { reportNamedValuesShadowDiff } from './utils/namedValuesShadowDiffTelemetry'
import { layoutNodeBody } from './utils/nodeBodyLayout'
import {
  getWidgetSizing,
  minRowHeight,
  publishWidgetRenderFacts,
  widgetRowSizings
} from './utils/widgetLayout'
import { truncateText } from './utils/textUtils'
import { BaseWidget } from './widgets/BaseWidget'
import { toConcreteWidget } from './widgets/widgetMap'
import type { WidgetTypeMap } from './widgets/widgetMap'
import { reportError } from '@comfyorg/telemetry/reportError'

// #region Types

export type { NodeProperty } from '@comfyorg/graph-model/nodeState'

interface INodePropertyInfo {
  name?: string
  type?: string
  default_value?: NodeProperty
  widget?: string
  label?: string
  values?: string[] | Record<string, TWidgetValue>
}

function isNodePropertyInfo(value: unknown): value is INodePropertyInfo {
  return typeof value === 'object' && value !== null
}

interface IMouseOverData {
  inputId?: number
  outputId?: number
  overWidget?: IBaseWidget
}

let invalidNodeModeReported = false

function isNodeMode(value: unknown): value is LGraphEventMode {
  return typeof value === 'number' && Number.isInteger(value)
}

function constructorNameOf(value: unknown): string | undefined {
  if (value === null || typeof value !== 'object') return undefined
  try {
    const ctor: unknown = Reflect.get(value, 'constructor')
    if (typeof ctor !== 'function') return undefined
    const name: unknown = Reflect.get(ctor, 'name')
    return typeof name === 'string' ? name : undefined
  } catch {
    return undefined
  }
}

type InvalidNodeModeSource = 'runtime' | 'configure'
type InvalidNodeModeOutcome = 'ignored' | 'coerced'

const NUMERIC_STRING = /^\s*-?\d+(\.\d+)?\s*$/
const SAVED_MODE_DIGITS = /^\s*\d+\s*$/

function comboWidgetMatching(
  node: LGraphNode,
  value: string
): string | undefined {
  try {
    for (const widget of node.widgets ?? []) {
      const values: unknown = Reflect.get(Object(widget.options), 'values')
      if (Array.isArray(values) && values.includes(value)) return widget.name
    }
  } catch {
    return undefined
  }
  return undefined
}

function describeStringMode(node: LGraphNode, value: string) {
  const matchingWidget = comboWidgetMatching(node, value)
  const valueShape =
    value.trim() === ''
      ? 'empty'
      : NUMERIC_STRING.test(value)
        ? 'numeric'
        : matchingWidget !== undefined
          ? 'widget_option'
          : 'text'
  return {
    valueShape,
    valueLength: value.length,
    matchesModeWidget: matchingWidget === 'mode'
  }
}

function reportInvalidNodeMode(
  node: LGraphNode,
  value: unknown,
  source: InvalidNodeModeSource,
  outcome: InvalidNodeModeOutcome = 'ignored'
): void {
  if (invalidNodeModeReported) return
  invalidNodeModeReported = true
  reportError(new Error('Ignored a non-numeric node mode write'), {
    surface: 'graph',
    errorType: 'invalid_node_mode',
    level: 'warning',
    sentryMode: 'once_per_page',
    tags: { outcome, source },
    context: {
      nodeType: node.type,
      valueType: typeof value,
      valueConstructor: constructorNameOf(value),
      ...(typeof value === 'string' ? describeStringMode(node, value) : {})
    }
  })
}

function isKnownNodeMode(value: number): value is LGraphEventMode {
  return Object.values(LGraphEventMode).includes(value)
}

function restoreSavedNodeMode(node: LGraphNode, value: unknown): void {
  if (isNodeMode(value)) {
    node.mode = value
    return
  }
  if (typeof value === 'string' && SAVED_MODE_DIGITS.test(value)) {
    const mode = Number(value)
    if (isKnownNodeMode(mode)) {
      reportInvalidNodeMode(node, value, 'configure', 'coerced')
      node.mode = mode
      return
    }
  }
  reportInvalidNodeMode(node, value, 'configure')
}

function legacyValue<T>(value: T): T | undefined {
  return value
}

function cloneWidgetValueTwice(
  value: TWidgetValue
): [TWidgetValue, TWidgetValue] {
  if (value == null || typeof value !== 'object') {
    const primitive = value ?? null
    return [primitive, primitive]
  }
  const json = JSON.stringify(value)
  return [JSON.parse(json), JSON.parse(json)]
}

function serializeWidgetValues(widgets: IBaseWidget[]) {
  const positional: TWidgetValue[] = []
  const named: Record<string, TWidgetValue> = {}
  for (const widget of widgets) {
    if (widget.serialize === false) continue
    const [positionalValue, namedValue] = cloneWidgetValueTwice(widget.value)
    positional.push(positionalValue)
    Object.defineProperty(named, widget.name, {
      value: namedValue,
      writable: true,
      enumerable: true,
      configurable: true
    })
  }
  return { widgets_values: positional, widgets_values_named: named }
}

function configureCanonicalField(
  target: Partial<Record<NodeCanonicalField, unknown>>,
  key: NodeCanonicalField,
  incoming: unknown,
  owned: boolean
): void {
  if (incoming == null) return
  if (typeof incoming !== 'object') {
    target[key] = incoming
    return
  }
  const current = target[key]
  if (key === 'pos' || key === 'size') {
    target[key] = isArrayLike(current)
      ? Object.assign(Array.from(current), incoming)
      : incoming
    return
  }
  if (
    current &&
    typeof current === 'object' &&
    'configure' in current &&
    typeof current.configure === 'function'
  ) {
    current.configure(incoming)
    return
  }
  const existing =
    typeof current === 'object' && current !== null ? current : undefined
  if (!owned) {
    target[key] = LiteGraph.cloneObject(incoming, existing)
    return
  }
  target[key] = existing ? Object.assign(existing, incoming) : incoming
}

export function createWidgetRestorationState(
  info: Pick<ISerialisedNode, 'widgets_values' | 'widgets_values_named'>,
  fallbackNames?: readonly string[]
) {
  const positional = Array.from(info.widgets_values ?? [])
  const named =
    info.widgets_values_named ??
    (info.widgets_values && fallbackNames
      ? Object.fromEntries(
          positional.flatMap((value, index) =>
            fallbackNames[index] ? [[fallbackNames[index], value]] : []
          )
        )
      : undefined)

  return {
    positional,
    named: named ? { ...named } : undefined,
    restoreNamed: Boolean(
      named && (LiteGraph.namedValuesRestore || fallbackNames)
    )
  }
}

interface ConnectByTypeOptions {
  /** @deprecated Events */
  createEventInCase?: boolean
  /** Allow our wildcard slot to connect to typed slots on remote node. Default: true */
  wildcardToTyped?: boolean
  /** Allow our typed slot to connect to wildcard slots on remote node. Default: true */
  typedToWildcard?: boolean
  /** The {@link Reroute.id} that the connection is being dragged from. */
  afterRerouteId?: RerouteId
}

interface FindFreeSlotOptions {
  /** Slots matching these types will be ignored.  Default: [] */
  typesNotAccepted?: ISlotType[]
  /** If true, the slot itself is returned instead of the index.  Default: false */
  returnObj?: boolean
}

interface DrawSlotsOptions {
  fromSlot?: INodeInputSlot | INodeOutputSlot
  /** The node the link is dragged from, asked with this node whether each slot may take it. */
  fromNode?: NodeLike
  colorContext: DefaultConnectionColors
  editorAlpha: number
  lowQuality: boolean
}

interface DrawWidgetsOptions {
  lowQuality?: boolean
  editorAlpha?: number
}

interface DrawTitleOptions {
  scale: number
  title_height?: number
  low_quality?: boolean
}

interface DrawTitleTextOptions extends DrawTitleOptions {
  default_title_color: string
}

export interface DrawTitleBoxOptions extends DrawTitleOptions {
  box_size?: number
}

/*
title: string
pos: [x,y]
size: [x,y]

input|output: every connection
    +  { name:string, type:string, pos: [x,y]=Optional, direction: "input"|"output", links: Array });

general properties:
    + clip_area: if you render outside the node, it will be clipped
    + unsafe_execution: not allowed for safe execution
    + skip_repeated_outputs: when adding new outputs, it won't show if there is one already connected
    + resizable: if set to false it won't be resizable with the mouse
    + widgets_start_y: widgets start at y distance from the top of the node

flags object:
    + collapsed: if it is collapsed

supported callbacks:
    + onAdded: when added to graph (warning: this is called BEFORE the node is configured when loading)
    + onRemoved: when removed from graph
    + onStart: when the graph starts playing
    + onStop: when the graph stops playing
    + onDrawForeground: render the inside widgets inside the node
    + onDrawBackground: render the background area inside the node (only in edit mode)
    + onMouseDown
    + onMouseMove
    + onMouseUp
    + onMouseEnter
    + onMouseLeave
    + onExecute: execute the node
    + onPropertyChanged: when a property is changed in the panel (return true to skip default behavior)
    + onGetInputs: returns an array of possible inputs
    + onGetOutputs: returns an array of possible outputs
    + onBounding: in case this node has a bigger bounding than the node itself (the callback receives the bounding as [x,y,w,h])
    + onDblClick: double clicked in the node
    + onNodeTitleDblClick: double clicked in the node title
    + onInputDblClick: input slot double clicked (can be used to automatically create a node connected)
    + onOutputDblClick: output slot double clicked (can be used to automatically create a node connected)
    + onConfigure: called after the node has been configured
    + onSerialize: to add extra info when serializing (the callback receives the object that should be filled with the data)
    + onSelected
    + onDeselected
    + onDropItem : DOM item dropped over the node
    + onDropFile : file dropped over the node
    + onConnectInput : if returns false the incoming connection will be canceled
    + onConnectionsChange : a connection changed (new one or removed) (NodeSlotType.INPUT or NodeSlotType.OUTPUT, slot, true if connected, link_info, input_info )
    + onAction: action slot triggered
    + getExtraMenuOptions: to add option to context menu
*/

export interface LGraphNode {
  constructor: LGraphNodeConstructor

  addDOMWidget<
    T extends HTMLElement = HTMLElement,
    V extends object | string = string
  >(
    name: string,
    type: string,
    element: T,
    options?: DOMWidgetOptions<V>
  ): DOMWidget<T, V>
}

// #endregion Types

/** Shape aliases used by the canvas "Shapes" context menu (`LiteGraph.VALID_SHAPES`). */
const NAMED_SHAPES = {
  default: undefined,
  box: RenderShape.BOX,
  round: RenderShape.ROUND,
  circle: RenderShape.CIRCLE,
  card: RenderShape.CARD
} as const

/**
 * Base class for all nodes
 * @param title a name for the node
 * @param type a type for the node
 */

const wireExecutionOrders = new WeakMap<LGraphNode, number>()

export class LGraphNode
  implements NodeLike, Positionable, IPinnable, IColorable
{
  // Static properties used by dynamic child classes
  static [NODE_CREATION_GRAPH_FACTORY]?: NodeConstructionCapability
  static title?: string
  static MAX_CONSOLE?: number
  static type?: string
  static category?: string
  static description?: string
  static filter?: string
  static skip_list?: boolean
  static nodeData?: {
    isCoreNode?: boolean
    dev_only?: boolean
    deprecated?: boolean
    experimental?: boolean
    output_node?: boolean
    api_node?: boolean
    name?: string
  }

  static resizeHandleSize = 15
  static resizeEdgeSize = 5

  /** Default setting for {@link LGraphNode.connectInputToOutput}. @see {@link INodeFlags.keepAllLinksOnBypass} */
  static keepAllLinksOnBypass: boolean = false

  /** The title text of the node. */
  get title(): string {
    return this._state.title
  }

  set title(value: string) {
    if (setTrackedNodeState(this, 'title', value))
      emitNodeFieldWrite(this, { field: 'title', value })
  }
  /**
   * The font style used to render the node's title text.
   */
  get titleFontStyle(): string {
    return `${LiteGraph.NODE_TEXT_SIZE}px ${LiteGraph.NODE_FONT}`
  }

  get innerFontStyle(): string {
    return `normal ${LiteGraph.NODE_SUBTEXT_SIZE}px ${LiteGraph.NODE_FONT}`
  }

  get displayType(): string {
    return this.type
  }

  graph: LGraph | Subgraph | null = null
  priority?: number

  /** Shell state for the fields the renderer draws; the `nodeDataStore` proxy once registered. */
  _state: NodeState

  /** The graph scope this node is registered with in `nodeDataStore`, if any. */
  _graphScope?: GraphScope

  get id(): NodeId {
    return this._state.id
  }

  set id(value: NodeId) {
    if (this._graphScope) {
      if (value !== this._state.id)
        console.warn('LiteGraph: refusing to change a registered node id')
      return
    }
    this._state = { ...this._state, id: value }
  }

  get type(): string {
    return this._state.type
  }

  set type(value: string) {
    if (value !== this._state.type)
      console.warn(
        'LiteGraph: changing a node type after construction is deprecated'
      )
    this._state.type = value
  }

  /** Assignment splices in place: the `shallowReactive` array identity is what the renderer tracks. */
  get inputs(): INodeInputSlot[] {
    return this._inputs
  }

  set inputs(value: INodeInputSlot[] | null | undefined) {
    this._inputs.splice(0, this._inputs.length, ...(value ?? []))
  }

  /** @see {@link inputs} */
  get outputs(): INodeOutputSlot[] {
    return this._outputs
  }

  set outputs(value: INodeOutputSlot[] | null | undefined) {
    this._outputs.splice(0, this._outputs.length, ...(value ?? []))
  }

  private readonly _inputs: INodeInputSlot[]
  private readonly _outputs: INodeOutputSlot[]

  private _concreteInputs: (NodeInputSlot | undefined)[] = []
  private _concreteOutputs: NodeOutputSlot[] = []

  get properties(): Dictionary<NodeProperty | undefined> {
    return this._state.properties
  }

  set properties(value: Dictionary<NodeProperty | undefined>) {
    if (value === this._state.properties) return
    for (const key of Object.keys(this._state.properties))
      delete this._state.properties[key]
    Object.assign(this._state.properties, value)
  }

  properties_info: INodePropertyInfo[] = []

  get flags(): INodeFlags {
    return this._state.flags
  }

  set flags(value: INodeFlags) {
    this._state.flags = value
  }

  declare widgets?: IBaseWidget[]

  /**
   * The amount of space available for widgets to grow into.
   * @see {@link layoutWidgets}
   */
  freeWidgetSpace?: number

  /**
   * Set to true when widget-backed input slot positions need recalculation.
   * Cleared after arrange() runs. Avoids per-frame O(N) scans in drawConnections.
   */
  _widgetSlotsDirty = false

  locked?: boolean

  /** Execution order, automatically computed during run @see {@link LGraph.computeExecutionOrder} */
  get order(): number {
    return this.graph
      ? (useExecutionOrderStore().get(graphScopeOf(this.graph), this.id) ??
          wireExecutionOrders.get(this) ??
          0)
      : (wireExecutionOrders.get(this) ?? 0)
  }

  set order(value: number) {
    if (this.graph) {
      useExecutionOrderStore().set(graphScopeOf(this.graph), this.id, value)
    } else {
      wireExecutionOrders.set(this, value)
    }
  }
  get mode(): LGraphEventMode {
    return this._state.mode
  }

  set mode(value: LGraphEventMode) {
    if (!isNodeMode(value)) {
      reportInvalidNodeMode(this, value, 'runtime')
      return
    }
    if (setTrackedNodeState(this, 'mode', value))
      emitNodeFieldWrite(this, { field: 'mode', value })
  }

  get last_serialization(): ISerialisedNode | undefined {
    return this._state.lastSerialization
  }

  set last_serialization(value: ISerialisedNode | undefined) {
    this._state.lastSerialization = value
  }
  serialize_widgets?: boolean
  /**
   * The overridden fg color used to render the node.
   * @see {@link renderingColor}
   */
  get color(): string | undefined {
    return this._state.color
  }

  set color(value: string | undefined) {
    setTrackedNodeState(this, 'color', value)
  }
  /**
   * The overridden bg color used to render the node.
   * @see {@link renderingBgColor}
   */
  get bgcolor(): string | undefined {
    return this._state.bgcolor
  }

  set bgcolor(value: string | undefined) {
    setTrackedNodeState(this, 'bgcolor', value)
  }
  /**
   * The overridden box color used to render the node.
   * @see {@link renderingBoxColor}
   */
  get boxcolor(): string | undefined {
    return this._state.boxcolor
  }

  set boxcolor(value: string | undefined) {
    setTrackedNodeState(this, 'boxcolor', value)
  }

  /** The fg color used to render the node. */
  get renderingColor(): string {
    const color = this.color || this.constructor.color
    const baseColor =
      typeof color === 'string' && color ? color : LiteGraph.NODE_DEFAULT_COLOR
    return adjustColor(baseColor, { lightness: LiteGraph.nodeLightness })
  }

  /** The bg color used to render the node. */
  get renderingBgColor(): string {
    const baseBgColor =
      this.bgcolor || this.constructor.bgcolor || LiteGraph.NODE_DEFAULT_BGCOLOR
    const adjustments: ColorAdjustOptions = {
      opacity: LiteGraph.nodeOpacity,
      lightness: LiteGraph.nodeLightness
    }

    return adjustColor(
      this.mode === LGraphEventMode.BYPASS
        ? LiteGraph.NODE_DEFAULT_BYPASS_COLOR
        : baseBgColor,
      adjustments
    )
  }

  /** The box color used to render the node. */
  get renderingBoxColor(): string {
    if (this.boxcolor) return this.boxcolor

    if (LiteGraph.node_box_coloured_when_on) {
      if (this.action_triggered) return '#FFF'
      if (this.execute_triggered) return '#AAA'
    }

    if (LiteGraph.node_box_coloured_by_mode) {
      const modeColor = LiteGraph.NODE_MODES_COLORS[this.mode]
      if (modeColor) return modeColor
    }
    return LiteGraph.NODE_DEFAULT_BOXCOLOR
  }

  /** @inheritdoc {@link IColorable.setColorOption} */
  setColorOption(colorOption: ColorOption | null): void {
    if (colorOption == null) {
      this.color = undefined
      this.bgcolor = undefined
    } else {
      this.color = colorOption.color
      this.bgcolor = colorOption.bgcolor
    }
  }

  /** @inheritdoc {@link IColorable.getColorOption} */
  getColorOption(): ColorOption | null {
    return (
      Object.values(canvasClass.node_colors).find(
        (colorOption) =>
          colorOption.color === this.color &&
          colorOption.bgcolor === this.bgcolor
      ) ?? null
    )
  }

  /**
   * The stroke styles that should be applied to the node.
   */
  strokeStyles: Record<
    string,
    (this: LGraphNode) => IDrawBoundingOptions | undefined
  >

  /**
   * The progress of node execution. Used to render a progress bar. Value between 0 and 1.
   */
  progress?: number

  exec_version?: number
  action_call?: string
  execute_triggered?: number
  action_triggered?: number
  /**
   * @deprecated This property is unsupported and will be removed in a future release.
   * Use `widgets_start_y` or a custom `arrange()` override instead.
   */
  widgets_up?: boolean
  widgets_start_y?: number
  lostFocusAt?: number
  gotFocusAt?: number
  /**
   * Extension-provided badges, drawn after the derived rows from
   * {@link badgeRows}. Thunks are re-evaluated every frame.
   */
  badges: (LGraphBadge | (() => LGraphBadge))[] = []
  /** @deprecated Badges always render top-right; assignment is ignored. */
  get badgePosition(): string {
    warnDeprecated(
      'LGraphNode.badgePosition is deprecated: badges always render top-right.',
      this
    )
    return 'top-right'
  }
  set badgePosition(_value: string) {
    warnDeprecated(
      'LGraphNode.badgePosition is deprecated: badges always render top-right.',
      this
    )
  }
  title_buttons: LGraphButton[] = shallowReactive([])
  onOutputRemoved?(this: LGraphNode, slot: number): void
  onInputRemoved?(this: LGraphNode, slot: number, input: INodeInputSlot): void
  /**
   * The width of the node when collapsed.
   * Updated by {@link LGraphCanvas.drawNode}
   */
  _collapsed_width?: number
  /**
   * Called once at the start of every frame.  Caller may change the values in {@link out}, which will be reflected in {@link boundingRect}.
   * WARNING: Making changes to boundingRect via onBounding is poorly supported, and will likely result in strange behavior.
   */
  onBounding?(this: LGraphNode, out: Rect): void
  console?: string[]
  _level?: number
  mouseOver?: IMouseOverData
  redraw_on_mouse?: boolean
  get resizable(): boolean | undefined {
    return this._state.resizable
  }

  set resizable(value: boolean | undefined) {
    this._state.resizable = value
  }
  clonable?: boolean
  _relative_id?: number
  clip_area?: boolean
  ignore_remove?: boolean
  has_errors?: boolean
  removable?: boolean
  block_delete?: boolean
  private detachedSelected = false

  get selected(): boolean {
    const scope = this.selectionScope
    return scope
      ? isSelectedIn(scope, toSelectableKey('node', this.id))
      : this.detachedSelected
  }

  set selected(value: boolean | undefined) {
    const scope = this.selectionScope
    if (!scope) {
      this.detachedSelected = !!value
      return
    }
    this.detachedSelected = false
    setSelectedIn(scope, toSelectableKey('node', this.id), !!value)
  }

  private get selectionScope(): GraphScope | undefined {
    return this.graph ? graphScopeOf(this.graph) : undefined
  }

  get showAdvanced(): boolean | undefined {
    return this._state.showAdvanced
  }

  set showAdvanced(value: boolean | undefined) {
    setTrackedNodeState(this, 'showAdvanced', value)
  }

  declare comfyDynamic?: Record<string, object>
  declare comfyClass?: string
  /**
   * If the node is a frontend only node and should not be serialized into the prompt.
   */
  declare isVirtualNode?: boolean
  /**
   * @deprecated Lets virtual nodes such as primitives write their values into
   * the graph before queueing.
   */
  applyToGraph?(extraLinks?: LLink[]): void

  declare animatedImages?: boolean
  declare imgs?: HTMLImageElement[]
  declare images?: ResultItem[]
  declare videoContainer?: HTMLElement
  /** Whether the node's preview media is loading */
  declare isLoading?: boolean
  declare isUploading?: boolean
  declare previewMediaType?: 'image' | 'video' | 'audio' | 'model'
  /** Only false enables the default executed-output preview in Vue mode. */
  declare hideOutputImages?: boolean

  declare preview?: string[]
  /** Index of the currently selected image on a multi-image node such as Preview Image */
  declare imageIndex?: number | null
  declare imageRects?: Rect[]
  declare overIndex?: number | null
  declare pointerDown?: { index: number | null; pos: Point } | null
  /** @deprecated Image previews size themselves. */
  setSizeForImage?(force?: boolean): void
  /** @deprecated Unused */
  declare inputHeight?: unknown

  /** The y offset of the image preview to the top of the node body. */
  declare imageOffset?: number

  declare canvasHeight?: number
  declare index?: number
  declare runningInternalNodeId?: SerializedNodeId

  /** Used internally for sizing the node during creation */
  declare _initialMinSize?: Size2D

  /** Raw widget values from the last `configure`; litegraph does not read it. */
  declare widgets_values?: TWidgetValue[]

  isSubgraphNode(): this is SubgraphNode {
    return false
  }

  /** @inheritdoc {@link renderArea} */
  private _renderArea = new Rectangle()
  /**
   * Rect describing the node area, including shadows and any protrusions.
   * Determines if the node is visible.  Calculated once at the start of every frame.
   */
  get renderArea(): ReadOnlyRect {
    return this._renderArea
  }

  /** @inheritdoc {@link boundingRect} */
  private _boundingRect: Rectangle = new Rectangle()
  private _measuredPos: Point | undefined
  /**
   * Cached node position & area as `x, y, width, height`.  Includes changes made by {@link onBounding}, if present.
   *
   * Determines the node hitbox and other rendering effects.  Measured once at the start of every frame, and moved with the node until the next measure.
   */
  get boundingRect(): ReadOnlyRectangle {
    const bounds = this._boundingRect
    const measured = this._measuredPos
    if (!measured) return bounds
    const pos = readNodePosition(this)
    const x = pos[0]
    const y = pos[1]
    bounds[0] += x - measured[0]
    bounds[1] += y - measured[1]
    measured[0] = x
    measured[1] = y
    return bounds
  }

  /** The offset from {@link pos} to the top-left of {@link boundingRect}. */
  get boundingOffset(): Readonly<Point> {
    const { boundingRect } = this
    const pos = readNodePosition(this)
    return [pos[0] - boundingRect[0], pos[1] - boundingRect[1]]
  }

  get _posSize(): Rectangle {
    return nodeGeometryBuffer(this)
  }

  get _pos(): Point {
    return nodePositionBuffer(this)
  }

  get _size(): Size {
    return nodeSizeBuffer(this)
  }

  public get pos(): Point {
    return nodePositionView(this)
  }

  /** Node position does not necessarily correlate to the top-left corner. */
  public set pos(value: Point | null | undefined) {
    if (!value) return

    setNodePosition(this, value)
  }

  /**
   * Set the node position to an absolute location.
   */
  setPos(x: number, y: number): void {
    this.pos = [x, y]
  }

  public get size(): Size {
    return nodeSizeView(this)
  }

  public set size(value: Size | null | undefined) {
    if (!value) return

    setNodeSize(this, value)
  }

  /**
   * The size of the node used for rendering.
   */
  get renderingSize(): Size {
    const collapsed = !!this.flags.collapsed
    const contentSize =
      LiteGraph.vueNodesMode && this.graph
        ? readMountedNodeSize(this.graph, this.id, { collapsed })
        : undefined
    if (!collapsed) return readNodeRenderingSize(this, contentSize)
    return [
      contentSize?.width ??
        this._collapsed_width ??
        LiteGraph.NODE_COLLAPSED_WIDTH,
      contentSize?.height ?? 0
    ]
  }

  get shape(): RenderShape | undefined {
    return this._state.shape
  }

  set shape(v: RenderShape | keyof typeof NAMED_SHAPES) {
    setTrackedNodeState(
      this,
      'shape',
      typeof v === 'string' ? NAMED_SHAPES[v] : v
    )
  }

  /**
   * The shape of the node used for rendering. @see {@link RenderShape}
   */
  get renderingShape(): RenderShape {
    return (
      this._state.shape ||
      this.constructor.shape ||
      LiteGraph.NODE_DEFAULT_SHAPE
    )
  }

  public get is_selected(): boolean {
    return this.selected
  }

  public set is_selected(value: boolean) {
    this.selected = value
  }

  public get title_mode(): TitleMode {
    return this.constructor.title_mode ?? TitleMode.NORMAL_TITLE
  }

  onConnectInput?(
    this: LGraphNode,
    target_slot: number,
    type: unknown,
    output: INodeOutputSlot | SubgraphIO,
    node: LGraphNode | SubgraphInputNode,
    slot: number
  ): boolean
  onConnectOutput?(
    this: LGraphNode,
    slot: number,
    type: unknown,
    input: INodeInputSlot | SubgraphIO,
    target_node: number | LGraphNode | SubgraphOutputNode,
    target_slot: number
  ): boolean
  onResize?(this: LGraphNode, size: Size): void
  onPropertyChanged?(
    this: LGraphNode,
    name: string,
    value: unknown,
    prev_value?: unknown
  ): boolean
  /** Called for each connection that is created, updated, or removed. This includes "restored" connections when deserializing. */
  onConnectionsChange?(
    this: LGraphNode,
    type: ISlotType,
    index: number,
    isConnected: boolean,
    link_info: LLink | null | undefined,
    inputOrOutput: INodeInputSlot | INodeOutputSlot | SubgraphIO
  ): void
  onInputAdded?(this: LGraphNode, input: INodeInputSlot): void
  onOutputAdded?(this: LGraphNode, output: INodeOutputSlot): void
  onConfigure?(this: LGraphNode, serializedNode: ISerialisedNode): void
  onSerialize?(this: LGraphNode, serialized: ISerialisedNode): void
  onExecute?(
    this: LGraphNode,
    param?: unknown,
    options?: { action_call?: string }
  ): void
  onAction?(
    this: LGraphNode,
    action: string,
    param: unknown,
    options: { action_call?: string }
  ): void
  onTrigger?(this: LGraphNode, value: unknown): void
  setTrigger?(this: LGraphNode, func?: () => void): void
  onDrawBackground?(this: LGraphNode, ctx: CanvasRenderingContext2D): void
  onNodeCreated?(this: LGraphNode): void
  /**
   * Callback fired on each node after the graph is configured
   */
  onAfterGraphConfigured?(): void
  onGraphConfigured?(): void
  /** Called with the node's execution output, which may carry custom keys. */
  onExecuted?(output: NodeExecutionOutput): void
  onExecutionStart?(): unknown
  refreshComboInNode?(defs?: Record<string, ComfyNodeDef>): void
  /** Flattens a subgraph node into its executable inner nodes. */
  getInnerNodes?(
    nodesByExecutionId: Map<ExecutionId, ExecutableLGraphNode>,
    subgraphNodePath?: readonly SerializedNodeId[],
    nodes?: ExecutableLGraphNode[],
    subgraphs?: Set<LGraphNode>
  ): ExecutableLGraphNode[]
  recreate?(): Promise<LGraphNode>
  /** Returns true if this node handles an external drag (file or element). */
  onDragOver?(e: DragEvent): boolean
  /** Returns true if this node handled an external drop (file or element). */
  onDragDrop?(e: DragEvent): Promise<boolean> | boolean
  convertWidgetToInput?(): boolean
  /** Callback for pasting an image file into the node */
  pasteFile?(file: File): void
  /** Callback for pasting multiple files into the node */
  pasteFiles?(files: File[]): void
  /**
   * Callback invoked by {@link connect} to override the target slot index.
   * Its return value overrides the target index selection.
   * @param target_slot The current input slot index
   * @param requested_slot The originally requested slot index - could be negative, or if using (deprecated) name search, a string
   * @returns {number | null} If a number is returned, the connection will be made to that input index.
   * If an invalid index or non-number (false, null, NaN etc) is returned, the connection will be canceled.
   */
  onBeforeConnectInput?(
    this: LGraphNode,
    target_slot: number,
    requested_slot?: number | string
  ): number | false | null
  /** Asked, with no side effects, whether one of the node's slots may link to a peer; set by the node API, not by extensions. */
  [linkQuestion]?(...args: Parameters<LinkQuestion>): boolean
  onShowCustomPanelInfo?(this: LGraphNode, panel: Panel): void
  onAddPropertyToPanel?(this: LGraphNode, pName: string, panel: Panel): boolean
  onWidgetChanged?(
    this: LGraphNode,
    name: string,
    value: unknown,
    old_value: unknown,
    w: IBaseWidget
  ): void
  onDeselected?(this: LGraphNode): void
  onKeyUp?(this: LGraphNode, e: KeyboardEvent): void
  onKeyDown?(this: LGraphNode, e: KeyboardEvent): void
  onSelected?(this: LGraphNode): void
  getExtraMenuOptions?(
    this: LGraphNode,
    canvas: LGraphCanvas,
    options: (IContextMenuValue | null)[]
  ): (IContextMenuValue | null)[]
  getMenuOptions?(this: LGraphNode, canvas: LGraphCanvas): IContextMenuValue[]
  onAdded?(this: LGraphNode, graph: LGraph): void
  onDrawCollapsed?(
    this: LGraphNode,
    ctx: CanvasRenderingContext2D,
    cavnas: LGraphCanvas
  ): boolean
  onDrawForeground?(
    this: LGraphNode,
    ctx: CanvasRenderingContext2D,
    canvas: LGraphCanvas,
    canvasElement: HTMLCanvasElement
  ): void
  onMouseLeave?(this: LGraphNode, e: CanvasPointerEvent): void
  /**
   * Override the default slot menu options.
   * Return `null` or `undefined` to open no menu (e.g. after showing a custom one).
   */
  getSlotMenuOptions?(
    this: LGraphNode,
    slot: IFoundSlot
  ): IContextMenuValue[] | null | undefined
  /**
   * Add extra menu options to the slot context menu.
   */
  getExtraSlotMenuOptions?(
    this: LGraphNode,
    slot: IFoundSlot
  ): IContextMenuValue[]

  // FIXME: Re-typing
  onDropItem?(this: LGraphNode, event: Event): boolean
  onDropData?(
    this: LGraphNode,
    data: string | ArrayBuffer,
    filename: string,
    file: File
  ): void
  onDropFile?(this: LGraphNode, file: File): void
  onInputClick?(this: LGraphNode, index: number, e: CanvasPointerEvent): void
  onInputDblClick?(this: LGraphNode, index: number, e: CanvasPointerEvent): void
  onOutputClick?(this: LGraphNode, index: number, e: CanvasPointerEvent): void
  onOutputDblClick?(
    this: LGraphNode,
    index: number,
    e: CanvasPointerEvent
  ): void
  onGetPropertyInfo?(this: LGraphNode, property: string): INodePropertyInfo
  onNodeInputAdd?(this: LGraphNode, value: unknown): void
  onMenuNodeInputs?(
    this: LGraphNode,
    entries: (IContextMenuValue<INodeSlotContextItem> | null)[]
  ): (IContextMenuValue<INodeSlotContextItem> | null)[]
  onMouseUp?(
    this: LGraphNode,
    e: CanvasPointerEvent,
    pos: Point,
    canvas: LGraphCanvas
  ): void
  onMouseEnter?(this: LGraphNode, e: CanvasPointerEvent): void
  /** Blocks drag if return value is truthy. @param pos Offset from {@link LGraphNode.pos}. */
  onMouseDown?(
    this: LGraphNode,
    e: CanvasPointerEvent,
    pos: Point,
    canvas: LGraphCanvas
  ): boolean
  /** @param pos Offset from {@link LGraphNode.pos}. */
  onDblClick?(
    this: LGraphNode,
    e: CanvasMouseEvent,
    pos: Point,
    canvas: LGraphCanvas
  ): void
  /** @param pos Offset from {@link LGraphNode.pos}. */
  onNodeTitleDblClick?(
    this: LGraphNode,
    e: CanvasPointerEvent,
    pos: Point,
    canvas: LGraphCanvas
  ): void
  onDrawTitle?(this: LGraphNode, ctx: CanvasRenderingContext2D): void
  onDrawTitleText?(
    this: LGraphNode,
    ctx: CanvasRenderingContext2D,
    title_height: number,
    size: Size,
    scale: number,
    title_text_font: string,
    selected?: boolean
  ): void
  onDrawTitleBox?(
    this: LGraphNode,
    ctx: CanvasRenderingContext2D,
    title_height: number,
    size: Size,
    scale: number
  ): void
  onDrawTitleBar?(
    this: LGraphNode,
    ctx: CanvasRenderingContext2D,
    title_height: number,
    size: Size,
    scale: number,
    fgcolor: string
  ): void
  onRemoved?(this: LGraphNode): void
  onMouseMove?(
    this: LGraphNode,
    e: CanvasPointerEvent,
    pos: Point,
    arg2: LGraphCanvas
  ): void
  onPropertyChange?(this: LGraphNode): void
  updateOutputData?(this: LGraphNode, origin_slot: number): void

  private _getErrorStrokeStyle(
    this: LGraphNode
  ): IDrawBoundingOptions | undefined {
    if (this.has_errors) {
      return {
        padding: 12,
        lineWidth: 10,
        color: LiteGraph.NODE_ERROR_COLOUR
      }
    }
  }

  private _getSelectedStrokeStyle(
    this: LGraphNode
  ): IDrawBoundingOptions | undefined {
    if (isDrawnEmphasized(this)) {
      return {
        padding: this.has_errors ? 20 : undefined
      }
    }
  }

  constructor(title: string, type?: string) {
    initializeWidgetsView(this)
    this._state = createNodeShellState(
      this,
      createInputSlotView,
      title,
      type,
      this.title_mode
    )
    this._state.outputs = createOutputSlotView(this, this._state.outputs)
    this._inputs = this._state.inputs
    this._outputs = this._state.outputs
    for (const property of [
      'inputs',
      'outputs',
      'properties',
      'order',
      'boxcolor',
      'last_serialization'
    ] as const) {
      Object.defineProperty(this, property, {
        ...Object.getOwnPropertyDescriptor(LGraphNode.prototype, property),
        enumerable: true
      })
    }
    this.size = [LiteGraph.NODE_WIDTH, 60]
    this.pos = [10, 10]
    this.strokeStyles = {
      error: this._getErrorStrokeStyle,
      selected: this._getSelectedStrokeStyle
    }
  }

  /** Internal callback for subgraph nodes. Do not implement externally. */
  _internalConfigureAfterSlots?(): void

  /**
   * configure a node from an object containing the serialized info
   */
  configure(info: ISerialisedNode): void {
    const owned = isOwnedPayload(info)
    hydrateExtensionPayload(this, info, NODE_CANONICAL_FIELDS)
    if (this.graph) {
      this.graph.incrementVersion()
    }
    for (const j in info) {
      if (!isNodeCanonicalField(j)) continue
      if (j == 'properties') {
        for (const k in info.properties) {
          this.properties[k] = info.properties[k]
          this.onPropertyChanged?.(k, info.properties[k])
        }
        continue
      }

      if (j === 'type') continue

      if (j === 'id') {
        if (this._graphScope) continue
        const id = toNodeId(info.id)
        if (id !== UNASSIGNED_NODE_ID) this.id = id
        continue
      }

      if (j === 'mode') {
        const savedMode: unknown = info.mode
        if (savedMode != null) restoreSavedNodeMode(this, savedMode)
        continue
      }

      configureCanonicalField(this, j, info[j], owned)
    }

    if (!info.title) {
      this.title = this.constructor.title ?? ''
    }

    this.inputs = this.inputs.map((input) =>
      toClass(NodeInputSlot, input, this)
    )
    for (const [i, input] of this.inputs.entries()) {
      const serializedLink = info.inputs?.[i]?.link
      const link =
        this.graph && serializedLink != null
          ? this.graph.links.get(toLinkId(serializedLink))
          : null
      this.onConnectionsChange?.(NodeSlotType.INPUT, i, true, link, input)
      this.onInputAdded?.(input)
    }

    this.outputs = this.outputs.map((output) =>
      toClass(NodeOutputSlot, output, this)
    )
    for (const [i, output] of this.outputs.entries()) {
      const serializedLinks = info.outputs?.[i]?.links
      if (!serializedLinks) continue

      for (const linkId of serializedLinks) {
        const link = this.graph ? this.graph.links.get(toLinkId(linkId)) : null
        this.onConnectionsChange?.(NodeSlotType.OUTPUT, i, true, link, output)
      }
      this.onOutputAdded?.(output)
    }

    this._internalConfigureAfterSlots?.()

    realignGroupWidgetChildLinks(this, info)

    const restoration = createWidgetRestorationState(
      info,
      nodeDefinition(this)?.fallbackWidgetsValuesNames
    )
    const namedValues = restoration.named
    const graphId = this.graph?.rootGraph.id ?? zeroUuid
    if (info.properties)
      useWidgetComponents().prepareNode(this.properties, info.properties)
    try {
      useWidgetValueStore().setNodeWidgetRestoration(
        graphId,
        this.id,
        restoration
      )

      if (this.widgets) {
        for (const [index] of this.widgets.entries()) {
          const w = legacyArrayItem(this.widgets, index)
          if (!w) continue

          const input = this.inputs.find((i) => i.widget?.name === w.name)
          if (input?.label) w.label = input.label

          if (
            w.options.property &&
            this.properties[w.options.property] != undefined
          )
            w.value = JSON.parse(
              JSON.stringify(this.properties[w.options.property])
            )
        }

        let positionalIndex = 0
        for (let index = 0; index < this.widgets.length; index++) {
          const widget = this.widgets[index]
          if (widget.serialize === false) continue
          const restored = useWidgetValueStore().getRestoredWidgetValue(
            graphId,
            this.id,
            widget,
            getWidgetRestorationSlot(
              this,
              widget,
              positionalIndex++,
              restoration.positional.length
            )
          )
          if (restored) widget.value = restored.value
        }
      }
      if (this.pinned) this.resizable = false

      if (this.widgets_up) {
        console.warn(
          `[LiteGraph] Node type "${this.type}" uses deprecated property "widgets_up". ` +
            'This property is unsupported and will be removed. ' +
            'Use "widgets_start_y" or a custom arrange() override instead.'
        )
      }

      savedStateApplied(this)
      this.onConfigure?.(extensionConfigureView(this, info))
      if (this.widgets && namedValues) {
        const legacyShadow = computeLegacyWidgetShadow(
          this.widgets,
          info.widgets_values
        )
        reportNamedValuesShadowDiff(
          this,
          diffNamedValuesShadow(namedValues, legacyShadow)
        )
      }
    } finally {
      clearWidgetRestorationSlots(this)
      useWidgetValueStore().clearNodeWidgetRestoration(graphId, this.id)
    }
    if (info.properties && this.graph?.getNodeById(this.id) === this)
      adoptNodeComponents(this.graph, this)
  }

  /**
   * serialize the content
   */
  serialize(): ISerialisedNode {
    return this.serializeFromStoreState(this._state)
  }

  serializeFromStoreState(state: NodeState): ISerialisedNode {
    const o: ISerialisedNode = {
      id: serializeNodeId(state.id),
      type: state.type,
      pos: [this.pos[0], this.pos[1]],
      size: [this.size[0], this.size[1]],
      flags: LiteGraph.cloneObject(state.flags),
      order: this.order,
      mode: state.mode,
      showAdvanced: state.showAdvanced
    }

    o.properties = LiteGraph.cloneObject(state.properties)
    if (this.graph?.getNodeById(this.id) === this)
      useWidgetComponents().writeNode(
        this.graph.rootGraph.id,
        state.id,
        o.properties
      )

    if (this.constructor === LGraphNode && state.lastSerialization)
      return {
        ...LiteGraph.cloneObject(state.lastSerialization),
        mode: o.mode,
        pos: o.pos,
        properties: o.properties
      }

    o.inputs = state.inputs.map((input, i) =>
      inputAsSerializable(input, this, i)
    )
    o.outputs = state.outputs.map((output, i) =>
      outputAsSerializable(output, this, i)
    )

    if (state.title && state.title != this.constructor.title)
      o.title = state.title

    const { widgets } = this
    if (widgets?.length && this.serialize_widgets)
      Object.assign(o, serializeWidgetValues(widgets))

    if (!o.type && this.constructor.type) o.type = this.constructor.type

    if (state.color) o.color = state.color
    if (state.bgcolor) o.bgcolor = state.bgcolor
    if (state.boxcolor) o.boxcolor = state.boxcolor
    if (state.shape) o.shape = state.shape

    let hookResult: unknown
    const serialized = runExtensionSerializeHook(
      this,
      o,
      NODE_CANONICAL_FIELDS,
      this.onSerialize
        ? (data) => {
            hookResult = this.onSerialize?.(data)
          }
        : undefined
    )
    if (hookResult)
      console.warn(
        "node onSerialize shouldn't return anything, data should be stored in the object pass in the first parameter"
      )

    return serialized
  }

  clone(): LGraphNode | null {
    const node = LiteGraph.createNode(this.type, undefined, {
      targetGraph: this.graph ?? undefined
    })
    if (!node) return null

    // we clone it because serialize returns shared containers
    const data = LiteGraph.cloneObject(this.serialize())
    const { inputs, outputs } = data

    // remove links
    if (inputs) {
      for (const input of inputs) {
        input.link = null
      }
    }

    if (outputs) {
      for (const { links } of outputs) {
        if (links) links.length = 0
      }
    }

    node.id = this.id
    node.configure(data)

    return node
  }

  /**
   * serialize and stringify
   */
  toString(): string {
    return JSON.stringify(this.serialize())
  }

  /**
   * get the title string
   */
  getTitle(): string | undefined {
    return this.title || this.constructor.title
  }

  /**
   * sets the value of a property
   * @param name
   * @param value
   */
  setProperty(name: string, value: TWidgetValue): void {
    if (value === this.properties[name]) return

    const prev_value = this.properties[name]
    this.properties[name] = value
    // abort change
    if (this.onPropertyChanged?.(name, value, prev_value) === false)
      this.properties[name] = prev_value

    if (this.widgets) {
      for (const [index] of this.widgets.entries()) {
        const w = legacyArrayItem(this.widgets, index)
        if (!w) continue

        if (w.options.property == name) {
          w.value = value
          break
        }
      }
    }
  }

  /**
   * sets the output data
   * @param slot
   * @param data
   */
  setOutputData(
    slot: number,
    data: number | string | boolean | { toToolTip?(): string }
  ): void {
    const { outputs } = this

    // this maybe slow and a niche case
    if (slot >= outputs.length) return

    const output_info = legacyArrayItem(outputs, slot)
    if (!output_info) return

    // store data in the output itself in case we want to debug
    output_info._data = data

    if (!this.graph) throw new NullGraphError()

    for (const link of outputLinks(this.graph, this.id, slot)) {
      link.data = data
    }
  }

  /**
   * sets the output data type, useful when you want to be able to overwrite the data type
   */
  setOutputDataType(slot: SlotIndex, type: ISlotType): void {
    const { outputs } = this
    if (slot >= outputs.length) return

    const output_info = legacyArrayItem(outputs, slot)
    if (!output_info) return
    // store data in the output itself in case we want to debug
    output_info.type = type

    if (!this.graph) throw new NullGraphError()

    for (const link of outputLinks(this.graph, this.id, slot)) {
      link.type = type
    }
  }

  /**
   * Retrieves the input data (data traveling through the connection) from one slot
   * @param slot
   * @param force_update if set to true it will force the connected node of this slot to output data into this link
   * @returns data or if it is not connected returns undefined
   */
  getInputData(slot: number, force_update?: boolean): unknown {
    if (slot >= this.inputs.length) return
    if (!this.graph) throw new NullGraphError()

    const link = this.getInputLink(slot)
    if (!link) return

    if (!force_update) return link.data

    // special case: used to extract data from the incoming connection before the graph has been executed
    const node = this.graph.getNodeById(link.origin_id)
    if (!node) return link.data

    if (node.updateOutputData) {
      node.updateOutputData(link.origin_slot)
    } else {
      node.onExecute?.()
    }

    return link.data
  }

  /**
   * Retrieves the input data type (in case this supports multiple input types)
   * @param slot
   * @returns datatype in string format
   */
  getInputDataType(slot: SlotIndex): ISlotType | null {
    if (slot >= this.inputs.length) return null
    if (!this.graph) throw new NullGraphError()

    const link = this.getInputLink(slot)
    if (!link) return null

    const node = this.graph.getNodeById(link.origin_id)
    if (!node) return link.type

    const output_info = legacyArrayItem(node.outputs, link.origin_slot)
    return output_info ? output_info.type : null
  }

  /**
   * Retrieves the input data from one slot using its name instead of slot number
   * @param slot_name
   * @param force_update if set to true it will force the connected node of this slot to output data into this link
   * @returns data or if it is not connected returns null
   */
  getInputDataByName(slot_name: string, force_update: boolean): unknown {
    const slot = this.findInputSlot(slot_name)
    return slot == -1 ? null : this.getInputData(slot, force_update)
  }

  /**
   * tells you if there is a connection in one input slot
   * @param slot The 0-based index of the input to check
   * @returns `true` if the input slot has a link ID (does not perform validation)
   */
  isInputConnected(slot: number): boolean {
    return (
      slot < this.inputs.length &&
      !!this.graph &&
      inputHasLink(this.graph, this.id, slot)
    )
  }

  /**
   * tells you info about an input connection (which node, type, etc)
   * @returns object or null { link: id, name: string, type: string or 0 }
   */
  getInputInfo(slot: number): INodeInputSlot | null {
    return !(slot < this.inputs.length) ? null : this.inputs[slot]
  }

  /**
   * Resolves the output source for cross-graph virtual nodes (e.g. Set/Get),
   * bypassing {@link getInputLink} when the source lives in a different graph.
   */
  resolveVirtualOutput?(
    slot: number
  ): { node: LGraphNode; slot: number } | undefined

  /**
   * Returns the link info in the connection of an input slot
   * @returns object or null
   */
  getInputLink(slot: number): LLink | null {
    if (slot < this.inputs.length) {
      if (!this.graph) throw new NullGraphError()

      return inputLink(this.graph, this.id, slot) ?? null
    }
    return null
  }

  /**
   * returns the node connected in the input slot
   * @returns node or null
   */
  getInputNode(slot: number): LGraphNode | null {
    if (slot >= this.inputs.length) return null

    if (!this.inputs[slot]) return null
    if (!this.graph) throw new NullGraphError()

    const link_info = this.getInputLink(slot)
    if (!link_info) return null

    return this.graph.getNodeById(link_info.origin_id)
  }

  /**
   * returns the value of an input with this name, otherwise checks if there is a property with that name
   * @returns value
   */
  getInputOrProperty(name: string): unknown {
    const { inputs } = this
    if (!inputs.length) {
      return this.properties[name]
    }
    if (!this.graph) throw new NullGraphError()

    for (const [index, input] of inputs.entries()) {
      if (name == input.name) {
        const link = this.getInputLink(index)
        if (link) return link.data
      }
    }
    return this.properties[name]
  }

  /**
   * tells you the last output data that went in that slot
   * @returns object or null
   */
  getOutputData(slot: number): unknown {
    if (slot >= this.outputs.length) return null

    const info = this.outputs[slot]
    return info._data
  }

  /**
   * tells you info about an output connection (which node, type, etc)
   * @returns object or null { name: string, type: string, links: [ ids of links in number ] }
   */
  getOutputInfo(slot: number): INodeOutputSlot | null {
    return !(slot < this.outputs.length) ? null : this.outputs[slot]
  }

  /**
   * tells you if there is a connection in one output slot
   */
  isOutputConnected(slot: number): boolean {
    if (!this.graph) return false
    return (
      slot < this.outputs.length && outputHasLinks(this.graph, this.id, slot)
    )
  }

  /**
   * tells you if there is any connection in the output slots
   */
  isAnyOutputConnected(): boolean {
    const { outputs, graph } = this
    if (!graph) return false

    return outputs.some((_, slot) => outputHasLinks(graph, this.id, slot))
  }

  /**
   * retrieves all the nodes connected to this output slot
   */
  getOutputNodes(slot: number): LGraphNode[] | null {
    const { outputs } = this
    if (outputs.length == 0) return null

    if (slot >= outputs.length) return null
    if (!this.graph) return null

    const links = outputLinks(this.graph, this.id, slot)
    if (links.length == 0) return null

    const r: LGraphNode[] = []
    for (const link of links) {
      const target_node = this.graph.getNodeById(link.target_id)
      if (target_node) {
        r.push(target_node)
      }
    }
    return r
  }

  addOnTriggerInput(): number {
    const trigS = this.findInputSlot('onTrigger')
    if (trigS == -1) {
      this.addInput('onTrigger', LiteGraph.EVENT, {
        nameLocked: true
      })
      return this.findInputSlot('onTrigger')
    }
    return trigS
  }

  addOnExecutedOutput(): number {
    const trigS = this.findOutputSlot('onExecuted')
    if (trigS == -1) {
      this.addOutput('onExecuted', LiteGraph.ACTION, {
        nameLocked: true
      })
      return this.findOutputSlot('onExecuted')
    }
    return trigS
  }

  onAfterExecuteNode(param: unknown, options?: { action_call?: string }) {
    const trigS = this.findOutputSlot('onExecuted')
    if (trigS != -1) {
      this.triggerSlot(trigS, param, null, options)
    }
  }

  changeMode(modeTo: number): boolean {
    switch (modeTo) {
      case LGraphEventMode.ON_EVENT:
        break

      case LGraphEventMode.ON_TRIGGER:
        this.addOnTriggerInput()
        this.addOnExecutedOutput()
        break

      case LGraphEventMode.NEVER:
        break

      case LGraphEventMode.ALWAYS:
        break

      case LGraphEventMode.BYPASS:
        break

      default:
        return false
    }
    this.mode = modeTo
    return true
  }

  /**
   * Triggers the node code execution, place a boolean/counter to mark the node as being executed
   */
  doExecute(param?: unknown, options?: { action_call?: string }): void {
    options ??= {}
    if (this.onExecute) {
      // enable this to give the event an ID
      options.action_call ||= `${this.id}_exec_${Math.floor(Math.random() * 9999)}`
      if (!this.graph) throw new NullGraphError()

      this.graph.nodes_executing[this.id] = true
      this.onExecute(param, options)
      this.graph.nodes_executing[this.id] = false

      // save execution/action ref
      this.exec_version = this.graph.iteration
      if (options.action_call) {
        this.action_call = options.action_call
        this.graph.nodes_executedAction[this.id] = options.action_call
      }
    }
    // the nFrames it will be used (-- each step), means "how old" is the event
    this.execute_triggered = 2
    this.onAfterExecuteNode(param, options)
  }

  /**
   * Triggers an action, wrapped by logics to control execution flow
   * @param action name
   */
  actionDo(
    action: string,
    param: unknown,
    options: { action_call?: string } | undefined
  ): void {
    options ||= {}
    if (this.onAction) {
      // enable this to give the event an ID
      options.action_call ||= `${this.id}_${action || 'action'}_${Math.floor(Math.random() * 9999)}`
      if (!this.graph) throw new NullGraphError()

      this.graph.nodes_actioning[this.id] = action || 'actioning'
      this.onAction(action, param, options)
      this.graph.nodes_actioning[this.id] = false

      // save execution/action ref
      if (options.action_call) {
        this.action_call = options.action_call
        this.graph.nodes_executedAction[this.id] = options.action_call
      }
    }
    // the nFrames it will be used (-- each step), means "how old" is the event
    this.action_triggered = 2
    this.onAfterExecuteNode(param, options)
  }

  /**
   * Triggers an event in this node, this will trigger any output with the same name
   * @param action name ( "on_play", ... ) if action is equivalent to false then the event is send to all
   */
  trigger(
    action: string,
    param: unknown,
    options: { action_call?: string }
  ): void {
    const { outputs } = this
    if (!outputs.length) {
      return
    }

    if (this.graph) this.graph._last_trigger_time = LiteGraph.getTime()

    for (const [i] of outputs.entries()) {
      const output = legacyArrayItem(outputs, i)
      if (
        !output ||
        output.type !== LiteGraph.EVENT ||
        (action && output.name != action)
      ) {
        continue
      }
      this.triggerSlot(i, param, null, options)
    }
  }

  /**
   * Triggers a slot event in this node: cycle output slots and launch execute/action on connected nodes
   * @param slot the index of the output slot
   * @param link_id [optional] in case you want to trigger and specific output link in a slot
   */
  triggerSlot(
    slot: number | null,
    param: unknown,
    link_id: number | null,
    options?: { action_call?: string }
  ): void {
    options ??= {}
    if (slot == null) {
      console.error('slot must be a number')
      return
    }

    if (typeof slot !== 'number')
      console.warn(
        "slot must be a number, use node.trigger('name') if you want to use a string"
      )

    const output = legacyArrayItem(this.outputs, slot)
    if (!output) return

    if (!this.graph) throw new NullGraphError()
    const links = outputLinks(this.graph, this.id, slot)
    if (!links.length) return

    this.graph._last_trigger_time = LiteGraph.getTime()

    // for every link attached here
    for (const link_info of links) {
      // to skip links
      if (link_id != null && link_id != link_info.id) continue

      link_info._last_time = LiteGraph.getTime()
      const node = this.graph.getNodeById(link_info.target_id)
      // node not found?
      if (!node) continue

      if (node.mode === LGraphEventMode.ON_TRIGGER) {
        // generate unique trigger ID if not present
        if (!options.action_call)
          options.action_call = `${this.id}_trigg_${Math.floor(Math.random() * 9999)}`
        // -- wrapping node.onExecute(param); --
        node.doExecute(param, options)
      } else if (node.onAction) {
        // generate unique action ID if not present
        if (!options.action_call)
          options.action_call = `${this.id}_act_${Math.floor(Math.random() * 9999)}`
        // pass the action name
        const target_connection = node.inputs[link_info.target_slot]
        node.actionDo(target_connection.name, param, options)
      }
    }
  }

  /**
   * clears the trigger slot animation
   * @param slot the index of the output slot
   * @param link_id [optional] in case you want to trigger and specific output link in a slot
   */
  clearTriggeredSlot(slot: number, link_id: number | null): void {
    const output = legacyArrayItem(this.outputs, slot)
    if (!output) return

    if (!this.graph) throw new NullGraphError()

    // for every link attached here
    for (const link_info of outputLinks(this.graph, this.id, slot)) {
      // to skip links
      if (link_id != null && link_id != link_info.id) continue

      link_info._last_time = 0
    }
  }

  /**
   * changes node size and triggers callback
   */
  setSize(size: Size): void {
    this.size = size
    this.onResize?.(this.size)
  }

  /**
   * Expands the node size to fit its content.
   */
  expandToFitContent(): void {
    const newSize = this.computeSize()
    this.setSize([
      Math.max(this.size[0], newSize[0]),
      Math.max(this.size[1], newSize[1])
    ])
  }

  /**
   * add a new property to this node
   * @param type string defining the output type ("vec3","number",...)
   * @param extra_info this can be used to have special properties of the property (like values, etc)
   */
  addProperty(
    name: string,
    default_value: NodeProperty | undefined,
    type?: string,
    extra_info?: Partial<INodePropertyInfo>
  ): INodePropertyInfo {
    const o: INodePropertyInfo = { name, type, default_value }
    if (extra_info) Object.assign(o, extra_info)

    this.properties_info.push(o)
    this.properties[name] = default_value
    return o
  }

  /**
   * add a new output slot to use in this node
   * @param type string defining the output type ("vec3","number",...)
   * @param extra_info this can be used to have special properties of an output (label, special color, position, etc)
   */
  addOutput<TProperties extends Partial<INodeOutputSlot>>(
    name: string,
    type: ISlotType,
    extra_info?: TProperties
  ): INodeOutputSlot & TProperties {
    // Legacy save-and-re-add patterns pass a stale `links` mirror; drop it so
    // Object.assign cannot hit the deprecated prototype accessor.
    const { links: _staleLinks, ...extraProps } = { ...extra_info }
    const output = Object.assign(
      new NodeOutputSlot({ name, type }, this),
      extraProps
    ) as NodeOutputSlot & TProperties

    this.outputs.push(output)
    const added = output
    this.onOutputAdded?.(added)

    if (LiteGraph.auto_load_slot_types)
      LiteGraph.registerNodeAndSlotType(this, type, true)

    this.expandToFitContent()
    this.setDirtyCanvas(true, true)
    return added
  }

  /**
   * remove an existing output slot
   */
  removeOutput(slot: number): void {
    // Only disconnect if node is part of a graph
    if (this.graph) {
      this.disconnectOutput(slot)
    }
    const { outputs } = this
    const previousNames = this.graph ? readOutputNames(this.graph, this) : []
    outputs.splice(slot, 1)

    // Only update link indices if node is part of a graph. Ascending order:
    // each decrement re-keys the link to an already-processed slot index.
    if (this.graph) {
      for (let oldSlot = slot + 1; oldSlot <= outputs.length; ++oldSlot) {
        for (const link of outputLinks(this.graph, this.id, oldSlot)) {
          link.origin_slot--
        }
      }
    }
    if (this.graph) {
      for (const floatingLink of this.graph.floatingLinks.values()) {
        if (
          floatingLink.origin_id === this.id &&
          floatingLink.origin_slot > slot
        )
          floatingLink.origin_slot--
      }
      followOutputMoves(
        this.graph,
        this,
        previousNames,
        outputs.map((_, index) => (index < slot ? index : index + 1))
      )
    }

    this.onOutputRemoved?.(slot)
    this.setDirtyCanvas(true, true)
  }

  /**
   * add a new input slot to use in this node
   * @param type string defining the input type ("vec3","number",...), it its a generic one use 0
   * @param extra_info this can be used to have special properties of an input (label, color, position, etc)
   */
  addInput<TProperties extends Partial<INodeInputSlot>>(
    name: string,
    type: ISlotType,
    extra_info?: TProperties
  ): INodeInputSlot & TProperties {
    type ||= 0

    // Legacy save-and-re-add patterns pass a stale `link` mirror; drop it so
    // Object.assign cannot hit the deprecated prototype accessor.
    const { link: _staleLink, ...extraProps } = { ...extra_info }
    const input = Object.assign(
      new NodeInputSlot({ name, type }, this),
      extraProps
    ) as NodeInputSlot & TProperties

    this.inputs.push(input)
    const added = input
    this.expandToFitContent()

    this.onInputAdded?.(added)
    LiteGraph.registerNodeAndSlotType(this, type)

    this.setDirtyCanvas(true, true)
    return added
  }

  /**
   * remove an existing input slot
   */
  removeInput(slot: number): void {
    const { graph, inputs } = this
    const slotInfo = legacyArrayItem(inputs, slot)
    if (!slotInfo) return

    if (graph) {
      const previous = captureInputLayout(this)
      const nextInputs = [...previous.inputs]
      nextInputs.splice(slot, 1)
      const removedFloating = slotFloatingLinks(graph, 'input', this.id, slot)
      const result = replaceNodeInputs(
        this,
        previous,
        nextInputs,
        previous.links,
        true
      )
      if (!result.ok) return
      for (const floatingLink of removedFloating) {
        if (graph.floatingLinks.get(floatingLink.id) === floatingLink)
          graph.removeFloatingLink(floatingLink)
      }
      for (const floatingLink of graph.floatingLinks.values()) {
        if (
          floatingLink.target_id === this.id &&
          floatingLink.target_slot > slot
        )
          floatingLink.target_slot--
      }
    } else {
      inputs.splice(slot, 1)
    }
    this.onInputRemoved?.(slot, slotInfo)
    this.setDirtyCanvas(true, true)
  }

  /**
   * computes the minimum size of a node according to its inputs and output slots
   * @returns the total size
   */
  computeSize(out?: Size): Size {
    const ctorSize = this.constructor.size
    if (ctorSize) return [ctorSize[0], ctorSize[1]]

    const { outputs, widgets } = this
    const inputs = this.inputs.filter(
      (input) => !isHiddenAutogrowGroupInput(this, input)
    )
    let rows = Math.max(
      inputs.filter((input) => !isWidgetInputSlot(input)).length,
      outputs.length
    )
    const size = out ?? [0, 0]
    rows = Math.max(rows, 1)
    const font_size = LiteGraph.NODE_TEXT_SIZE

    const padLeft = LiteGraph.NODE_TITLE_HEIGHT
    const padRight = padLeft * 0.33
    const title_width =
      padLeft + compute_text_size(this.title, this.titleFontStyle) + padRight
    let input_width = 0
    let widgetWidth = 0
    let output_width = 0

    for (const input of inputs) {
      const text = input.label || input.localized_name || input.name || ''
      const text_width = compute_text_size(text, this.innerFontStyle)
      if (isWidgetInputSlot(input)) {
        const widget = this.getWidgetFromSlot(input)
        if (widget && !this.isWidgetRowVisible(widget)) continue

        if (text_width > widgetWidth) widgetWidth = text_width
      } else {
        if (text_width > input_width) input_width = text_width
      }
    }

    for (const output of outputs) {
      const text = output.label || output.localized_name || output.name || ''
      const text_width = compute_text_size(text, this.innerFontStyle)
      if (output_width < text_width) output_width = text_width
    }

    const minWidth = LiteGraph.NODE_WIDTH * (widgets?.length ? 1.5 : 1)
    const centerPadding = input_width && output_width ? 5 : 0
    const slotsWidth =
      input_width +
      output_width +
      2 * LiteGraph.NODE_SLOT_HEIGHT +
      centerPadding

    const widgetMargin =
      BaseWidget.margin + BaseWidget.arrowMargin + BaseWidget.arrowWidth
    const widgetPadding = BaseWidget.minValueWidth + 2 * widgetMargin
    if (widgetWidth) widgetWidth += widgetPadding

    size[0] = Math.max(slotsWidth, widgetWidth, title_width, minWidth)
    size[1] =
      (this.constructor.slot_start_y || 0) + rows * LiteGraph.NODE_SLOT_HEIGHT

    let widgets_height = 0
    if (widgets?.length) {
      for (const widget of widgets) {
        if (!this.isWidgetRowVisible(widget)) continue

        const sizing = getWidgetSizing(widget, this, size[0])
        const widget_height = sizing
          ? minRowHeight(sizing)
          : LiteGraph.NODE_WIDGET_HEIGHT
        if (sizing?.kind === 'growable') {
          const { minWidth } = sizing
          const widgetWidth = minWidth + widgetPadding
          if (widgetWidth > size[0]) size[0] = widgetWidth
        }
        widgets_height += widget_height + LiteGraph.NODE_WIDGET_GAP
      }
      widgets_height += 8
    }

    if (this.widgets_up) size[1] = Math.max(size[1], widgets_height)
    else if (this.widgets_start_y != null)
      size[1] = Math.max(size[1], widgets_height + this.widgets_start_y)
    else size[1] += widgets_height

    function compute_text_size(text: string | undefined, fontStyle: string) {
      const value = text ?? ''
      return (
        canvasClass._measureText?.(value, fontStyle) ??
        font_size * value.length * 0.6
      )
    }

    if (this.constructor.min_height && size[1] < this.constructor.min_height) {
      size[1] = this.constructor.min_height
    }

    size[1] += 6

    return size
  }

  inResizeCorner(canvasX: number, canvasY: number): boolean {
    const rows = this.outputs.length
    const outputs_offset =
      (this.constructor.slot_start_y || 0) + rows * LiteGraph.NODE_SLOT_HEIGHT
    const size = this.renderingSize
    return isInRectangle(
      canvasX,
      canvasY,
      this.pos[0] + size[0] - 15,
      this.pos[1] + Math.max(size[1] - 15, outputs_offset),
      20,
      20
    )
  }

  /**
   * Returns which resize corner the point is over, if any.
   * @param canvasX X position in canvas coordinates
   * @param canvasY Y position in canvas coordinates
   * @returns The compass corner the point is in, otherwise `undefined`.
   */
  findResizeDirection(
    canvasX: number,
    canvasY: number
  ): CompassCorners | undefined {
    if (this.resizable === false) return

    const { boundingRect } = this
    if (!boundingRect.containsXy(canvasX, canvasY)) return

    // Check corners first (they take priority over edges)
    return boundingRect.findContainingCorner(
      canvasX,
      canvasY,
      LGraphNode.resizeHandleSize
    )
  }

  /**
   * returns all the info available about a property of this node.
   * @param property name of the property
   * @returns the object with all the available info
   */
  getPropertyInfo(property: string): INodePropertyInfo & { type: string } {
    let info: INodePropertyInfo | null = null

    // there are several ways to define info about a property
    // legacy mode
    const { properties_info } = this
    for (const propInfo of properties_info) {
      if (propInfo.name == property) {
        info = propInfo
        break
      }
    }
    // litescene mode using the constructor
    const constructorProperties = this.constructor as unknown as Record<
      string,
      unknown
    >
    const constructorProperty = constructorProperties[`@${property}`]
    if (isNodePropertyInfo(constructorProperty)) info = constructorProperty

    const widgetInfo = this.constructor.widgets_info?.[property]
    if (isNodePropertyInfo(widgetInfo)) info = widgetInfo

    // litescene mode using the constructor
    if (!info && this.onGetPropertyInfo) {
      info = this.onGetPropertyInfo(property)
    }

    const type =
      info?.widget == 'combo'
        ? 'enum'
        : info?.type || typeof this.properties[property]

    return { ...info, type }
  }

  addWidget<Type extends TWidgetType>(
    type: Type,
    name: string,
    value: WidgetTypeMap[Type]['value'],
    callback: IBaseWidget['callback'] | string | null,
    options?: IWidgetOptions | string
  ): WidgetTypeMap[Type] | IBaseWidget {
    this.widgets ||= []

    if (!options && callback && typeof callback === 'object') {
      options = callback
      callback = null
    }

    options ||= {}
    if (typeof options === 'string') options = { property: options }

    if (callback && typeof callback === 'string') {
      options.property = callback
      callback = null
    }

    const w: IBaseWidget & { type: Type } = {
      type: type.toLowerCase() as Type,
      name: name,
      value: value,
      callback: typeof callback !== 'function' ? undefined : callback,
      options,
      y: 0
    }

    if (w.options.y !== undefined) {
      w.y = w.options.y
    }

    if (!callback && !w.options.callback && !w.options.property) {
      console.warn(
        'LiteGraph addWidget(...) without a callback or property assigned'
      )
    }
    if (type == 'combo' && !w.options.values) {
      throw "LiteGraph addWidget('combo',...) requires to pass values in options: { values:['red','blue'] }"
    }

    const widget = this.addCustomWidget(w)
    this.expandToFitContent()
    return widget
  }

  addCustomWidget<TPlainWidget extends IBaseWidget>(
    custom_widget: TPlainWidget
  ): TPlainWidget | WidgetTypeMap[TPlainWidget['type']] {
    this.widgets ||= []
    const widget = toConcreteWidget(custom_widget, this)
    this.widgets.push(widget)

    if (!this.widgets.includes(widget)) return widget

    if (this.id !== UNASSIGNED_NODE_ID && isNodeBindable(widget)) {
      widget.setNodeId(this.id)
    }

    return widget
  }

  /**
   * Adds an icon button to the node header. Vue nodes render only buttons
   * with an `iconClass`; pass `label` to name the button for screen readers.
   */
  addTitleButton(options: LGraphButtonOptions): LGraphButton {
    const button = new LGraphButton(options)
    this.title_buttons.push(button)
    return button
  }

  onTitleButtonClick(button: LGraphButton, canvas: LGraphCanvas): void {
    // Dispatch event for button click
    canvas.dispatch('litegraph:node-title-button-clicked', {
      node: this,
      button: button
    })
  }

  removeWidget(widget: IBaseWidget): void {
    if (!this.widgets) {
      console.error('removeWidget called on node without widgets')
      return
    }

    const widgetIndex = this.widgets.indexOf(widget)
    if (widgetIndex === -1) {
      console.error('Widget not found on this node')
      return
    }
    const id = widget.widgetId

    // Clean up slot references to prevent memory leaks
    for (const input of this.inputs) {
      if (input._widget === widget) {
        input._widget = undefined
        input.widget = undefined
        input.pos = undefined
      }
    }

    widget.onRemove?.()
    if (id) useWidgetValueStore().deleteWidget(id)
    this.widgets.splice(widgetIndex, 1)
  }

  ensureWidgetRemoved(widget: IBaseWidget): void {
    try {
      this.removeWidget(widget)
    } catch (error) {
      console.error('Failed to remove widget', error)
    }
  }

  move(deltaX: number, deltaY: number): void {
    if (this.pinned) return

    refreshNodeGeometry(this)
    this.pos = [this._pos[0] + deltaX, this._pos[1] + deltaY]
  }

  /**
   * Internal method to measure the node for rendering.  Prefer {@link boundingRect} where possible.
   *
   * Populates {@link out} with the results in graph space.
   * Populates {@link _collapsed_width} with the collapsed width if the node is collapsed.
   * Adjusts for title and collapsed status, but does not call {@link onBounding}.
   * @param out `x, y, width, height` are written to this array.
   * @param ctx The canvas context to use for measuring text.
   */
  measure(out: Rect, ctx?: CanvasRenderingContext2D): void {
    const titleMode = this.title_mode
    const renderTitle =
      titleMode != TitleMode.TRANSPARENT_TITLE &&
      titleMode != TitleMode.NO_TITLE
    const titleHeight = renderTitle ? LiteGraph.NODE_TITLE_HEIGHT : 0

    out[0] = this.pos[0]
    out[1] = this.pos[1] + -titleHeight
    if (!this.flags.collapsed || LiteGraph.vueNodesMode) {
      const size = this.renderingSize
      out[2] = size[0]
      out[3] = size[1] + titleHeight
    } else {
      if (ctx) ctx.font = this.innerFontStyle
      this._collapsed_width = Math.min(
        this.size[0],
        ctx
          ? cachedMeasureText(ctx, this.getTitle() ?? '') +
              LiteGraph.NODE_TITLE_HEIGHT * 2
          : 0
      )
      out[2] = this._collapsed_width || LiteGraph.NODE_COLLAPSED_WIDTH
      out[3] = LiteGraph.NODE_TITLE_HEIGHT
    }
  }

  /**
   * returns the bounding of the object, used for rendering purposes
   * @param out {Rect?} [optional] a place to store the output, to free garbage
   * @param includeExternal {boolean?} [optional] set to true to
   * include the shadow and connection points in the bounding calculation
   * @returns the bounding box in format of [topleft_cornerx, topleft_cornery, width, height]
   */
  getBounding(out?: Rect, includeExternal?: boolean): Rect {
    out ||= [0, 0, 0, 0]

    const rect = includeExternal ? this.renderArea : this.boundingRect
    out[0] = rect[0]
    out[1] = rect[1]
    out[2] = rect[2]
    out[3] = rect[3]

    return out
  }

  /**
   * Calculates the render area of this node, populating both {@link boundingRect} and {@link renderArea}.
   * Called automatically at the start of every frame.
   */
  updateArea(ctx?: CanvasRenderingContext2D): void {
    const bounds = this._boundingRect
    this.measure(bounds, ctx)
    this._measuredPos = [this.pos[0], this.pos[1]]
    this.onBounding?.(bounds)

    const renderArea = this._renderArea
    renderArea.set(bounds)
    // 4 offset for collapsed node connection points
    renderArea[0] -= 4
    renderArea[1] -= 4
    // Add shadow & left offset
    renderArea[2] += 6 + 4
    // Add shadow & top offsets
    renderArea[3] += 5 + 4
  }

  /**
   * checks if a point is inside the shape of a node
   */
  isPointInside(x: number, y: number): boolean {
    if (isInRect(x, y, this.boundingRect)) return true

    for (const badge of this.badges.map(toValue).filter((b) => b.onClick)) {
      if (isInRect(x - this.pos[0], y - this.pos[1], badge.boundingRect))
        return true
    }
    return false
  }

  /**
   * Checks if the provided point is inside this node's collapse button area.
   * @param x X co-ordinate to check
   * @param y Y co-ordinate to check
   * @returns true if the x,y point is in the collapse button area, otherwise false
   */
  isPointInCollapse(x: number, y: number): boolean {
    const squareLength = LiteGraph.NODE_TITLE_HEIGHT
    return isInRectangle(
      x,
      y,
      this.pos[0],
      this.pos[1] - squareLength,
      squareLength,
      squareLength
    )
  }

  /**
   * Returns the input slot at the given position. Uses full 20 height, and approximates the label length.
   * @param pos The graph co-ordinates to check
   * @returns The input slot at the given position if found, otherwise `undefined`.
   */
  getInputOnPos(pos: Point): INodeInputSlot | undefined {
    return getNodeInputOnPos(this, pos[0], pos[1])?.input
  }

  /**
   * Returns the output slot at the given position. Uses full 20x20 box for the slot.
   * @param pos The graph co-ordinates to check
   * @returns The output slot at the given position if found, otherwise `undefined`.
   */
  getOutputOnPos(pos: Point): INodeOutputSlot | undefined {
    return getNodeOutputOnPos(this, pos[0], pos[1])?.output
  }

  /**
   * Returns the input or output slot at the given position.
   *
   * Tries {@link getNodeInputOnPos} first, then {@link getNodeOutputOnPos}.
   * @param pos The graph co-ordinates to check
   * @returns The input or output slot at the given position if found, otherwise `undefined`.
   */
  getSlotOnPos(pos: Point): INodeInputSlot | INodeOutputSlot | undefined {
    if (!isPointInRect(pos, this.boundingRect)) return

    return this.getInputOnPos(pos) ?? this.getOutputOnPos(pos)
  }

  /**
   * @deprecated Use {@link getSlotOnPos} instead.
   * checks if a point is inside a node slot, and returns info about which slot
   * @param x
   * @param y
   * @returns if found the object contains { input|output: slot object, slot: number, link_pos: [x,y] }
   */
  getSlotInPosition(x: number, y: number): IFoundSlot | null {
    const { inputs, outputs } = this

    for (const [i, input] of inputs.entries()) {
      if (isHiddenAutogrowGroupInput(this, input)) continue
      const pos = this.getInputPos(i)
      if (isInRectangle(x, y, pos[0] - 10, pos[1] - 10, 20, 20)) {
        return { input, slot: i, link_pos: pos }
      }
    }

    for (const [i, output] of outputs.entries()) {
      const pos = this.getOutputPos(i)
      if (isInRectangle(x, y, pos[0] - 10, pos[1] - 10, 20, 20)) {
        return { output, slot: i, link_pos: pos }
      }
    }

    return null
  }

  /**
   * Gets the widget on this node at the given co-ordinates.
   * @param canvasX X co-ordinate in graph space
   * @param canvasY Y co-ordinate in graph space
   * @returns The widget found, otherwise `null`
   */
  getWidgetOnPos(
    canvasX: number,
    canvasY: number,
    includeDisabled = false
  ): IBaseWidget | undefined {
    const { widgets, pos, size } = this
    if (!widgets?.length) return

    const x = canvasX - pos[0]
    const y = canvasY - pos[1]
    const nodeWidth = size[0]

    for (const widget of widgets) {
      if (
        (widget.computedDisabled && !includeDisabled) ||
        !this.isWidgetVisible(widget)
      ) {
        continue
      }

      const h =
        widget.computedHeight ??
        widget.computeSize?.(nodeWidth)[1] ??
        LiteGraph.NODE_WIDGET_HEIGHT

      const maybeDOMWidget = widget as { margin?: number }
      const mtop = maybeDOMWidget.margin ?? -2
      const mbot = maybeDOMWidget.margin ?? 2
      const mx = maybeDOMWidget.margin ?? 6

      const w = widget.width || nodeWidth
      if (
        widget.last_y !== undefined &&
        isInRectangle(
          x,
          y,
          mx,
          widget.last_y + mtop,
          w - 2 * mx,
          h - mtop - mbot
        )
      ) {
        return widget
      }
    }
  }

  /**
   * Returns the input slot with a given name (used for dynamic slots), -1 if not found
   * @param name the name of the slot to find
   * @param returnObj if the obj itself wanted
   * @returns the slot (-1 if not found)
   */
  findInputSlot(name: string, returnObj?: false): number
  findInputSlot(name: string, returnObj?: true): INodeInputSlot
  findInputSlot(name: string, returnObj: boolean = false) {
    const { inputs } = this

    for (const [i, input] of inputs.entries()) {
      if (name == input.name) {
        return !returnObj ? i : input
      }
    }
    return -1
  }

  /**
   * returns the output slot with a given name (used for dynamic slots), -1 if not found
   * @param name the name of the slot to find
   * @param returnObj if the obj itself wanted
   * @returns the slot (-1 if not found)
   */
  findOutputSlot(name: string, returnObj?: false): number
  findOutputSlot(name: string, returnObj?: true): INodeOutputSlot
  findOutputSlot(name: string, returnObj: boolean = false) {
    const { outputs } = this

    for (const [i, output] of outputs.entries()) {
      if (name == output.name) {
        return !returnObj ? i : output
      }
    }
    return -1
  }

  /**
   * Finds the first free input slot.
   * @param optsIn
   * @returns The index of the first matching slot, the slot itself if returnObj is true, or -1 if not found.
   */
  findInputSlotFree(
    optsIn?: FindFreeSlotOptions & { returnObj?: false }
  ): number
  findInputSlotFree(
    optsIn?: FindFreeSlotOptions & { returnObj?: true }
  ): INodeInputSlot | -1
  findInputSlotFree(optsIn?: FindFreeSlotOptions) {
    return this._findFreeSlot(this.inputs, true, optsIn)
  }

  /**
   * Finds the first free output slot.
   * @param optsIn
   * @returns The index of the first matching slot, the slot itself if returnObj is true, or -1 if not found.
   */
  findOutputSlotFree(
    optsIn?: FindFreeSlotOptions & { returnObj?: false }
  ): number
  findOutputSlotFree(
    optsIn?: FindFreeSlotOptions & { returnObj?: true }
  ): INodeOutputSlot | -1
  findOutputSlotFree(optsIn?: FindFreeSlotOptions) {
    return this._findFreeSlot(this.outputs, false, optsIn)
  }

  /**
   * Finds the next free slot
   * @param slots The slots to search, i.e. this.inputs or this.outputs
   * @param isInput Whether {@link slots} are inputs (`true`) or outputs (`false`)
   */
  private _findFreeSlot<TSlot extends INodeInputSlot | INodeOutputSlot>(
    slots: TSlot[],
    isInput: boolean,
    options?: FindFreeSlotOptions
  ): TSlot | number {
    const defaults = {
      returnObj: false,
      typesNotAccepted: []
    }
    const opts = Object.assign(defaults, options || {})
    const length = slots.length
    if (!(length > 0)) return -1

    for (let i = 0; i < length; ++i) {
      const slot = legacyArrayItem(slots, i)
      if (!slot) continue
      if (isInput ? this.isInputConnected(i) : this.isOutputConnected(i))
        continue
      if (opts.typesNotAccepted.includes(slot.type)) continue
      return !opts.returnObj ? i : slot
    }
    return -1
  }

  /**
   * findSlotByType for INPUTS
   */
  findInputSlotByType(
    type: ISlotType,
    returnObj?: false,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ): number
  findInputSlotByType(
    type: ISlotType,
    returnObj?: true,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ): INodeInputSlot
  findInputSlotByType(
    type: ISlotType,
    returnObj?: boolean,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ) {
    return this._findSlotByType(
      this.inputs,
      true,
      type,
      returnObj,
      preferFreeSlot,
      doNotUseOccupied
    )
  }

  /**
   * findSlotByType for OUTPUTS
   */
  findOutputSlotByType(
    type: ISlotType,
    returnObj?: false,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ): number
  findOutputSlotByType(
    type: ISlotType,
    returnObj?: true,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ): INodeOutputSlot
  findOutputSlotByType(
    type: ISlotType,
    returnObj?: boolean,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ) {
    return this._findSlotByType(
      this.outputs,
      false,
      type,
      returnObj,
      preferFreeSlot,
      doNotUseOccupied
    )
  }

  /**
   * returns the output (or input) slot with a given type, -1 if not found
   * @param input use inputs instead of outputs
   * @param type the type of the slot to find
   * @param returnObj if the obj itself wanted
   * @param preferFreeSlot if we want a free slot (if not found, will return the first of the type anyway)
   * @returns the slot (-1 if not found)
   */
  findSlotByType(
    input: boolean,
    type: ISlotType,
    returnObj?: false,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ): number
  findSlotByType(
    input: true,
    type: ISlotType,
    returnObj?: true,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ): INodeInputSlot | -1
  findSlotByType(
    input: false,
    type: ISlotType,
    returnObj?: true,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ): INodeOutputSlot | -1
  findSlotByType(
    input: boolean,
    type: ISlotType,
    returnObj?: boolean,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean
  ): number | INodeOutputSlot | INodeInputSlot {
    return input
      ? this._findSlotByType(
          this.inputs,
          true,
          type,
          returnObj,
          preferFreeSlot,
          doNotUseOccupied
        )
      : this._findSlotByType(
          this.outputs,
          false,
          type,
          returnObj,
          preferFreeSlot,
          doNotUseOccupied
        )
  }

  /**
   * Finds a matching slot from those provided, returning the slot itself or its index in {@link slots}.
   * @param slots Slots to search (this.inputs or this.outputs)
   * @param isInput Whether {@link slots} are inputs (`true`) or outputs (`false`)
   * @param type Type of slot to look for
   * @param returnObj If true, returns the slot itself.  Otherwise, the index.
   * @param preferFreeSlot Prefer a free slot, but if none are found, fall back to an occupied slot.
   * @param doNotUseOccupied Do not fall back to occupied slots.
   * @see {findSlotByType}
   * @see {findOutputSlotByType}
   * @see {findInputSlotByType}
   * @returns If a match is found, the slot if returnObj is true, otherwise the index.  If no matches are found, -1
   */
  private _findSlotByType<TSlot extends INodeInputSlot | INodeOutputSlot>(
    slots: TSlot[],
    isInput: boolean,
    type: ISlotType,
    returnObj?: boolean,
    preferFreeSlot?: boolean,
    doNotUseOccupied?: boolean,
    allowed?: (index: number) => boolean
  ): TSlot | number {
    const length = slots.length
    if (!length) return -1

    // Empty string and * match anything (type:  0)
    if (type == '' || type == '*') type = 0
    const sourceTypes = String(type).toLowerCase().split(',')

    // Run the search
    let occupiedSlot: number | TSlot | null = null
    for (let i = 0; i < length; ++i) {
      const slot: TSlot | undefined = slots[i]
      let usable: boolean | undefined
      const mayUse = () => (usable ??= !allowed || allowed(i))
      const destTypes =
        slot.type == '0' || slot.type == '*'
          ? ['0']
          : String(slot.type).toLowerCase().split(',')

      for (const sourceType of sourceTypes) {
        // TODO: Remove _event_ entirely.
        const source = sourceType == '_event_' ? LiteGraph.EVENT : sourceType

        for (const destType of destTypes) {
          const dest = destType == '_event_' ? LiteGraph.EVENT : destType

          if (source == dest || source === '*' || dest === '*') {
            if (!mayUse()) continue
            if (
              preferFreeSlot &&
              (isInput ? this.isInputConnected(i) : this.isOutputConnected(i))
            ) {
              // In case we can't find a free slot.
              occupiedSlot ??= returnObj ? slot : i
              continue
            }
            return returnObj ? slot : i
          }
        }
      }
    }

    return doNotUseOccupied ? -1 : (occupiedSlot ?? -1)
  }

  /**
   * Determines the slot index to connect to when attempting to connect by type.
   * @param findInputs If true, searches for an input.  Otherwise, an output.
   * @param node The node at the other end of the connection.
   * @param slotType The type of slot at the other end of the connection.
   * @param options Search restrictions to adhere to.
   * @param fromSlot This node's slot the link would join; when given, slots the nodes refuse to link it to are skipped.
   * @see {connectByType}
   * @see {connectByTypeOutput}
   */
  findConnectByTypeSlot(
    findInputs: boolean,
    node: LGraphNode | number,
    slotType: ISlotType,
    options?: ConnectByTypeOptions,
    fromSlot?: number | string
  ): number | undefined {
    // LEGACY: Old options names
    if (options && typeof options === 'object') {
      if ('firstFreeIfInputGeneralInCase' in options)
        options.wildcardToTyped = !!options.firstFreeIfInputGeneralInCase
      if ('firstFreeIfOutputGeneralInCase' in options)
        options.wildcardToTyped = !!options.firstFreeIfOutputGeneralInCase
      if ('generalTypeInCase' in options)
        options.typedToWildcard = !!options.generalTypeInCase
    }
    const optsDef: ConnectByTypeOptions = {
      createEventInCase: true,
      wildcardToTyped: true,
      typedToWildcard: true
    }
    const opts = Object.assign(optsDef, options)

    if (!this.graph) throw new NullGraphError()

    if (typeof node === 'number') {
      const nodeById = this.graph.getNodeById(toNodeId(node))
      if (!nodeById) return

      node = nodeById
    }
    const allowed = this._mayLinkOn(node, findInputs, fromSlot)
    const peer = node
    const slots: INodeSlot[] = findInputs ? peer.inputs : peer.outputs
    const find = (type: ISlotType, doNotUseOccupied?: boolean) =>
      peer._findSlotByType(
        slots,
        findInputs,
        type,
        false,
        true,
        doNotUseOccupied,
        allowed
      ) as number
    const slot = find(slotType)
    if (slot >= 0) return slot

    // TODO: Remove or reimpl. events.  WILL CREATE THE onTrigger IN SLOT
    if (opts.createEventInCase && slotType == LiteGraph.EVENT) {
      if (findInputs) return -1
      if (LiteGraph.do_add_triggers_slots) return node.addOnExecutedOutput()
    }

    // connect to the first general output slot if not found a specific type and
    if (opts.typedToWildcard) {
      const generalSlot = find(0, true)
      if (generalSlot >= 0) return generalSlot
    }
    // connect to the first free input slot if not found a specific type and this output is general
    if (
      opts.wildcardToTyped &&
      (slotType == 0 || slotType == '*' || slotType == '')
    ) {
      const opt = { typesNotAccepted: [LiteGraph.EVENT] }
      const nonEventSlot = findInputs
        ? node.findInputSlotFree(opt)
        : node.findOutputSlotFree(opt)
      if (nonEventSlot >= 0) return nonEventSlot
    }
  }

  private _mayLinkOn(
    peer: LGraphNode,
    peerInputs: boolean,
    fromSlot: number | string | undefined
  ): ((index: number) => boolean) | undefined {
    if (fromSlot === undefined) return
    const from =
      typeof fromSlot === 'number'
        ? fromSlot
        : peerInputs
          ? this.findOutputSlot(fromSlot)
          : this.findInputSlot(fromSlot)
    const own: INodeSlot | undefined = peerInputs
      ? legacyArrayItem(this.outputs, from)
      : legacyArrayItem(this.inputs, from)
    if (!own) return
    return (index) => {
      const slot: INodeSlot | undefined = peerInputs
        ? legacyArrayItem(peer.inputs, index)
        : legacyArrayItem(peer.outputs, index)
      if (!slot) return false
      return peerInputs
        ? slotsMayLink([this, peer], slot, own)
        : slotsMayLink([this, peer], own, slot)
    }
  }

  /**
   * Finds the first free output slot with any of the comma-delimited types in {@link type}.
   *
   * If no slots are free, falls back in order to:
   * - The first free wildcard slot
   * - The first occupied slot
   * - The first occupied wildcard slot
   * @param type The {@link ISlotType type} of slot to find
   * @param allowed Skips the slots at the indexes it answers `false` for.
   * @returns The index and slot if found, otherwise `undefined`.
   */
  findOutputByType(
    type: ISlotType,
    allowed?: (index: number) => boolean
  ): { index: number; slot: INodeOutputSlot } | undefined {
    return findFreeSlotOfType(
      this.outputs,
      type,
      (_output, index) =>
        !this.graph || !outputHasLinks(this.graph, this.id, index),
      allowed
    )
  }

  /**
   * Finds the first free input slot with any of the comma-delimited types in {@link type}.
   *
   * If no slots are free, falls back in order to:
   * - The first free wildcard slot
   * - The first occupied slot
   * - The first occupied wildcard slot
   * @param type The {@link ISlotType type} of slot to find
   * @param allowed Skips the slots at the indexes it answers `false` for.
   * @returns The index and slot if found, otherwise `undefined`.
   */
  findInputByType(
    type: ISlotType,
    allowed?: (index: number) => boolean
  ): { index: number; slot: INodeInputSlot } | undefined {
    return findFreeSlotOfType(
      this.inputs,
      type,
      (_input, index) => {
        if (!this.graph) return true
        const link = inputLink(this.graph, this.id, index)
        return link == null || !!link._dragging
      },
      allowed
    )
  }

  /**
   * connect this node output to the input of another node BY TYPE
   * @param slot (could be the number of the slot or the string with the name of the slot)
   * @param target_node the target node
   * @param target_slotType the input slot type of the target node
   * @returns the link_info is created, otherwise null
   */
  connectByType(
    slot: number | string,
    target_node: LGraphNode,
    target_slotType: ISlotType,
    optsIn?: ConnectByTypeOptions
  ): LLink | null {
    const slotIndex = this.findConnectByTypeSlot(
      true,
      target_node,
      target_slotType,
      optsIn,
      slot
    )
    if (slotIndex !== undefined)
      return this.connect(slot, target_node, slotIndex, optsIn?.afterRerouteId)

    // No compatible slot found - connection not possible
    return null
  }

  /**
   * connect this node input to the output of another node BY TYPE
   * @param slot (could be the number of the slot or the string with the name of the slot)
   * @param source_node the target node
   * @param source_slotType the output slot type of the target node
   * @returns the link_info is created, otherwise null
   */
  connectByTypeOutput(
    slot: number | string,
    source_node: LGraphNode,
    source_slotType: ISlotType,
    optsIn?: ConnectByTypeOptions
  ): LLink | null {
    // LEGACY: Old options names
    if (typeof optsIn === 'object') {
      if ('firstFreeIfInputGeneralInCase' in optsIn)
        optsIn.wildcardToTyped = !!optsIn.firstFreeIfInputGeneralInCase
      if ('generalTypeInCase' in optsIn)
        optsIn.typedToWildcard = !!optsIn.generalTypeInCase
    }
    const slotIndex = this.findConnectByTypeSlot(
      false,
      source_node,
      source_slotType,
      optsIn,
      slot
    )
    if (slotIndex !== undefined)
      return source_node.connect(slotIndex, this, slot, optsIn?.afterRerouteId)

    console.error(
      '[connectByType]: no way to connect type:',
      source_slotType,
      'to node:',
      source_node
    )
    return null
  }

  canConnectTo(
    node: NodeLike,
    toSlot: INodeInputSlot | SubgraphIO,
    fromSlot: INodeOutputSlot | SubgraphIO
  ) {
    return (
      this.id !== node.id &&
      LiteGraph.isValidConnection(fromSlot.type, toSlot.type) &&
      slotsMayLink([this, node], toSlot, fromSlot)
    )
  }

  connect(
    slot: number | string,
    target_node: LGraphNode | NodeId | number | null,
    target_slot: number | string,
    afterRerouteId?: RerouteId,
    options?: { requestedId: LinkId }
  ): LLink | null {
    return connect(
      this,
      slot,
      target_node,
      target_slot,
      afterRerouteId,
      options
    )
  }

  connectSlots(
    output: INodeOutputSlot,
    inputNode: LGraphNode,
    input: INodeInputSlot,
    afterRerouteId: RerouteId | undefined,
    options?: ConnectSlotsOptions
  ): LLink | null | undefined {
    const { graph } = this
    if (!graph) throw new NullGraphError()

    return connectSlots(
      graph,
      this,
      output,
      inputNode,
      input,
      afterRerouteId,
      options
    )
  }

  connectFloatingReroute(
    pos: Point,
    slot: INodeInputSlot | INodeOutputSlot,
    afterRerouteId?: RerouteId
  ): Reroute | undefined {
    return connectFloatingReroute(this, pos, slot, afterRerouteId)
  }

  disconnectOutput(slot: string | number, target_node?: LGraphNode): boolean {
    return disconnectOutput(this, slot, target_node)
  }

  disconnectInput(
    slot: number | string,
    keepReroutes?: boolean,
    keepFloatingReroute?: RerouteId
  ): boolean {
    return disconnectInput(this, slot, { keepReroutes, keepFloatingReroute })
  }

  /**
   * @deprecated Use {@link getInputPos} or {@link getOutputPos} instead.
   * returns the center of a connection point in canvas coords
   * @param is_input true if if a input slot, false if it is an output
   * @param slot_number (could be the number of the slot or the string with the name of the slot)
   * @param out [optional] a place to store the output, to free garbage
   * @returns the position
   */
  getConnectionPos(is_input: boolean, slot_number: number, out?: Point): Point {
    out ||= [0, 0]

    const {
      pos: [nodeX, nodeY],
      inputs,
      outputs
    } = this

    if (this.flags.collapsed) {
      const w = this.renderingSize[0]
      out[0] = is_input ? nodeX : nodeX + w
      out[1] = nodeY - LiteGraph.NODE_TITLE_HEIGHT * 0.5
      return out
    }

    // weird feature that never got finished
    if (is_input && slot_number == -1) {
      out[0] = nodeX + LiteGraph.NODE_TITLE_HEIGHT * 0.5
      out[1] = nodeY + LiteGraph.NODE_TITLE_HEIGHT * 0.5
      return out
    }

    // hard-coded pos
    const inputPos = inputs[slot_number]?.pos
    const outputPos = outputs[slot_number]?.pos

    if (is_input && inputPos) {
      out[0] = nodeX + inputPos[0]
      out[1] = nodeY + inputPos[1]
      return out
    } else if (!is_input && outputPos) {
      out[0] = nodeX + outputPos[0]
      out[1] = nodeY + outputPos[1]
      return out
    }

    // default vertical slots
    const offset = LiteGraph.NODE_SLOT_HEIGHT * 0.5
    const slotIndex = is_input
      ? this._defaultVerticalInputs.indexOf(this.inputs[slot_number])
      : this._defaultVerticalOutputs.indexOf(this.outputs[slot_number])

    out[0] = is_input
      ? nodeX + offset
      : nodeX + this.renderingSize[0] + 1 - offset
    out[1] =
      nodeY +
      (slotIndex + 0.7) * LiteGraph.NODE_SLOT_HEIGHT +
      (this.constructor.slot_start_y || 0)
    return out
  }

  /**
   * @internal The inputs that are not positioned with absolute coordinates.
   */
  private get _defaultVerticalInputs() {
    return this.inputs.filter(
      (slot) =>
        !slot.pos &&
        !(this.widgets?.length && isWidgetInputSlot(slot)) &&
        !isHiddenAutogrowGroupInput(this, slot)
    )
  }

  /**
   * @internal The outputs that are not positioned with absolute coordinates.
   */
  private get _defaultVerticalOutputs() {
    return this.outputs.filter((slot: INodeOutputSlot) => !slot.pos)
  }

  /**
   * Get the context needed for slot position calculations
   * @internal
   */
  private _getSlotPositionContext(): SlotPositionContext {
    const size = this.renderingSize
    return {
      nodeX: this.pos[0],
      nodeY: this.pos[1],
      nodeWidth: size[0],
      nodeHeight: size[1],
      collapsed: this.flags.collapsed ?? false,
      collapsedWidth: this._collapsed_width,
      slotStartY: this.constructor.slot_start_y,
      inputs: this.inputs,
      outputs: this.outputs,
      widgets: this.widgets,
      isHiddenInput: (input) => isHiddenAutogrowGroupInput(this, input)
    }
  }

  /**
   * Gets the position of an input slot, in graph co-ordinates.
   *
   * This method is preferred over the legacy {@link getConnectionPos} method.
   * @param slot Input slot index
   * @returns Position of the input slot
   */
  getInputPos(slot: number): Point {
    return getSlotPosition(this, slot, true)
  }

  /**
   * Gets the position of an input slot, in graph co-ordinates.
   * @param input The actual node input object
   * @returns Position of the center of the input slot in graph co-ordinates.
   */
  getInputSlotPos(input: INodeInputSlot): Point {
    return calculateInputSlotPosFromSlot(
      this._getSlotPositionContext(),
      resolveInputSlotView(this.inputs, input)
    )
  }

  /**
   * Gets the position of an output slot, in graph co-ordinates.
   *
   * This method is preferred over the legacy {@link getConnectionPos} method.
   * @param outputSlotIndex Output slot index
   * @returns Position of the output slot
   */
  getOutputPos(outputSlotIndex: SlotIndex): Point {
    return getSlotPosition(this, outputSlotIndex, false)
  }

  /**
   * Get slot position using layout tree if available, fallback to node's position * Unified implementation used by both LitegraphLinkAdapter and useLinkLayoutSync
   * @param slotIndex The slot index
   * @param isInput Whether this is an input slot
   * @returns Position of the slot center in graph coordinates
   */
  getSlotPosition(slotIndex: number, isInput: boolean): Point {
    return getSlotPosition(this, slotIndex, isInput)
  }

  /** @inheritdoc */
  snapToGrid(snapTo: number): boolean {
    if (this.pinned || !snapTo) return false

    refreshNodeGeometry(this)
    const snapped: Point = [this._pos[0], this._pos[1]]
    snapPoint(snapped, snapTo)
    if (snapped[0] === this._pos[0] && snapped[1] === this._pos[1]) return false

    this.pos = snapped
    return true
  }

  /** @see {@link snapToGrid} */
  alignToGrid(): void {
    this.snapToGrid(LiteGraph.CANVAS_GRID_SIZE)
  }

  /* Console output */
  trace(msg: string): void {
    this.console ||= []
    this.console.push(msg)
    const { MAX_CONSOLE } = LGraphNode
    if (MAX_CONSOLE !== undefined && this.console.length > MAX_CONSOLE)
      this.console.shift()
  }

  /* Forces to redraw or the main canvas (LGraphNode) or the bg canvas (links) */
  setDirtyCanvas(dirty_foreground: boolean, dirty_background?: boolean): void {
    if (dirty_foreground && LiteGraph.vueNodesMode) {
      for (const widget of this.widgets ?? []) widget.syncLiveDisabled?.()
    }
    this.graph?.canvasAction((c) =>
      c.setDirty(dirty_foreground, dirty_background)
    )
  }

  loadImage(url: string): HTMLImageElement {
    interface AsyncImageElement extends HTMLImageElement {
      ready?: boolean
    }

    const img: AsyncImageElement = new Image()
    img.src = LiteGraph.node_images_path + url
    img.ready = false

    const dirty = () => this.setDirtyCanvas(true)
    img.addEventListener('load', function (this: AsyncImageElement) {
      this.ready = true
      dirty()
    })
    return img
  }

  /**
   * Allows to get onMouseMove and onMouseUp events even if the mouse is out of focus
   * @deprecated Use {@link LGraphCanvas.pointer} instead.
   */
  captureInput(v: boolean): void {
    warnDeprecated(
      '[DEPRECATED] captureInput will be removed in a future version. Please use LGraphCanvas.pointer (CanvasPointer) instead.'
    )
    if (!this.graph || !this.graph.list_of_graphcanvas) return

    const list = this.graph.list_of_graphcanvas

    for (const c of list) {
      // releasing somebody elses capture?!
      if (!v && c.node_capturing_input != this) continue

      // change
      c.node_capturing_input = v ? this : null
    }
  }

  get collapsed() {
    return !!this.flags.collapsed
  }

  get collapsible() {
    return !this.pinned && this.constructor.collapsable !== false
  }

  /**
   * Toggle node collapse (makes it smaller on the canvas)
   */
  collapse(force?: boolean): void {
    if (!this.collapsible && !force) return
    if (!this.graph) throw new NullGraphError()
    this.graph.incrementVersion()
    this.flags.collapsed = !this.flags.collapsed
    emitNodeFieldWrite(this, {
      field: 'flags.collapsed',
      value: this.flags.collapsed
    })
    this.setDirtyCanvas(true, true)
  }

  /**
   * Toggles advanced mode of the node, showing advanced widgets
   */
  toggleAdvanced() {
    if (!this.hasAdvancedWidgets()) return
    if (!this.graph) throw new NullGraphError()
    this.graph.incrementVersion()
    this.showAdvanced = !this.showAdvanced
    this.expandToFitContent()
    this.setDirtyCanvas(true, true)
  }

  get pinned() {
    return !!this.flags.pinned
  }

  /**
   * Prevents the node being accidentally moved or resized by mouse interaction.
   * Toggles pinned state if no value is provided.
   */
  pin(v?: boolean): void {
    if (!this.graph) throw new NullGraphError()

    this.graph.incrementVersion()
    this.flags.pinned = v ?? !this.flags.pinned
    this.resizable = !this.pinned
    if (!this.pinned) this.flags.pinned = undefined
    emitNodeFieldWrite(this, {
      field: 'flags.pinned',
      value: this.flags.pinned ?? null
    })
  }

  unpin(): void {
    this.pin(false)
  }

  localToScreen(x: number, y: number, dragAndScale: DragAndScale): Point {
    return [
      (x + this.pos[0]) * dragAndScale.scale + dragAndScale.offset[0],
      (y + this.pos[1]) * dragAndScale.scale + dragAndScale.offset[1]
    ]
  }

  get width() {
    return this.renderingSize[0]
  }

  /**
   * Returns the height of the node, including the title bar.
   */
  get height() {
    return LiteGraph.NODE_TITLE_HEIGHT + this.bodyHeight
  }

  /**
   * Returns the height of the node, excluding the title bar.
   */
  get bodyHeight() {
    return this.collapsed ? 0 : this.renderingSize[1]
  }

  drawBadges(ctx: CanvasRenderingContext2D, { gap = 2 } = {}): void {
    const badgeInstances = [
      ...badgeDrawObjects(this, badgeRows(this)),
      ...this.badges.map((badge) =>
        badge instanceof LGraphBadge ? badge : badge()
      )
    ]

    let currentX =
      this.width -
      badgeInstances.reduce((acc, badge) => acc + badge.getWidth(ctx) + gap, 0)
    const y = -(LiteGraph.NODE_TITLE_HEIGHT + gap)

    for (const badge of badgeInstances) {
      badge.draw(ctx, currentX, y - badge.height)
      currentX += badge.getWidth(ctx) + gap
    }
  }

  /**
   * Renders the node's title bar background
   */
  drawTitleBarBackground(
    ctx: CanvasRenderingContext2D,
    {
      scale,
      title_height = LiteGraph.NODE_TITLE_HEIGHT,
      low_quality = false
    }: DrawTitleOptions
  ): void {
    const fgcolor = this.renderingColor
    const shape = this.renderingShape
    const size = this.renderingSize

    if (this.onDrawTitleBar) {
      this.onDrawTitleBar(ctx, title_height, size, scale, fgcolor)
      return
    }

    if (this.title_mode === TitleMode.TRANSPARENT_TITLE) {
      return
    }

    if (this.collapsed) {
      ctx.shadowColor = LiteGraph.DEFAULT_SHADOW_COLOR
    }

    ctx.fillStyle = this.constructor.title_color || fgcolor
    ctx.beginPath()

    if (shape == RenderShape.BOX || low_quality) {
      ctx.rect(0, -title_height, size[0], title_height)
    } else if (shape == RenderShape.ROUND || shape == RenderShape.CARD) {
      ctx.roundRect(
        0,
        -title_height,
        size[0],
        title_height,
        this.collapsed
          ? [LiteGraph.ROUND_RADIUS]
          : [LiteGraph.ROUND_RADIUS, LiteGraph.ROUND_RADIUS, 0, 0]
      )
    }
    ctx.fill()
    ctx.shadowColor = 'transparent'
  }

  /**
   * Renders the node's title box, i.e. the dot in front of the title text that
   * when clicked toggles the node's collapsed state. The term `title box` comes
   * from the original LiteGraph implementation.
   */
  drawTitleBox(
    ctx: CanvasRenderingContext2D,
    {
      scale,
      low_quality = false,
      title_height = LiteGraph.NODE_TITLE_HEIGHT,
      box_size = 10
    }: DrawTitleBoxOptions
  ): void {
    const size = this.renderingSize
    const shape = this.renderingShape

    if (this.onDrawTitleBox) {
      this.onDrawTitleBox(ctx, title_height, size, scale)
      return
    }

    if (
      [RenderShape.ROUND, RenderShape.CIRCLE, RenderShape.CARD].includes(shape)
    ) {
      if (low_quality) {
        ctx.fillStyle = 'black'
        ctx.beginPath()
        ctx.arc(
          title_height * 0.5,
          title_height * -0.5,
          box_size * 0.5 + 1,
          0,
          Math.PI * 2
        )
        ctx.fill()
      }

      ctx.fillStyle = this.renderingBoxColor
      if (low_quality) {
        ctx.fillRect(
          title_height * 0.5 - box_size * 0.5,
          title_height * -0.5 - box_size * 0.5,
          box_size,
          box_size
        )
      } else {
        ctx.beginPath()
        ctx.arc(
          title_height * 0.5,
          title_height * -0.5,
          box_size * 0.5,
          0,
          Math.PI * 2
        )
        ctx.fill()
      }
    } else {
      if (low_quality) {
        ctx.fillStyle = 'black'
        ctx.fillRect(
          (title_height - box_size) * 0.5 - 1,
          (title_height + box_size) * -0.5 - 1,
          box_size + 2,
          box_size + 2
        )
      }
      ctx.fillStyle = this.renderingBoxColor
      ctx.fillRect(
        (title_height - box_size) * 0.5,
        (title_height + box_size) * -0.5,
        box_size,
        box_size
      )
    }
  }

  /**
   * Renders the node's title text.
   */
  drawTitleText(
    ctx: CanvasRenderingContext2D,
    {
      scale,
      default_title_color,
      low_quality = false,
      title_height = LiteGraph.NODE_TITLE_HEIGHT
    }: DrawTitleTextOptions
  ): void {
    const size = this.renderingSize
    const selected = isDrawnEmphasized(this)

    if (this.onDrawTitleText) {
      this.onDrawTitleText(
        ctx,
        title_height,
        size,
        scale,
        this.titleFontStyle,
        selected
      )
      return
    }

    // Don't render title text if low quality
    if (low_quality) {
      return
    }

    ctx.font = this.titleFontStyle
    const title =
      (this.getTitle() ?? `❌ ${this.type}`) + (this.pinned ? '📌' : '')
    if (title) {
      if (selected) {
        ctx.fillStyle = LiteGraph.NODE_SELECTED_TITLE_COLOR
      } else {
        ctx.fillStyle = this.constructor.title_text_color || default_title_color
      }

      // Calculate available width for title
      let availableWidth = size[0] - title_height * 2 // Basic margins

      // Subtract space for title buttons
      if (this.title_buttons.length > 0) {
        let buttonsWidth = 0
        const savedFont = ctx.font // Save current font
        for (const button of this.title_buttons) {
          if (button.visible) {
            buttonsWidth += button.getWidth(ctx) + 2 // button width + gap
          }
        }
        ctx.font = savedFont // Restore font after button measurements
        if (buttonsWidth > 0) {
          buttonsWidth -= 20 // Reduce by empty padding
          availableWidth -= buttonsWidth
        }
      }

      // Truncate title if needed
      let displayTitle = title

      if (this.collapsed) {
        // For collapsed nodes, limit to 20 chars as before
        displayTitle = title.substr(0, 20)
      } else if (availableWidth > 0) {
        // For regular nodes, truncate based on available width
        displayTitle = truncateText(ctx, title, availableWidth)
      }

      ctx.textAlign = 'left'
      ctx.fillText(
        displayTitle,
        title_height,
        LiteGraph.NODE_TITLE_TEXT_Y - title_height
      )
    }
  }

  /**
   * Attempts to gracefully bypass this node in all of its connections by reconnecting all links.
   *
   * Each input is checked against each output.  This is done on a matching index basis, i.e. input 3 -> output 3.
   * If there are any input links remaining,
   * and {@link flags}.{@link INodeFlags.keepAllLinksOnBypass keepAllLinksOnBypass} is `true`,
   * each input will check for outputs that match, and take the first one that matches
   * `true`: Try the index matching first, then every input to every output.
   * `false`: Only matches indexes, e.g. input 3 to output 3.
   *
   * If {@link flags}.{@link INodeFlags.keepAllLinksOnBypass keepAllLinksOnBypass} is `undefined`, it will fall back to
   * the static {@link keepAllLinksOnBypass}.
   * @returns `true` if any new links were established, otherwise `false`.
   * @todo Decision: Change API to return array of new links instead?
   */
  connectInputToOutput(): boolean | undefined {
    const { inputs, outputs, graph } = this
    if (!graph) throw new NullGraphError()

    const nodeId = this.id
    let madeAnyConnections = false

    // First pass: only match exactly index-to-index
    for (const [index, input] of inputs.entries()) {
      const output = legacyArrayItem(outputs, index)
      if (!output || !LiteGraph.isValidConnection(input.type, output.type))
        continue

      const inLink = inputLink(graph, nodeId, index)
      if (!inLink) continue
      const inNode = graph.getNodeById(inLink.origin_id)
      if (!inNode) continue

      bypassAllLinks(index, inNode, inLink, graph)
    }
    // Configured to only use index-to-index matching
    if (!(this.flags.keepAllLinksOnBypass ?? LGraphNode.keepAllLinksOnBypass))
      return madeAnyConnections

    // Second pass: match any remaining links
    for (const [inputIndex, input] of inputs.entries()) {
      const inLink = inputLink(graph, nodeId, inputIndex)
      if (!inLink) continue
      const inNode = graph.getNodeById(inLink.origin_id)
      if (!inNode) continue

      for (const [outIndex, output] of outputs.entries()) {
        if (!LiteGraph.isValidConnection(input.type, output.type)) continue

        bypassAllLinks(outIndex, inNode, inLink, graph)
        break
      }
    }
    return madeAnyConnections

    function bypassAllLinks(
      outputIndex: number,
      inNode: LGraphNode,
      inLink: LLink,
      graph: LGraph
    ) {
      const outLinks = outputLinks(graph, nodeId, outputIndex)
      if (!outLinks.length) return

      for (const outLink of outLinks) {
        const outNode = graph.getNodeById(outLink.target_id)
        if (!outNode) continue

        const result = inNode.connect(
          inLink.origin_slot,
          outNode,
          outLink.target_slot,
          inLink.parentId
        )
        madeAnyConnections ||= !!result
      }
    }
  }

  /**
   * Returns `true` if the widget is visible, otherwise `false`.
   */
  isWidgetVisible(widget: IBaseWidget): boolean {
    return (
      !this.collapsed &&
      isWidgetVisibleOnSurface(
        widget.visibility ?? deriveWidgetVisibility(widget),
        'canvas',
        { showAdvanced: this.showAdvanced ?? false }
      )
    )
  }

  /**
   * Returns `true` when the widget's layout row renders on the legacy canvas.
   * A connection-suppressed widget keeps its row — anchoring the connected
   * slot dot and the widget name — even though its control is not rendered;
   * see {@link isWidgetVisible}.
   */
  isWidgetRowVisible(widget: IBaseWidget): boolean {
    return (
      !this.collapsed &&
      occupiesCanvasRow(widget.visibility ?? deriveWidgetVisibility(widget), {
        showAdvanced: this.showAdvanced ?? false
      })
    )
  }

  /**
   * Returns all widgets that should participate in layout calculations.
   * Filters out hidden widgets only (not collapsed/advanced). A
   * connection-suppressed widget stays in layout so its row keeps anchoring
   * the connected input slot.
   */
  getLayoutWidgets(): IBaseWidget[] {
    return (
      this.widgets?.filter((widget) => {
        const { surfaces, suppression } =
          widget.visibility ?? deriveWidgetVisibility(widget)
        return !suppression.byExtension && surfaces.canvas !== 'never'
      }) ?? []
    )
  }

  /**
   * Returns `true` if the node has any widgets gated behind the legacy
   * canvas advanced toggle.
   */
  hasAdvancedWidgets(): boolean {
    return (
      this.widgets?.some(
        (w) =>
          (w.visibility ?? deriveWidgetVisibility(w)).surfaces.canvas ===
          'advanced'
      ) ?? false
    )
  }

  /**
   * An upstream link satisfying a widget's input suppresses the widget's
   * control on every rendering surface. A promoted host widget has its own
   * visibility component, so suppressing an interior widget fed by the
   * subgraph boundary leaves the host visible.
   */
  updateComputedDisabled() {
    const { widgets } = this
    if (!widgets) return
    for (const widget of widgets) {
      const slot = this.getSlotFromWidget(widget)
      const connected =
        !!slot && this.isInputConnected(this.inputs.indexOf(slot))
      widget.computedDisabled = widget.disabled || connected
      widget.connectionSuppressed = connected
    }
  }

  drawWidgets(
    ctx: CanvasRenderingContext2D,
    { lowQuality = false, editorAlpha = 1 }: DrawWidgetsOptions
  ): void {
    if (!this.widgets) return

    const nodeWidth = this.renderingSize[0]
    const { widgets } = this
    const H = LiteGraph.NODE_WIDGET_HEIGHT
    const showText = !lowQuality
    ctx.save()
    ctx.globalAlpha = editorAlpha

    this.updateComputedDisabled()
    for (const widget of widgets) {
      if (!this.isWidgetRowVisible(widget)) continue

      const { y } = widget
      widget.last_y = y
      const width = widget.width || nodeWidth

      if (widget.connectionSuppressed) {
        if (showText) {
          ctx.globalAlpha *= 0.5
          toConcreteWidget(widget, this, false)?.drawSuppressedRowLabel(ctx, {
            width
          })
          ctx.globalAlpha = editorAlpha
        }
        continue
      }

      const outlineColor =
        (widget.visibility ?? deriveWidgetVisibility(widget)).surfaces
          .canvas === 'advanced'
          ? LiteGraph.WIDGET_ADVANCED_OUTLINE_COLOR
          : LiteGraph.WIDGET_OUTLINE_COLOR

      ctx.strokeStyle = outlineColor
      ctx.fillStyle = '#222'
      ctx.textAlign = 'left'
      if (widget.computedDisabled) ctx.globalAlpha *= 0.5

      if (typeof widget.draw === 'function') {
        widget.draw(ctx, this, width, y, H, lowQuality)
      } else {
        legacyValue(toConcreteWidget(widget, this, false))?.drawWidget(ctx, {
          width,
          showText
        })
      }
      ctx.globalAlpha = editorAlpha
    }
    ctx.restore()
  }

  /**
   * When {@link LGraphNode.collapsed} is `true`, this method draws the node's collapsed slots.
   */
  drawCollapsedSlots(ctx: CanvasRenderingContext2D): void {
    this._concreteInputs.find((slot) => slot?.isConnected)?.drawCollapsed(ctx)
    this._concreteOutputs.find((slot) => slot.isConnected)?.drawCollapsed(ctx)
  }

  get slots(): (INodeInputSlot | INodeOutputSlot)[] {
    return [...this.inputs, ...this.outputs]
  }

  private _measureSlot(
    slot: NodeInputSlot | NodeOutputSlot,
    slotIndex: number,
    isInput: boolean
  ): void {
    const pos = isInput
      ? this.getInputPos(slotIndex)
      : this.getOutputPos(slotIndex)

    slot.boundingRect[0] = pos[0] - LiteGraph.NODE_SLOT_HEIGHT * 0.5
    slot.boundingRect[1] = pos[1] - LiteGraph.NODE_SLOT_HEIGHT * 0.5
    slot.boundingRect[2] = slot.isWidgetInputSlot
      ? BaseWidget.margin
      : LiteGraph.NODE_SLOT_HEIGHT
    slot.boundingRect[3] = LiteGraph.NODE_SLOT_HEIGHT
  }

  private _measureSlots(): ReadOnlyRect | null {
    const slots: (NodeInputSlot | NodeOutputSlot)[] = []

    for (const [slotIndex, slot] of this._concreteInputs.entries()) {
      if (!slot) continue
      if (this.widgets?.length && isWidgetInputSlot(slot)) continue
      if (isHiddenAutogrowGroupInput(this, slot)) continue

      this._measureSlot(slot, slotIndex, true)
      slots.push(slot)
    }
    for (const [slotIndex, slot] of this._concreteOutputs.entries()) {
      this._measureSlot(slot, slotIndex, false)
      slots.push(slot)
    }

    return slots.length ? createBounds(slots, 0) : null
  }

  private _getMouseOverSlot(
    slot: NodeInputSlot | NodeOutputSlot
  ): INodeSlot | null {
    const isInput = slot instanceof NodeInputSlot
    const mouseOverId = this.mouseOver?.[isInput ? 'inputId' : 'outputId'] ?? -1
    if (mouseOverId === -1) {
      return null
    }
    return isInput ? this.inputs[mouseOverId] : this.outputs[mouseOverId]
  }

  private _isMouseOverSlot(slot: NodeInputSlot | NodeOutputSlot): boolean {
    return this._getMouseOverSlot(slot) === slot
  }

  private _isMouseOverWidget(widget: IBaseWidget | undefined): boolean {
    if (!widget) return false
    return this.mouseOver?.overWidget === widget
  }

  /**
   * Returns the input slot that is associated with the given widget.
   */
  getSlotFromWidget(
    widget: IBaseWidget | undefined
  ): INodeInputSlot | undefined {
    if (!widget) return
    const inputs: (INodeInputSlot | undefined)[] = this.inputs
    return inputs.find(
      (slot) =>
        slot && isWidgetInputSlot(slot) && slot.widget.name === widget.name
    )
  }

  /**
   * Returns the widget that is associated with the given input slot.
   */
  getWidgetFromSlot(slot: INodeInputSlot): IBaseWidget | undefined {
    if (!isWidgetInputSlot(slot)) return
    return this.widgets?.find((w) => w.name === slot.widget.name)
  }

  /**
   * Draws the node's input and output slots.
   */
  drawSlots(
    ctx: CanvasRenderingContext2D,
    {
      fromSlot,
      fromNode,
      colorContext,
      editorAlpha,
      lowQuality
    }: DrawSlotsOptions
  ) {
    const mayLink = (slot: NodeInputSlot | NodeOutputSlot) =>
      !fromSlot ||
      !fromNode ||
      (slot instanceof NodeInputSlot
        ? slotsMayLink([this, fromNode], slot, fromSlot)
        : slotsMayLink([this, fromNode], fromSlot, slot))
    for (const slot of [...this._concreteInputs, ...this._concreteOutputs]) {
      if (!slot) continue
      if (
        slot instanceof NodeInputSlot &&
        isHiddenAutogrowGroupInput(this, slot)
      )
        continue
      const isValidTarget =
        fromSlot && slot.isValidTarget(fromSlot) && mayLink(slot)
      const isMouseOverSlot = this._isMouseOverSlot(slot)

      const isValid = !fromSlot || isValidTarget
      const highlight = isValid && isMouseOverSlot

      if (
        isMouseOverSlot ||
        isValidTarget ||
        !slot.isWidgetInputSlot ||
        this._isMouseOverWidget(this.getWidgetFromSlot(slot)) ||
        slot.isConnected ||
        slot.alwaysVisible
      ) {
        ctx.globalAlpha = isValid ? editorAlpha : 0.4 * editorAlpha
        slot.draw(ctx, {
          colorContext,
          lowQuality,
          highlight
        })
      }
    }
  }

  private _arrangeWidgets(widgetStartY: number): void {
    if (!this.widgets || !this.widgets.length) return

    const bodyHeight = this.bodyHeight
    const startY =
      this.widgets_start_y ?? (this.widgets_up ? 0 : widgetStartY) + 2
    const visibleWidgets = this.getLayoutWidgets()
    const sizings = visibleWidgets.map((widget) =>
      getWidgetSizing(widget, this)
    )
    visibleWidgets.forEach((widget, i) =>
      publishWidgetRenderFacts(this, widget, sizings[i])
    )
    const layout = layoutNodeBody(
      bodyHeight,
      startY,
      widgetRowSizings(
        sizings,
        LiteGraph.NODE_WIDGET_HEIGHT,
        LiteGraph.NODE_WIDGET_GAP
      )
    )
    this.freeWidgetSpace = layout.freeSpace
    for (const [i, widget] of visibleWidgets.entries()) {
      const row = layout.rows[i]
      widget.y = row.y
      widget.computedHeight = row.height
    }

    if (!this.graph) return

    if (!LiteGraph.vueNodesMode && layout.contentHeight > bodyHeight) {
      this.setSize([this.size[0], layout.contentHeight])
      this.graph.setDirtyCanvas(false, true)
    }
  }

  /**
   * Arranges the layout of the node's widget input slots.
   */
  private _arrangeWidgetInputSlots(): void {
    if (!this.widgets?.length) return

    // Build a name→widget map for fast lookup.
    const widgetByName = new Map<string, IBaseWidget>()
    for (const w of this.widgets) widgetByName.set(w.name, w)

    // Set widget-backed slot positions from widget Y coordinates.
    // In Vue mode, promoted widget inputs are not rendered as <InputSlot>
    // components (NodeSlots filters them out), so they have no DOM-registered
    // position. input.pos serves as the fallback for getSlotPosition().
    for (const [i, slot] of this._concreteInputs.entries()) {
      if (!slot || !isWidgetInputSlot(slot)) continue

      // Prefer the slot's direct _widget binding (1:1 for promoted inputs).
      // Fall back to name-map lookup for regular nodes without _widget set.
      // Note: the name-map is ambiguous if two promoted inputs share a label;
      // _widget avoids this since it is a direct reference.
      const widget = slot._widget ?? widgetByName.get(slot.widget.name)
      if (!widget) continue

      const offset = LiteGraph.NODE_SLOT_HEIGHT * 0.5
      const x = offset
      const y = widget.y + offset
      if (slot.pos?.[0] !== x || slot.pos[1] !== y) slot.pos = [x, y]
      this._measureSlot(slot, i, true)
    }
  }

  /**
   * @internal Projects input and output descriptors into concrete slot
   * instances, upgrading duck-typed entries in {@link inputs}/{@link outputs}
   * in place so identity-based lookups (e.g. `indexOf(slot)`) keep working.
   * Already-concrete entries are left untouched, so per-frame calls do not
   * invalidate slot-array subscribers.
   */
  _setConcreteSlots(): void {
    const { outputs } = this
    const inputs: (INodeInputSlot | undefined)[] = this.inputs
    this._concreteInputs = inputs.map((slot, i) => {
      if (!slot) return undefined
      const concrete = toClass(NodeInputSlot, slot, this)
      if (concrete !== slot) inputs[i] = concrete
      return concrete
    })
    this._concreteOutputs = outputs.map((slot, i) => {
      const concrete = toClass(NodeOutputSlot, slot, this)
      if (concrete !== slot) outputs[i] = concrete
      return concrete
    })
  }

  /**
   * Arranges node elements in preparation for rendering (slots & widgets).
   */
  arrange(): void {
    const slotsBounds = this._measureSlots()
    const widgetStartY = slotsBounds
      ? slotsBounds[1] + slotsBounds[3] - this.pos[1]
      : 0
    this._arrangeWidgets(widgetStartY)
    this._arrangeWidgetInputSlots()
    this._widgetSlotsDirty = false
  }

  /**
   * Draws a progress bar on the node.
   * @param ctx The canvas context to draw on
   */
  drawProgressBar(ctx: CanvasRenderingContext2D): void {
    const progress = this.progress ?? statusProgress(this)
    if (!progress) return

    const originalFillStyle = ctx.fillStyle
    ctx.fillStyle = 'green'
    ctx.fillRect(0, 0, this.width * progress, 6)
    ctx.fillStyle = originalFillStyle
  }
}

provideGraphNodeGuard((item): item is LGraphNode => item instanceof LGraphNode)

type RegisteredLGraphNode = LGraphNode

declare module '@comfyorg/graph-model/entityRegistry' {
  interface LGraphNode extends RegisteredLGraphNode {}
}
