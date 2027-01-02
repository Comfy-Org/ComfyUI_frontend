import type { InputSpec } from '@comfyorg/object-info-parser'
import type {
  Bounds,
  PointTuple as Point,
  SizeTuple as Size,
} from '@comfyorg/shared-frontend-utils/geometry'
import type { LightInfoEntry } from '@comfyorg/viewport3d/lightInfo/types'

import type { BoundingBox } from './boundingBoxes'
import type { ColorFormat } from './color'
import type { CompositorWidgetValue } from './compositor'
import type { CurveData } from './curve'
import type {
  ExecutableLGraphNode,
  LGraphCanvas,
  LGraphNode,
  CanvasPointer,
} from './entityRegistry'
import type { CanvasPointerEvent } from './events'
import type { CanvasColour, ColorStop, RequiredProps } from './interfaces'
import type { WidgetId } from './widgetId'
import type { WidgetValue } from './widgetValue'
import type {
  WidgetSurfaces,
  WidgetVisibilityComponent,
} from './widgetVisibility'

export type { NodeBindable } from './nodeBindable'

export const CONFIG = Symbol()
export const GET_CONFIG = Symbol()

export interface IWidgetLocator {
  name: string
  type?: string
  [CONFIG]?: InputSpec
  [GET_CONFIG]?: () => InputSpec | undefined
}

export interface IWidgetOptions<TValues = unknown> {
  on?: string
  off?: string
  max?: number
  min?: number
  slider_color?: CanvasColour
  marker_color?: CanvasColour
  precision?: number
  read_only?: boolean
  /**
   * @deprecated Use {@link IWidgetOptions.step2} instead.
   * The legacy step is scaled up by 10x in the legacy frontend logic.
   */
  step?: number
  step2?: number

  y?: number
  multiline?: boolean
  property?: string
  socketless?: boolean
  surfaces?: WidgetSurfaces
  /** @deprecated This key stays supported for third-party widgets. */
  canvasOnly?: boolean
  /**
   * If `true`, the widget still renders on the node but is omitted from the
   * right side panel. Unlike {@link IWidgetOptions.canvasOnly}, the node body
   * keeps rendering it via the Vue renderer.
   */
  hideInPanel?: boolean
  nodeType?: string

  /**
   * Whether the widget value should be included in the API prompt sent to
   * the backend for execution.
   *
   * This is distinct from {@link IBaseWidget.serialize}, which controls
   * whether the value is persisted in the workflow JSON file.
   *
   * @default true
   */
  serialize?: boolean
  round?: number
  minNodeSize?: Size

  advanced?: boolean

  values?: TValues
  getOptionLabel?: (value?: string | null) => string
  callback?: IWidget['callback']
  iconClass?: string

  disabled?: boolean
  useGrouping?: boolean
  placeholder?: string
  hidden?: boolean
}

interface IWidgetSliderOptions extends IWidgetOptions<number[]> {
  min: number
  max: number
  step2: number
  slider_color?: CanvasColour
  marker_color?: CanvasColour
}

export interface IWidgetGradientSliderOptions extends IWidgetOptions<number[]> {
  min: number
  max: number
  step2: number
  gradient_stops?: ColorStop[]
}

interface IWidgetKnobOptions extends IWidgetOptions<number[]> {
  min: number
  max: number
  step2: number
  slider_color?: CanvasColour
  marker_color?: CanvasColour
  gradient_stops?: string
}

export interface IWidgetAssetOptions extends IWidgetOptions {
  openModal: (widget: IBaseWidget) => void
}

/**
 * Implemented as a discriminative union of widget types, so this type itself cannot be extended.
 * Recommend declaration merging any properties that use IWidget (e.g. {@link LGraphNode.widgets}) with a new type alias.
 * @see ICustomWidget
 */
export type IWidget =
  | IBooleanWidget
  | INumericWidget
  | IStringWidget
  | IComboWidget
  | IStringComboWidget
  | ICustomWidget
  | ISliderWidget
  | IGradientSliderWidget
  | IButtonWidget
  | IKnobWidget
  | IFileUploadWidget
  | IColorWidget
  | IMarkdownWidget
  | IImageWidget
  | ITreeSelectWidget
  | IMultiSelectWidget
  | IChartWidget
  | IGalleriaWidget
  | IImageCompareWidget
  | ISelectButtonWidget
  | ITextareaWidget
  | IAssetWidget
  | IImageCropWidget
  | IBoundingBoxWidget
  | ICurveWidget
  | IPainterWidget
  | ICompositorWidget
  | IRangeWidget
  | IVideoEditWidget
  | IVideoConcatWidget
  | IResolutionPreviewWidget
  | IBoundingBoxesWidget
  | ILightInfoWidget
  | IColorsWidget

export interface IBooleanWidget extends IBaseWidget<boolean, 'toggle'> {
  type: 'toggle'
  value: boolean
}

export interface INumericWidget extends IBaseWidget<number, 'number'> {
  type: 'number'
  value: number
}

export interface ISliderWidget extends IBaseWidget<
  number,
  'slider',
  IWidgetSliderOptions
> {
  type: 'slider'
  value: number
  marker?: number
}

export interface IGradientSliderWidget extends IBaseWidget<
  number,
  'gradientslider',
  IWidgetGradientSliderOptions
> {
  type: 'gradientslider'
  value: number
}

export interface IKnobWidget extends IBaseWidget<
  number,
  'knob',
  IWidgetKnobOptions
> {
  type: 'knob'
  value: number
  options: IWidgetKnobOptions
}

export interface IStringComboWidget extends IBaseWidget<
  string,
  'combo',
  RequiredProps<IWidgetOptions<string[]>, 'values'>
> {
  type: 'combo'
  value: string
}

export type ComboWidgetValues =
  | (string | number)[]
  | Record<string, string>
  | ((widget?: IComboWidget, node?: LGraphNode) => (string | number)[])

export interface IComboWidget extends IBaseWidget<
  string | number,
  'combo',
  RequiredProps<IWidgetOptions<ComboWidgetValues>, 'values'>
> {
  type: 'combo'
  value: string | number
}

export interface IStringWidget extends IBaseWidget<
  string,
  'string' | 'text',
  IWidgetOptions<string[]>
> {
  type: 'string' | 'text'
  value: string
}

export interface IButtonWidget extends IBaseWidget<
  string | undefined,
  'button'
> {
  type: 'button'
  value: string | undefined
  clicked: boolean
}

interface ICustomWidget extends IBaseWidget<string | object, 'custom'> {
  type: 'custom'
  value: string | object
}

export interface IFileUploadWidget extends IBaseWidget<string, 'fileupload'> {
  type: 'fileupload'
  value: string
  label?: string
}

export interface IColorWidgetOptions extends IWidgetOptions {
  format?: ColorFormat | 'int'
}

export interface IColorWidget extends IBaseWidget<
  string | number,
  'color',
  IColorWidgetOptions
> {
  type: 'color'
  value: string | number
}

export interface IMarkdownWidget extends IBaseWidget<string, 'markdown'> {
  type: 'markdown'
  value: string
}

interface IImageWidget extends IBaseWidget<string, 'image'> {
  type: 'image'
  value: string
}

export interface ITreeSelectWidget extends IBaseWidget<
  string | string[],
  'treeselect'
> {
  type: 'treeselect'
  value: string | string[]
}

export interface IMultiSelectWidget extends IBaseWidget<
  string[],
  'multiselect'
> {
  type: 'multiselect'
  value: string[]
}

export interface IChartWidget extends IBaseWidget<object, 'chart'> {
  type: 'chart'
  value: object
}

export interface IGalleriaWidget extends IBaseWidget<string[], 'galleria'> {
  type: 'galleria'
  value: string[]
}

export interface IImageCompareWidget extends IBaseWidget<
  string[],
  'imagecompare'
> {
  type: 'imagecompare'
  value: string[]
}

export interface ISelectButtonWidget extends IBaseWidget<
  string,
  'selectbutton',
  RequiredProps<IWidgetOptions<string[]>, 'values'>
> {
  type: 'selectbutton'
  value: string
}

export interface ITextareaWidget extends IBaseWidget<string, 'textarea'> {
  type: 'textarea'
  value: string
}

export interface IAssetWidget extends IBaseWidget<
  string,
  'asset',
  IWidgetAssetOptions
> {
  type: 'asset'
  value: string
}

export interface IImageCropWidget extends IBaseWidget<Bounds, 'imagecrop'> {
  type: 'imagecrop'
  value: Bounds
}

export interface IBoundingBoxWidget extends IBaseWidget<Bounds, 'boundingbox'> {
  type: 'boundingbox'
  value: Bounds
}

export interface ICurveWidget extends IBaseWidget<CurveData, 'curve'> {
  type: 'curve'
  value: CurveData
}

export interface IPainterWidget extends IBaseWidget<string, 'painter'> {
  type: 'painter'
  value: string
}

export interface ICompositorWidget extends IBaseWidget<
  CompositorWidgetValue,
  'compositor'
> {
  type: 'compositor'
  value: CompositorWidgetValue
}

export interface IWidgetBoundingBoxesOptions extends IWidgetOptions {
  max_boxes?: number
}

export interface IBoundingBoxesWidget extends IBaseWidget<
  BoundingBox[],
  'boundingboxes',
  IWidgetBoundingBoxesOptions
> {
  type: 'boundingboxes'
  value: BoundingBox[]
}

export interface ILightInfoWidget extends IBaseWidget<
  LightInfoEntry[],
  'lightinfo'
> {
  type: 'lightinfo'
  value: LightInfoEntry[]
}

export interface IColorsWidget extends IBaseWidget<string[], 'colors'> {
  type: 'colors'
  value: string[]
}

export interface RangeValue {
  min: number
  max: number
  midpoint?: number
}

export interface IWidgetRangeOptions extends IWidgetOptions {
  display?: 'plain' | 'gradient' | 'histogram'
  gradient_stops?: ColorStop[]
  show_midpoint?: boolean
  midpoint_scale?: 'linear' | 'gamma'
  value_min?: number
  value_max?: number
}

export interface IRangeWidget extends IBaseWidget<
  RangeValue,
  'range',
  IWidgetRangeOptions
> {
  type: 'range'
  value: RangeValue
}

export interface VideoEditTrim {
  start_time: number
  duration: number
}

export interface VideoEditValue {
  trim?: VideoEditTrim
  crop?: Bounds
}

export type VideoEditFeature = 'trim' | 'crop'

export interface IWidgetVideoEditOptions extends IWidgetOptions {
  features?: VideoEditFeature[]
}

export interface IVideoEditWidget extends IBaseWidget<
  VideoEditValue,
  'videoedit',
  IWidgetVideoEditOptions
> {
  type: 'videoedit'
  value: VideoEditValue
}

export interface VideoConcatValue {
  order?: string[]
}

export interface IWidgetVideoConcatOptions extends IWidgetOptions {
  source: string
}

export interface IVideoConcatWidget extends IBaseWidget<
  VideoConcatValue,
  'videoconcat',
  IWidgetVideoConcatOptions
> {
  type: 'videoconcat'
  value: VideoConcatValue
}

export interface IWidgetResolutionPreviewOptions extends IWidgetOptions {
  ratio_widget?: string
  megapixels_widget?: string
  multiple_widget?: string
}

export interface IResolutionPreviewWidget extends IBaseWidget<
  null,
  'resolutionpreview',
  IWidgetResolutionPreviewOptions
> {
  type: 'resolutionpreview'
  value: null
}

/**
 * Values not in this list will not result in litegraph errors, however they will be treated the same as "custom".
 */
export type TWidgetType = IWidget['type']
export type TWidgetValue = WidgetValue

export function isWidgetValue(value: unknown): value is TWidgetValue {
  if (value == null) return true
  if (typeof value === 'string') return true
  if (typeof value === 'number') return true
  if (typeof value === 'boolean') return true
  return typeof value === 'object'
}

export interface WidgetCallbackOptions {
  isPartialExecution?: boolean
}

/** The space a widget asks its node for; the row it occupies never shrinks below the minimums. */
export interface WidgetLayoutSize {
  minHeight: number
  maxHeight?: number
  minWidth: number
  maxWidth?: number
}

export type WidgetSizing =
  | { kind: 'fixed'; height: number }
  | ({ kind: 'growable' } & WidgetLayoutSize)

/**
 * The base type for all widgets.  Should not be implemented directly.
 * @template TType A string designating the type of widget, e.g. "toggle" or "string".
 * @see IWidget
 */
export interface IBaseWidget<
  TValue = WidgetValue,
  TType extends string = string,
  TOptions extends IWidgetOptions = IWidgetOptions,
> {
  [symbol: symbol]: boolean

  linkedWidgets?: IBaseWidget[]

  readonly widgetId?: WidgetId

  name: string
  options: TOptions
  syncLiveVisibilityOptions?(): void
  syncLiveDisabled?(): void

  label?: string
  type: TType
  value?: TValue

  /**
   * Whether the widget value is persisted in the workflow JSON
   * (`widgets_values`).
   *
   * This is distinct from {@link IWidgetOptions.serialize}, which controls
   * whether the value is included in the API prompt sent for execution.
   *
   * @default true
   */
  serialize?: boolean

  /** @readonly [Computed] This property is computed by the node. */
  computedHeight?: number

  /** @readonly [Computed] This property is computed by the node. */
  y: number

  /**
   * @deprecated There is no longer dynamic y adjustment on rendering anymore.
   * Use {@link IBaseWidget.y} instead.
   */
  last_y?: number

  width?: number
  /**
   * Whether the widget is disabled. Disabled widgets are rendered at half opacity.
   * See also {@link IBaseWidget.computedDisabled}.
   */
  disabled?: boolean

  /**
   * The disabled state used for rendering based on various conditions including
   * {@link IBaseWidget.disabled}.
   * @readonly [Computed] This property is computed by the node.
   */
  computedDisabled?: boolean

  /**
   * Whether the widget's input is satisfied by an upstream link, suppressing
   * the widget on every rendering surface (the slot still renders).
   * @readonly [Computed] This property is computed by the node on
   * connection changes.
   */
  connectionSuppressed?: boolean

  hidden?: boolean
  advanced?: boolean

  /**
   * Canonical visibility component backing the `hidden` / `advanced` /
   * `options.hideInPanel` facades. Absent on legacy POJO widgets.
   */
  readonly visibility?: WidgetVisibilityComponent

  tooltip?: string

  callback?(
    value: WidgetValue,
    canvas?: LGraphCanvas,
    node?: LGraphNode,
    pos?: Point,
    e?: CanvasPointerEvent,
  ): void

  /** @param pointerOffset Offset of the pointer relative to {@link node.pos} */
  mouse?(
    event: CanvasPointerEvent,
    pointerOffset: Point,
    node: LGraphNode,
  ): boolean
  /** @param H The height of the widget. */
  draw?(
    ctx: CanvasRenderingContext2D,
    node: LGraphNode,
    widget_width: number,
    y: number,
    H: number,
    lowQuality?: boolean,
  ): void

  /**
   * Compatibility method for widgets implementing the draw
   * method when displayed in non-canvas renderers.
   * Set by the current renderer implementation.
   */
  triggerDraw?: () => void

  /** @deprecated Use {@link IBaseWidget.computeLayoutSize} instead. */
  computeSize?(width?: number): Size

  computeLayoutSize?(this: IBaseWidget, node: LGraphNode): WidgetLayoutSize

  /**
   * Callback for pointerdown events, allowing custom widgets to register callbacks to occur
   * for all {@link CanvasPointer} events.
   *
   * This callback is operated early in the pointerdown logic; actions that prevent it from firing are:
   * - `Ctrl + Drag` Multi-select
   * - `Alt + Click/Drag` Clone node
   * @returns Returning `true` from this callback forces Litegraph to ignore the event and
   * not process it any further.
   */
  onPointerDown?(
    pointer: CanvasPointer,
    node: LGraphNode,
    canvas: LGraphCanvas,
  ): boolean

  onRemove?(): void
  beforeQueued?(options?: WidgetCallbackOptions): unknown
  afterQueued?(options?: WidgetCallbackOptions): unknown
  serializeValue?(
    node: ExecutableLGraphNode | LGraphNode,
    index: number,
  ): unknown

  refresh?(): unknown

  dynamicPrompts?: boolean
}
