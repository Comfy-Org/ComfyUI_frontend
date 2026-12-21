import type {
  LGraphCanvas,
  LGraphNode,
} from '@comfyorg/graph-model/entityRegistry'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import {
  ensureUniqueWidgetNames,
  ownedWidgetNameKey,
  widgetId,
  widgetNameKey,
} from '@comfyorg/graph-model/widgetId'
import type {
  IBaseWidget,
  WidgetLayoutSize,
} from '@comfyorg/graph-model/widgets'
import type { WidgetState } from '@comfyorg/graph-model/widgetState'
import type {
  PointTuple as Point,
  SizeTuple as Size,
} from '@comfyorg/shared-frontend-utils/geometry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { reactive } from 'vue'

import { t } from '@/i18n'
import type { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'
import { drawTextInArea } from '@/lib/litegraph/src/draw'
import { Rectangle } from '@/lib/litegraph/src/infrastructure/Rectangle'
import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { cachedMeasureText } from '@/lib/litegraph/src/utils/textMeasureCache'
import type { NodeBindable } from '@/lib/litegraph/src/utils/type'
import {
  controlWidgetId,
  deriveWidgetRenderState,
} from '@/lib/litegraph/src/utils/widget'
import { getWidgetSizing } from '@/lib/litegraph/src/utils/widgetLayout'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import {
  applyLegacyAdvancedWrite,
  applyLegacyCanvasOnlyWrite,
  applyLegacyHiddenWrite,
  deriveWidgetVisibility,
  isLegacyHiddenWidgetType,
  isLegacyWidgetHidingType,
  isWidgetAdvanced,
  isWidgetHidden,
  isWidgetHiddenInPanel,
  setWidgetAdvanced,
  setWidgetHiddenInPanel,
} from '@/types/widgetVisibility'
import type { WidgetVisibilityComponent } from '@/types/widgetVisibility'

export interface DrawWidgetOptions {
  /** The width of the node where this widget will be displayed. */
  width: number
  /** Synonym for "low quality". */
  showText?: boolean
  /** Transient image source for preview widgets rendered on behalf of another node (e.g. subgraph promotion). */
  previewImages?: HTMLImageElement[]
}

interface DrawTruncatingTextOptions extends DrawWidgetOptions {
  /** The canvas context to draw the text on. */
  ctx: CanvasRenderingContext2D
  /** The amount of padding to add to the left of the text. */
  leftPadding?: number
  /** The amount of padding to add to the right of the text. */
  rightPadding?: number
}

const rawOptionsByShim = new WeakMap<object, object>()

function isPlainDataWrite(
  target: object,
  property: string | symbol,
  descriptor: PropertyDescriptor,
): descriptor is PropertyDescriptor & { value: unknown } {
  if (!('value' in descriptor) || typeof property === 'symbol') return false
  const existing = Object.getOwnPropertyDescriptor(target, property)
  if (existing)
    return (
      'value' in existing &&
      existing.writable === true &&
      Object.keys(descriptor).length === 1
    )
  return (
    Object.isExtensible(target) &&
    descriptor.writable === true &&
    descriptor.enumerable === true &&
    descriptor.configurable === true
  )
}

/**
 * Extensions sometimes assign a widget's own options facade back to itself
 * (e.g. `widget.options = widget.options || {}`). Unwrap any shim proxy to its
 * plain target so `_rawOptions` never aliases a proxy, which would make the
 * hidden-mirror write in the `hidden` setter recurse through the set trap.
 */
function unwrapOptionsShim<TOptions extends object>(
  options: TOptions | undefined,
): TOptions | undefined {
  if (!options) return options
  return (rawOptionsByShim.get(options) ?? options) as TOptions
}

type LegacyVisibilityKey = 'hidden' | 'hideInPanel' | 'advanced' | 'canvasOnly'
const LEGACY_VISIBILITY_KEYS: readonly LegacyVisibilityKey[] = [
  'hidden',
  'hideInPanel',
  'advanced',
  'canvasOnly',
]

type BaseWidgetState<TWidget extends IBaseWidget> = WidgetState<
  TWidget['value'],
  TWidget['type'],
  TWidget['options']
>

export interface WidgetEventOptions {
  e: CanvasPointerEvent
  node: LGraphNode
  canvas: LGraphCanvas
}

/** A value write from code rather than a pointer event may lack the event and the canvas. */
export type WidgetValueOptions = Pick<WidgetEventOptions, 'node'> &
  Partial<Pick<WidgetEventOptions, 'e' | 'canvas'>>

export function extensionValue<T>(value: T): T | null | undefined {
  return value
}

type WidgetChangeHook = 'callback' | 'setProperty' | 'onWidgetChanged'

type HookRunner = (
  hook: WidgetChangeHook,
  node: LGraphNode,
  call: () => void,
) => void

const propagateHookFailure: HookRunner = (_hook, _node, call) => call()

const reportedHookFailures = new WeakMap<LGraphNode, Set<WidgetChangeHook>>()

/** Runs an extension's widget-change hook so that its failure is reported once per node and hook, not thrown into the write. */
export const callNodeHook: HookRunner = (hook, node, call) => {
  try {
    call()
  } catch (error) {
    const reported = reportedHookFailures.get(node) ?? new Set()
    if (reported.has(hook)) {
      console.error(error)
      return
    }
    reportedHookFailures.set(node, reported.add(hook))
    reportError(error, {
      surface: 'graph',
      errorType: 'failure_invoking_widget_change_hook',
      context: { hook, nodeType: node.type },
    })
  }
}

/**
 * Reports a widget value that has just changed, as the canvas does: syncs the
 * bound property, calls the widget callback and the node's `onWidgetChanged`,
 * and bumps the graph version. A failing hook throws to the caller unless
 * `runHook` contains it.
 */
export function notifyWidgetValueChanged(
  widget: IBaseWidget,
  value: IBaseWidget['value'],
  oldValue: unknown,
  { e, node, canvas, pos }: WidgetValueOptions & { pos?: Point },
  runHook: HookRunner = propagateHookFailure,
): void {
  syncBoundProperty(widget, value, node, runHook)
  runHook('callback', node, () =>
    widget.callback?.(widget.value, canvas, node, pos, e),
  )
  reportChangeToNode(widget, value, oldValue, node, runHook)
}

/** Reports a committed edit whose callback already ran on each input. */
export function notifyWidgetEditCommitted(
  widget: IBaseWidget,
  value: IBaseWidget['value'],
  oldValue: unknown,
  node: LGraphNode,
): void {
  syncBoundProperty(widget, value, node, callNodeHook)
  reportChangeToNode(widget, value, oldValue, node, callNodeHook)
}

function syncBoundProperty(
  widget: IBaseWidget,
  value: IBaseWidget['value'],
  node: LGraphNode,
  runHook: HookRunner,
) {
  const property = extensionValue(widget.options)?.property
  if (property && node.properties[property] !== undefined) {
    runHook('setProperty', node, () => node.setProperty(property, value))
  }
}

function reportChangeToNode(
  widget: IBaseWidget,
  value: IBaseWidget['value'],
  oldValue: unknown,
  node: LGraphNode,
  runHook: HookRunner,
) {
  runHook('onWidgetChanged', node, () =>
    node.onWidgetChanged?.(
      extensionValue(widget.name) ?? '',
      value,
      oldValue,
      widget,
    ),
  )
  if (node.graph) node.graph.incrementVersion()
}

export interface BaseWidget extends IBaseWidget {}

export abstract class BaseWidget<TWidget extends IBaseWidget = IBaseWidget>
  implements IBaseWidget, NodeBindable
{
  /** From node edge to widget edge */
  static margin = 15
  /** From widget edge to tip of arrow button */
  static arrowMargin = 6
  /** Arrow button width */
  static arrowWidth = 10
  /** Absolute minimum display width of widget values */
  static minValueWidth = 42
  /** Minimum gap between label and value */
  static labelValueGap = 5

  declare computedHeight?: number
  declare serialize?: boolean
  computeLayoutSize?(node: LGraphNode): WidgetLayoutSize

  private _node: LGraphNode
  /** The node that this widget belongs to. */
  get node() {
    return this._node
  }

  private _linkedWidgets?: IBaseWidget[]
  get linkedWidgets(): IBaseWidget[] | undefined {
    return this._linkedWidgets
  }
  set linkedWidgets(value: IBaseWidget[] | undefined) {
    this._linkedWidgets = value
    const graphId = this.node.graph?.rootGraph.id
    const nodeId = this._state.nodeId
    if (!graphId || nodeId === undefined) return
    const id = widgetId(graphId, nodeId, this.name)
    useWidgetValueStore().setWidgetRenderFacts(id, {
      control: controlWidgetId(this, id),
    })
  }
  private _name!: string
  get name(): string {
    return this._name
  }

  set name(value: string) {
    const previous = extensionValue(this._name)
    if (previous == null || previous === value) {
      this._name = value
      return
    }

    const graphId = this.node.graph?.rootGraph.id
    const nodeId = this._state.nodeId
    if (!graphId || nodeId === undefined) {
      this._name = value
      if (graphId && this.node.widgets?.includes(this))
        this.setNodeId(this.node.id)
      return
    }

    const store = useWidgetValueStore()
    const previousId = widgetId(graphId, nodeId, previous)

    const registered = store.getWidget(previousId)
    if (!registered) {
      this._name = value
      return
    }
    if (registered !== this._state) return

    const moved = store.renameWidget(
      previousId,
      widgetId(graphId, nodeId, value),
    )
    if (!moved) return

    this._name = value
    this._state = moved
  }

  private _rawOptions!: TWidget['options']
  private _options!: TWidget['options']

  get options(): TWidget['options'] {
    return this._options
  }

  set options(rawOptions: TWidget['options']) {
    const previousHidden = this._rawOptions.hidden
    this.installOptionsShim(rawOptions)
    if (previousHidden !== undefined) this._rawOptions.hidden = previousHidden
    this._state.options = this._rawOptions
    this.syncVisibilityFromOptions()
  }

  private syncVisibilityFromOptions(): void {
    const visibility = deriveWidgetVisibility({
      type: this.type,
      advanced: this._visibility.surfaces.canvas === 'advanced',
      options: this._rawOptions,
    })
    Object.assign(this._visibility.surfaces, visibility.surfaces)
    this._visibility.suppression.byExtension =
      visibility.suppression.byExtension
  }

  syncLiveVisibilityOptions(): void {
    for (const key of LEGACY_VISIBILITY_KEYS) {
      if (!Object.getOwnPropertyDescriptor(this._rawOptions, key)?.get) continue
      this.applyLegacyVisibilityKey(key, Reflect.get(this._rawOptions, key))
    }
  }

  private applyLegacyVisibilityKey(
    key: LegacyVisibilityKey,
    value: unknown,
  ): void {
    const enabled = value === true
    if (key === 'hidden') {
      applyLegacyHiddenWrite(this._visibility, enabled)
    } else if (key === 'hideInPanel') {
      setWidgetHiddenInPanel(this._visibility, enabled)
    } else if (key === 'canvasOnly') {
      applyLegacyCanvasOnlyWrite(this._visibility, {
        type: this.type,
        options: { ...this._rawOptions, canvasOnly: enabled },
      })
    } else {
      setWidgetAdvanced(this._visibility, enabled, ['vueNode', 'panel'])
    }
  }

  /**
   * Binds the legacy visibility options compatibility shim to this object.
   * Widget adoption copies property descriptors onto the original widget
   * object, so the adopting object must rebind the shim to itself; otherwise
   * visibility writes land on the discarded donor instance.
   */
  installOptionsShim(rawOptions: TWidget['options'] = this._rawOptions): void {
    this._rawOptions = unwrapOptionsShim(rawOptions) ?? {}
    this._options = new Proxy(this._rawOptions, {
      get: (target, property, receiver) => {
        if (property === 'hidden')
          return this._visibility.suppression.byExtension
        if (property === 'hideInPanel') {
          return isWidgetHiddenInPanel(this._visibility)
        }
        if (property === 'canvasOnly') {
          return this._visibility.surfaces.vueNode === 'never'
        }
        if (property === 'advanced') return isWidgetAdvanced(this._visibility)
        return Reflect.get(target, property, receiver)
      },
      defineProperty: (target, property, descriptor) => {
        const defined = isPlainDataWrite(target, property, descriptor)
          ? Reflect.set(reactive(target), property, descriptor.value)
          : Reflect.defineProperty(target, property, descriptor)
        if (defined && this.isLegacyVisibilityKey(property)) {
          this.applyLegacyVisibilityKey(property, Reflect.get(target, property))
        }
        return defined
      },
      deleteProperty: (target, property) => {
        if (this.isLegacyVisibilityKey(property)) {
          this.applyLegacyVisibilityKey(property, undefined)
        }
        return Reflect.deleteProperty(target, property)
      },
    })
    rawOptionsByShim.set(this._options, this._rawOptions)
  }

  private isLegacyVisibilityKey(
    property: PropertyKey,
  ): property is LegacyVisibilityKey {
    return (
      property === 'hidden' ||
      property === 'hideInPanel' ||
      property === 'advanced' ||
      property === 'canvasOnly'
    )
  }

  private _type!: TWidget['type']
  get type(): TWidget['type'] {
    return this._type
  }
  set type(value: TWidget['type']) {
    this.setWidgetType(value)
    this._state.type = extensionValue(value) ?? this._state.type
  }

  private setWidgetType(value: TWidget['type']): void {
    const wasLegacyHiding = isLegacyWidgetHidingType(this._type)
    this._type = value
    if (isLegacyHiddenWidgetType(value)) {
      applyLegacyHiddenWrite(this._visibility, true)
    } else if (wasLegacyHiding) {
      applyLegacyHiddenWrite(this._visibility, this._rawOptions.hidden === true)
    }
  }

  private installTypeVisibilityShim(): void {
    const descriptor = Object.getOwnPropertyDescriptor(this, 'type')
    if (!descriptor || descriptor.get || descriptor.set) return

    this._type = this.type
    Object.defineProperty(this, 'type', {
      configurable: true,
      enumerable: true,
      get: () => this._type,
      set: (value: TWidget['type']) => {
        this.setWidgetType(value)
        this._state.type = extensionValue(value) ?? this._state.type
      },
    })
  }
  y: number = 0
  last_y?: number
  width?: number
  computedDisabled?: boolean
  tooltip?: string

  private _state: Omit<BaseWidgetState<TWidget>, 'nodeId'> &
    Partial<Pick<BaseWidgetState<TWidget>, 'nodeId'>>

  private hasRefusedRegistration = false

  get label(): string | undefined {
    return this._state.label
  }
  set label(value: string | undefined) {
    this._state.label = value
  }

  private _visibility: WidgetVisibilityComponent = {
    surfaces: { canvas: 'shown', vueNode: 'shown', panel: 'shown' },
    suppression: { byExtension: false, byConnection: false, byUser: false },
  }

  get visibility(): WidgetVisibilityComponent {
    return this._visibility
  }

  // fallow-ignore-next-line unused-class-member
  bindVisibility(visibility: WidgetVisibilityComponent): void {
    this._visibility = visibility
  }

  get hidden(): boolean {
    return isWidgetHidden(this._visibility)
  }
  set hidden(value: boolean | undefined) {
    applyLegacyHiddenWrite(this._visibility, value ?? false)
    // Hidden writes made while the widget type itself forces hiding (e.g.
    // 'converted-widget') are conversion bookkeeping, not registration
    // intent; keep them out of rawOptions so restoring the type recovers
    // the registration-time hidden state.
    if (!isLegacyWidgetHidingType(this._type)) {
      this._rawOptions.hidden = value
    }
  }

  get advanced(): boolean {
    return isWidgetAdvanced(this._visibility)
  }
  set advanced(value: boolean | undefined) {
    applyLegacyAdvancedWrite(
      this._visibility,
      value,
      this._rawOptions.advanced !== undefined,
    )
  }

  get connectionSuppressed(): boolean {
    return this._visibility.suppression.byConnection
  }
  set connectionSuppressed(value: boolean | undefined) {
    this._visibility.suppression.byConnection = value === true
  }

  get disabled(): boolean | undefined {
    return this._state.disabled
  }
  set disabled(value: boolean | undefined) {
    this._state.disabled = value ?? false
  }

  syncLiveDisabled(): void {
    if (Object.getOwnPropertyDescriptor(this, 'disabled')?.get)
      this._state.disabled = this.disabled ?? false
  }

  element?: HTMLElement
  callback?(
    value: TWidget['value'],
    canvas?: LGraphCanvas,
    node?: LGraphNode,
    pos?: Point,
    e?: CanvasPointerEvent,
  ): void
  mouse?(
    event: CanvasPointerEvent,
    pointerOffset: Point,
    node: LGraphNode,
  ): boolean
  computeSize?(width?: number): Size
  onPointerDown?(
    pointer: CanvasPointer,
    node: LGraphNode,
    canvas: LGraphCanvas,
  ): boolean

  get value(): TWidget['value'] {
    return this._state.value
  }
  set value(value: TWidget['value']) {
    this._state.value = value
  }

  get widgetId(): WidgetId | undefined {
    const graphId = this.node.graph?.rootGraph.id
    const nodeId = this._state.nodeId
    if (!graphId || nodeId === undefined) return undefined
    const widgets = this.node.widgets ?? [this]
    ensureUniqueWidgetNames(widgets)
    const name = ownedWidgetNameKey(widgets, this)
    if (name !== undefined) {
      const id = widgetId(graphId, nodeId, name)
      const occupant = useWidgetValueStore().getWidget(id)
      return !occupant || occupant === this._state ? id : undefined
    }
    return this.boundWidgetId(graphId, nodeId)
  }

  private boundWidgetId(graphId: string, nodeId: NodeId): WidgetId | undefined {
    const name = widgetNameKey(this)
    if (name === undefined) return undefined
    const id = widgetId(graphId, nodeId, name)
    return useWidgetValueStore().getWidget(id) === this._state ? id : undefined
  }

  setNodeId(nodeId: NodeId): void {
    this.installTypeVisibilityShim()
    const graphId = this.node.graph?.rootGraph.id
    if (!graphId) return
    const widgets = this.node.widgets ?? [this]
    ensureUniqueWidgetNames(widgets)
    const name = ownedWidgetNameKey(widgets, this)
    if (name === undefined) {
      const refusedName = widgetNameKey(this)
      if (refusedName !== undefined) this.hasRefusedRegistration = true
      return
    }

    const store = useWidgetValueStore()
    const id = widgetId(graphId, nodeId, name)

    const occupant = store.getWidget(id)
    if (
      occupant &&
      occupant !== this._state &&
      (this._state.nodeId !== undefined ||
        this.hasRefusedRegistration ||
        this.nodeBindsStateElsewhere(widgets, occupant))
    ) {
      return
    }

    const registered = store.registerWidget(
      id,
      {
        disabled: this.disabled,
        label: this.label,
        name,
        options: this._state.options,
        serialize: this.serialize,
        type: this.type,
        value: this.value,
        y: this.y,
      },
      {
        ...deriveWidgetRenderState(this, id),
        sizing: getWidgetSizing(this, this.node),
      },
      this._visibility,
    )
    if (!registered) return
    this.bindRegisteredState(nodeId, name)
  }

  private nodeBindsStateElsewhere(
    widgets: readonly IBaseWidget[],
    state: WidgetState,
  ): boolean {
    return widgets.some(
      (candidate) =>
        candidate !== this &&
        candidate instanceof BaseWidget &&
        candidate._state === state,
    )
  }

  releaseRegisteredState(): void {
    const graphId = this.node.graph?.rootGraph.id
    const { nodeId, name } = this._state
    if (!graphId || nodeId === undefined) return

    const store = useWidgetValueStore()
    const id = widgetId(graphId, nodeId, name)
    if (store.getWidget(id) !== this._state) return
    store.deleteWidget(id)
  }

  bindRegisteredState(nodeId: NodeId, name = this.name): boolean {
    const graphId = this.node.graph?.rootGraph.id
    if (!graphId) return false
    const id = widgetId(graphId, nodeId, name)
    const state = useWidgetValueStore().getWidget(id)
    if (!state) return false
    this._state = state
    const visibility = useWidgetValueStore().getWidgetVisibility(id)
    if (visibility) this._visibility = visibility
    return true
  }

  constructor(widget: TWidget & { node: LGraphNode })
  constructor(widget: TWidget, node: LGraphNode)
  constructor(widget: TWidget & { node: LGraphNode }, node?: LGraphNode) {
    // Private fields
    this._node = node ?? widget.node

    this._visibility = deriveWidgetVisibility(widget)

    // The set and get functions for DOM widget values are hacked on to the options object;
    // attempting to set value before options will throw.
    // https://github.com/Comfy-Org/ComfyUI_frontend/blob/df86da3d672628a452baed3df3347a52c0c8d378/src/scripts/domWidget.ts#L125
    this.name = widget.name
    this.installOptionsShim(widget.options)
    this.setWidgetType(widget.type)

    // `node` has no setter - Object.assign will throw.
    // TODO: Resolve this workaround. Ref: https://github.com/Comfy-Org/litegraph.js/issues/1022
    const { label, hidden, disabled, value } = widget
    const safeValues = { ...widget } as unknown as Record<string, unknown>
    for (const key of [
      'node',
      'outline_color',
      'background_color',
      'height',
      'text_color',
      'secondary_text_color',
      'disabledTextColor',
      'displayName',
      'displayValue',
      'labelBaseline',
      'label',
      'hidden',
      'disabled',
      'value',
      'linkedWidgets',
      'name',
      'options',
      'type',
    ]) {
      delete safeValues[key]
    }

    Object.assign(this, safeValues)

    this._state = {
      name: this.name,
      type: this.type,
      value,
      label,
      disabled: disabled ?? false,
      serialize: this.serialize,
      options: this._rawOptions,
      y: this.y,
    }
    if (hidden !== undefined) this.hidden = hidden
  }

  getOutlineColor() {
    return this._visibility.surfaces.canvas === 'advanced'
      ? litegraph().WIDGET_ADVANCED_OUTLINE_COLOR
      : litegraph().WIDGET_OUTLINE_COLOR
  }

  get outline_color() {
    return this.getOutlineColor()
  }

  get background_color() {
    return litegraph().WIDGET_BGCOLOR
  }

  get height() {
    return litegraph().NODE_WIDGET_HEIGHT
  }

  get text_color() {
    return litegraph().WIDGET_TEXT_COLOR
  }

  get secondary_text_color() {
    return litegraph().WIDGET_SECONDARY_TEXT_COLOR
  }

  get disabledTextColor() {
    return litegraph().WIDGET_DISABLED_TEXT_COLOR
  }

  get displayName() {
    return this.label || this.name
  }

  // TODO: Resolve this workaround. Ref: https://github.com/Comfy-Org/litegraph.js/issues/1022
  get _displayValue(): string {
    return this.computedDisabled ? '' : String(this.value)
  }

  get labelBaseline() {
    return this.y + this.height * 0.7
  }

  /**
   * Draws the widget
   * @param ctx The canvas context
   * @param options The options for drawing the widget
   * @remarks Not naming this `draw` as `draw` conflicts with the `draw` method in
   * custom widgets.
   */
  abstract drawWidget(
    ctx: CanvasRenderingContext2D,
    options: DrawWidgetOptions,
  ): void

  /**
   * Draws the standard widget shape - elongated capsule. The path of the widget shape is not
   * cleared, and may be used for further drawing.
   * @param ctx The canvas context
   * @param options The options for drawing the widget
   * @remarks Leaves {@link ctx} dirty.
   */
  protected drawWidgetShape(
    ctx: CanvasRenderingContext2D,
    { width, showText }: DrawWidgetOptions,
  ): void {
    const { height, y } = this
    const { margin } = BaseWidget

    ctx.textAlign = 'left'
    ctx.strokeStyle = this.getOutlineColor()
    ctx.fillStyle = this.background_color
    ctx.beginPath()

    if (showText) {
      ctx.roundRect(margin, y, width - margin * 2, height, [height * 0.5])
    } else {
      ctx.rect(margin, y, width - margin * 2, height)
    }
    ctx.fill()
    if (showText && !this.computedDisabled) ctx.stroke()
  }

  /**
   * Draws a placeholder for widgets that only have a Vue implementation.
   * @param ctx The canvas context
   * @param options The options for drawing the widget
   * @param label The label to display (e.g., "ImageCrop", "BoundingBox")
   */
  protected drawVueOnlyWarning(
    ctx: CanvasRenderingContext2D,
    { width }: DrawWidgetOptions,
    label: string,
  ): void {
    const { y, height } = this

    ctx.save()

    ctx.fillStyle = this.background_color
    ctx.fillRect(15, y, width - 30, height)

    ctx.strokeStyle = this.getOutlineColor()
    ctx.strokeRect(15, y, width - 30, height)

    ctx.fillStyle = this.text_color
    ctx.font = '11px monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'

    ctx.fillText(
      `${label}: ${t('widgets.node2only')}`,
      width / 2,
      y + height / 2,
    )

    ctx.restore()
  }

  /**
   * Draws only the widget's name for a row whose control is suppressed by an
   * upstream connection. The connected input slot dot is drawn separately by
   * slot rendering. Called from LGraphNode via toConcreteWidget.
   */
  drawSuppressedRowLabel(
    ctx: CanvasRenderingContext2D,
    { width }: DrawWidgetOptions,
  ): void {
    const { margin } = BaseWidget
    const x = margin * 2 + 5
    const area = new Rectangle(
      x,
      this.y,
      width - x - 2 * margin,
      this.height * 0.7,
    )
    ctx.fillStyle = this.secondary_text_color
    drawTextInArea({ ctx, text: this.displayName, area, align: 'left' })
  }

  /**
   * A shared routine for drawing a label and value as text, truncated
   * if they exceed the available width.
   */
  protected drawTruncatingText({
    ctx,
    width,
    leftPadding = 5,
    rightPadding = 20,
  }: DrawTruncatingTextOptions): void {
    const { height, y } = this
    const { margin } = BaseWidget

    // Measure label and value
    const { displayName, _displayValue } = this
    const labelWidth = cachedMeasureText(ctx, displayName)
    const valueWidth = cachedMeasureText(ctx, _displayValue)

    const gap = BaseWidget.labelValueGap
    const x = margin * 2 + leftPadding

    const totalWidth = width - x - 2 * margin - rightPadding
    const requiredWidth = labelWidth + gap + valueWidth

    const area = new Rectangle(x, y, totalWidth, height * 0.7)

    ctx.fillStyle = this.secondary_text_color

    if (requiredWidth <= totalWidth) {
      // Draw label & value normally
      drawTextInArea({ ctx, text: displayName, area, align: 'left' })
    } else if (litegraph().truncateWidgetTextEvenly) {
      // Label + value will not fit - scale evenly to fit
      const scale = (totalWidth - gap) / (requiredWidth - gap)
      area.width = labelWidth * scale

      drawTextInArea({ ctx, text: displayName, area, align: 'left' })

      // Move the area to the right to render the value
      area.right = x + totalWidth
      area.setWidthRightAnchored(valueWidth * scale)
    } else if (litegraph().truncateWidgetValuesFirst) {
      // Label + value will not fit - use legacy scaling of value first
      const cappedLabelWidth = Math.min(labelWidth, totalWidth)

      area.width = cappedLabelWidth
      drawTextInArea({ ctx, text: displayName, area, align: 'left' })

      area.right = x + totalWidth
      area.setWidthRightAnchored(
        Math.max(totalWidth - gap - cappedLabelWidth, 0),
      )
    } else {
      // Label + value will not fit - scale label first
      const cappedValueWidth = Math.min(valueWidth, totalWidth)

      area.width = Math.max(totalWidth - gap - cappedValueWidth, 0)
      drawTextInArea({ ctx, text: displayName, area, align: 'left' })

      area.right = x + totalWidth
      area.setWidthRightAnchored(cappedValueWidth)
    }
    ctx.fillStyle = this.text_color
    drawTextInArea({ ctx, text: _displayValue, area, align: 'right' })
  }

  /**
   * Handles the click event for the widget
   * @param options The options for handling the click event
   */
  abstract onClick(options: WidgetEventOptions): void

  /**
   * Handles the drag event for the widget
   * @param options The options for handling the drag event
   */
  onDrag?(options: WidgetEventOptions): void

  /**
   * Sets the value of the widget
   * @param value The value to set
   * @param options The options for setting the value
   */
  setValue(
    value: TWidget['value'],
    { e, node, canvas }: WidgetValueOptions = { node: this.node },
  ): void {
    const oldValue = this.value
    const isNumber = this.type === 'number'
    const v = isNumber ? Number(value) : value
    if (v === oldValue || (isNumber && Number.isNaN(v))) return

    this.value = v
    notifyWidgetValueChanged(this, v, oldValue, {
      e,
      node,
      canvas,
      pos: canvas?.graph_mouse,
    })
  }
}
