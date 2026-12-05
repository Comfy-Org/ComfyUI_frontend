import type {
  LGraphGroup,
  LGraphNode,
  LinkReleaseContextExtended,
  Rectangle
} from './entityRegistry'

import type {
  HasBoundingRect,
  PointTuple as Point
} from '@comfyorg/shared-frontend-utils/geometry'

interface ICanvasPosition {
  canvasX: number
  canvasY: number
}

interface IDeltaPosition {
  deltaX: number
  deltaY: number
}

interface IOffsetWorkaround {
  safeOffsetX: number
  safeOffsetY: number
}

/** All properties added when converting a pointer event to a CanvasPointerEvent (via {@link LGraphCanvas.adjustMouseEvent}). */
export type CanvasPointerExtensions = ICanvasPosition &
  IDeltaPosition &
  IOffsetWorkaround

interface LegacyMouseEvent {
  /** @deprecated Part of DragAndScale mouse API - incomplete / not maintained */
  dragging?: boolean
  click_time?: number
}

/** PointerEvent with canvasX/Y and deltaX/Y properties */
export interface CanvasPointerEvent extends PointerEvent, CanvasMouseEvent {}

/** MouseEvent with canvasX/Y and deltaX/Y properties */
export interface CanvasMouseEvent
  extends MouseEvent, Readonly<CanvasPointerExtensions>, LegacyMouseEvent {}

export type CanvasEventDetail =
  | GenericEventDetail
  | GroupDoubleClickEventDetail
  | NodeDoubleClickEventDetail
  | EmptyDoubleClickEventDetail
  | EmptyReleaseEventDetail

interface GenericEventDetail {
  subType: 'before-change' | 'after-change'
}

interface OriginalEvent {
  originalEvent: CanvasPointerEvent
}

interface EmptyReleaseEventDetail extends OriginalEvent {
  subType: 'empty-release'
  linkReleaseContext: LinkReleaseContextExtended
}

interface EmptyDoubleClickEventDetail extends OriginalEvent {
  subType: 'empty-double-click'
}

interface GroupDoubleClickEventDetail extends OriginalEvent {
  subType: 'group-double-click'
  group: LGraphGroup
}

interface NodeDoubleClickEventDetail extends OriginalEvent {
  subType: 'node-double-click'
  node: LGraphNode
}

/**
 * An object that can be hovered over.
 */
export interface Hoverable extends HasBoundingRect {
  readonly boundingRect: Rectangle
  isPointerOver: boolean

  containsPoint(point: Point): boolean

  onPointerMove(e: CanvasPointerEvent): void
  onPointerEnter?(e?: CanvasPointerEvent): void
  onPointerLeave?(e?: CanvasPointerEvent): void
}
