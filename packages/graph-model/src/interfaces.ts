import type {
  HasBoundingRect,
  PointTuple as Point,
  SizeTuple as Size,
  ReadOnlyRect,
} from '@comfyorg/shared-frontend-utils/geometry'

import type { LinkDirection, RenderShape } from './globalEnums'
import type { GroupId } from './groupId'
import type { LinkId } from './linkId'
import type { NodeId } from './nodeId'
import type { RerouteId } from './rerouteId'
import type { SlotIndex } from './slotId'

export type Dictionary<T> = { [key: string]: T }

export type NullableProperties<T> = {
  [P in keyof T]: T[P] | null
}

/**
 * If {@link T} is `null` or `undefined`, evaluates to {@link Result}. Otherwise, evaluates to {@link T}.
 */
export type WhenNullish<T, Result> =
  | (T & {})
  | (T extends null ? Result : T extends undefined ? Result : T & {})

export type OptionalProps<T, Properties extends keyof T> = Omit<
  T,
  Properties
> & { [K in Properties]?: T[K] }

export type RequiredProps<T, Properties extends keyof T> = Omit<
  T,
  Properties
> & { [K in Properties]-?: T[K] }

export type SharedIntersection<T1, T2> = {
  [P in keyof T1 as P extends keyof T2 ? P : never]: T1[P]
} & {
  [P in keyof T2 as P extends keyof T1 ? P : never]: T2[P]
}

export type CanvasColour = string | CanvasGradient | CanvasPattern

export interface ColorStop {
  readonly offset: number
  readonly color: readonly [r: number, g: number, b: number]
}

interface Parent<TChild> {
  readonly children?: ReadonlySet<TChild>
}

export interface Positionable extends Parent<Positionable>, HasBoundingRect {
  readonly id: NodeId | RerouteId | GroupId
  /**
   * Position in graph coordinates. This may be the top-left corner,
   * the center, or another point depending on concrete type.
   */
  readonly pos: Point
  readonly size?: Size
  selected?: boolean

  readonly pinned?: boolean

  /**
   * When explicitly set to `false`, no options to delete this item will be provided.
   * @default undefined (true)
   */
  readonly removable?: boolean

  move(deltaX: number, deltaY: number, skipChildren?: boolean): void

  /**
   * Position values are rounded to the nearest multiple of {@link snapTo}.
   * @returns `true` if it moved, or `false` if the snap was rejected (e.g. `pinned`)
   */
  snapToGrid(snapTo: number): boolean

  onSelected?(): void
  onDeselected?(): void
}

export interface ColorOption {
  color: string
  bgcolor: string
  groupcolor: string
}

export interface IColorable {
  setColorOption(colorOption: ColorOption | null): void
  getColorOption(): ColorOption | null
}

/**
 * Prevents the object being accidentally moved or resized by mouse interaction.
 */
export interface IPinnable {
  readonly pinned: boolean
  pin(value?: boolean): void
  unpin(): void
}

export interface LinkSegment {
  readonly id: LinkId | RerouteId
  /** The {@link id} of the reroute that this segment starts from (output side), otherwise `undefined`.  */
  readonly parentId?: RerouteId

  /** The last canvas 2D path that was used to render this segment */
  path?: Path2D
  /** Center point of the {@link path}.  Calculated during render only - can be inaccurate */
  readonly _pos: Point
  /**
   * Y-forward along the {@link path} from its center point, in radians.
   * `undefined` if using circles for link centers.
   * Calculated during render only - can be inaccurate.
   */
  _centreAngle?: number

  /** @internal */
  _dragging?: boolean

  readonly origin_id: NodeId | undefined
  readonly origin_slot: SlotIndex | undefined
}

type KeysOfType<T, Match> = Exclude<
  { [P in keyof T]: T[P] extends Match ? P : never }[keyof T],
  undefined
>

export type MethodNames<T> = KeysOfType<
  T,
  ((...args: unknown[]) => unknown) | undefined
>

export type {
  RectSide as Direction,
  CompassCorners,
} from '@comfyorg/shared-frontend-utils/geometry'

/**
 * A value that represents a specific data / slot type, e.g. `STRING`.
 *
 * Multiple allowed types may be comma-delimited or stored as an array.
 */
export type ISlotType = number | string | string[]

export interface INodeSlot extends HasBoundingRect {
  /**
   * The name of the slot in English.
   * Will be included in the serialized data.
   */
  name: string
  /**
   * The localized name of the slot to display in the UI.
   * Takes higher priority than {@link name} if set.
   * Will be included in the serialized data.
   */
  localized_name?: string
  /**
   * The name of the slot to display in the UI, modified by the user.
   * Will be included in the serialized data.
   */
  label?: string

  type: ISlotType
  dir?: LinkDirection
  removable?: boolean
  shape?: RenderShape
  color_off?: CanvasColour
  color_on?: CanvasColour
  locked?: boolean
  nameLocked?: boolean
  pos?: Point
  slot_index?: SlotIndex
  /** @remarks Automatically calculated; not included in serialization. */
  boundingRect: ReadOnlyRect
  /** It is **not** serialized. */
  hasErrors?: boolean
}

export interface INodeFlags {
  skip_repeated_outputs?: boolean
  allow_interaction?: boolean
  pinned?: boolean
  collapsed?: boolean
  /** Configuration setting for {@link LGraphNode.connectInputToOutput} */
  keepAllLinksOnBypass?: boolean
  /** Node is in ghost placement mode (semi-transparent, following cursor) */
  ghost?: boolean
  fullResolutionPreview?: boolean
}

export interface DefaultConnectionColors {
  getConnectedColor(type: ISlotType): CanvasColour
  getDisconnectedColor(type: ISlotType): CanvasColour
}

export type { SlotIndex } from './slotId'
