export enum NodeSlotType {
  INPUT = 1,
  OUTPUT = 2,
}

export enum RenderShape {
  BOX = 1,
  ROUND = 2,
  CIRCLE = 3,
  /** Two rounded corners: top left & bottom right */
  CARD = 4,
  /** Slot shape: Arrow */
  ARROW = 5,
  /** Slot shape: Grid */
  GRID = 6,
  /** Slot shape: Hollow circle  */
  HollowCircle = 7,
}

/** Bit flags used to indicate what the pointer is currently hovering over. */
export enum CanvasItem {
  Nothing = 0,
  Node = 1,
  Group = 1 << 1,
  /** A reroute (not its path) */
  Reroute = 1 << 2,
  /** The path of a link */
  Link = 1 << 3,
  RerouteSlot = 1 << 5,
  SubgraphIoNode = 1 << 6,
  SubgraphIoSlot = 1 << 7,
}

/** The direction that a link point will flow towards - e.g. horizontal outputs are right by default */
export enum LinkDirection {
  NONE = 0,
  UP = 1,
  DOWN = 2,
  LEFT = 3,
  RIGHT = 4,
  CENTER = 5,
}

export enum LinkRenderType {
  HIDDEN_LINK = -1,
  /** Juts out from the input & output a little @see LinkDirection, then a straight line between them */
  STRAIGHT_LINK = 0,
  /** 90° angles, clean and box-like */
  LINEAR_LINK = 1,
  /** Smooth curved links - default */
  SPLINE_LINK = 2,
}

/** The marker in the middle of a link */
export enum LinkMarkerShape {
  None = 0,
  /** Circles (default) */
  Circle = 1,
  Arrow = 2,
}

export enum TitleMode {
  NORMAL_TITLE = 0,
  NO_TITLE = 1,
  TRANSPARENT_TITLE = 2,
  AUTOHIDE_TITLE = 3,
}

export enum LGraphEventMode {
  ALWAYS = 0,
  ON_EVENT = 1,
  NEVER = 2,
  ON_TRIGGER = 3,
  BYPASS = 4,
}

export enum EaseFunction {
  EASE_IN_OUT_QUAD = 'easeInOutQuad',
}

export enum Alignment {
  None = 0,
  Top = 1,
  Bottom = 1 << 1,
  Middle = 1 << 2,
  Left = 1 << 3,
  Right = 1 << 4,
  Center = 1 << 5,
  TopLeft = Top | Left,
  TopCenter = Top | Center,
  TopRight = Top | Right,
  MidLeft = Left | Middle,
  MidCenter = Middle | Center,
  MidRight = Right | Middle,
  BottomLeft = Bottom | Left,
  BottomCenter = Bottom | Center,
  BottomRight = Bottom | Right,
}

export function hasFlag(flagSet: number, flag: number): boolean {
  return (flagSet & flag) === flag
}
