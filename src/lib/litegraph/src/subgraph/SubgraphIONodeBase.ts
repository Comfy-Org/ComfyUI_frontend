import type {
  LinkConnector,
  Subgraph,
  SubgraphInput,
  SubgraphOutput,
} from '@comfyorg/graph-model/entityRegistry'
import type {
  Hoverable,
  CanvasPointerEvent,
} from '@comfyorg/graph-model/events'
import { CanvasItem } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import type {
  DefaultConnectionColors,
  Positionable,
  CanvasColour,
} from '@comfyorg/graph-model/interfaces'
import { serializeNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type {
  ExportedSubgraphIONode,
  Serializable,
} from '@comfyorg/graph-model/serialisation'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import type {
  INodeInputSlot,
  INodeOutputSlot,
} from '@comfyorg/graph-model/slots'
import type {
  Bounds,
  PointTuple as Point,
  Size2D,
} from '@comfyorg/shared-frontend-utils/geometry'

import { toSelectableKey } from '@/core/selection/selectionState'
import { isSelectedIn, setSelectedIn } from '@/core/selection/selectionStore'
import {
  bindLinkDrag,
  canStartLinkDrag,
} from '@/lib/litegraph/src/canvas/bindLinkDrag'
import { isBreakLinkClick } from '@/lib/litegraph/src/canvas/breakLinkClick'
import type { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'
import { Rectangle } from '@/lib/litegraph/src/infrastructure/Rectangle'
import { snapPoint } from '@/lib/litegraph/src/measure'
import {
  attachIoNodeLayout,
  nodeGeometryBuffer,
  nodePositionView,
  nodeSizeView,
  refreshNodeGeometry,
  setNodePosition,
  setNodeSize,
} from '@/renderer/core/layout/operations/graphLayoutAttachment'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'

import type { EmptySubgraphInput } from './EmptySubgraphInput'
import type { EmptySubgraphOutput } from './EmptySubgraphOutput'

export abstract class SubgraphIONodeBase<
  TSlot extends SubgraphInput | SubgraphOutput,
>
  implements Positionable, Hoverable, Serializable<ExportedSubgraphIONode>
{
  static margin = 10
  static minWidth = 100
  static roundedRadius = 14 // Matches NODE_SLOT_HEIGHT * 0.7 for slot alignment

  abstract readonly id: NodeId
  abstract readonly slotDirection: SlotDirection

  private fitted: Point | undefined

  private get measuredSize(): Size2D | undefined {
    return layoutStore.contentSizeOf(this.subgraph.id, this.id)
  }

  private get layoutRect(): Rectangle {
    refreshNodeGeometry(this)
    const [x, y, width, height] = nodeGeometryBuffer(this)
    const [fittedWidth, fittedHeight] = this.fitted
      ? this.fitSize(...this.fitted)
      : [width, height]
    return new Rectangle(x, y, fittedWidth, fittedHeight)
  }

  get boundingRect(): Rectangle {
    const { measuredSize, layoutRect } = this
    if (!measuredSize) return layoutRect
    const [x, y, width] = layoutRect
    const offsetX =
      this.slotDirection === 'output' ? width - measuredSize.width : 0
    return new Rectangle(
      x + offsetX,
      y,
      measuredSize.width,
      measuredSize.height,
    )
  }

  get selected(): boolean {
    return isSelectedIn(
      graphScopeOf(this.subgraph),
      toSelectableKey('io', this.id),
    )
  }

  set selected(value: boolean) {
    setSelectedIn(
      graphScopeOf(this.subgraph),
      toSelectableKey('io', this.id),
      value,
    )
  }

  pinned: boolean = false
  readonly removable = false

  isPointerOver: boolean = false

  abstract readonly emptySlot: EmptySubgraphInput | EmptySubgraphOutput

  get pos() {
    return nodePositionView(this)
  }

  set pos(value) {
    setNodePosition(this, value)
  }

  get size() {
    return nodeSizeView(this)
  }

  set size(value) {
    setNodeSize(this, value)
  }

  protected get sideLineWidth(): number {
    return this.isPointerOver ? 2.5 : 2
  }

  protected get sideStrokeStyle(): CanvasColour {
    return this.isPointerOver ? 'white' : '#efefef'
  }

  abstract readonly slots: TSlot[]
  abstract get allSlots(): TSlot[]

  constructor(
    /** The subgraph that this node belongs to. */
    readonly subgraph: Subgraph,
  ) {}

  move(deltaX: number, deltaY: number): void {
    this.pos = [this.pos[0] + deltaX, this.pos[1] + deltaY]
  }

  /** @inheritdoc */
  snapToGrid(snapTo: number): boolean {
    if (this.pinned || !snapTo) return false

    const snapped: Point = [this.pos[0], this.pos[1]]
    snapPoint(snapped, snapTo)
    if (snapped[0] === this.pos[0] && snapped[1] === this.pos[1]) return false

    this.pos = snapped
    return true
  }

  protected abstract dragNewLink(
    linkConnector: LinkConnector,
    slot: TSlot,
  ): void

  // fallow-ignore-next-line unused-class-member
  onPointerDown(
    e: CanvasPointerEvent,
    pointer: CanvasPointer,
    linkConnector: LinkConnector,
  ): 'blocked' | void {
    const slot = this.getSlotInPosition(e.canvasX, e.canvasY)
    if (!slot || e.button !== 0) return

    if (isBreakLinkClick(e)) {
      pointer.onClick = () => {
        this.subgraph.beforeChange()
        slot.disconnect()
        this.subgraph.afterChange()
      }
      return
    }
    if (!canStartLinkDrag(linkConnector)) return 'blocked'
    pointer.onDragStart = () => {
      if (!linkConnector.isConnecting) this.dragNewLink(linkConnector, slot)
    }
    bindLinkDrag(pointer, linkConnector, (eUp) =>
      linkConnector.dropLinks(this.subgraph, eUp),
    )
  }

  // #region Hoverable

  containsPoint(point: Point): boolean {
    return (
      this.boundingRect.containsPoint(point) ||
      this.allSlots.some((slot) => slot.boundingRect.containsPoint(point))
    )
  }

  get slotAnchorX(): number {
    const [x, , width] = this.boundingRect
    const inset = SubgraphIONodeBase.roundedRadius
    return this.slotDirection === 'output' ? x + width - inset : x + inset
  }

  onPointerMove(e: CanvasPointerEvent): CanvasItem {
    const containsPoint = this.containsPoint([e.canvasX, e.canvasY])
    let underPointer = containsPoint
      ? CanvasItem.SubgraphIoNode
      : CanvasItem.Nothing

    if (containsPoint) {
      if (!this.isPointerOver) this.onPointerEnter()

      for (const slot of this.allSlots) {
        slot.onPointerMove(e)
        if (slot.isPointerOver) underPointer |= CanvasItem.SubgraphIoSlot
      }
    } else if (this.isPointerOver) {
      this.onPointerLeave()
    }
    return underPointer
  }

  onPointerEnter() {
    this.isPointerOver = true
  }

  onPointerLeave() {
    this.isPointerOver = false

    for (const slot of this.slots) {
      slot.isPointerOver = false
    }
  }

  // #endregion Hoverable

  /**
   * Renames an IO slot in the subgraph.
   * @param slot The slot to rename.
   * @param name The new name for the slot.
   */
  abstract renameSlot(slot: TSlot, name: string): void

  /**
   * Removes an IO slot from the subgraph.
   * @param slot The slot to remove.
   */
  abstract removeSlot(slot: TSlot): void

  /**
   * Gets the slot at a given position in canvas space.
   * @param x The x coordinate of the position.
   * @param y The y coordinate of the position.
   * @returns The slot at the given position, otherwise `undefined`.
   */
  getSlotInPosition(x: number, y: number): TSlot | undefined {
    for (const slot of this.allSlots) {
      if (slot.boundingRect.containsXy(x, y)) {
        return slot
      }
    }
  }

  arrange(): void {
    const { minWidth, roundedRadius } = SubgraphIONodeBase
    const [x, y] = this.boundingRect
    const { measuredSize, slotDirection } = this
    const anchorSide = slotDirection === 'output' ? 1 : -1

    let maxWidth = minWidth
    let anchorX = this.slotAnchorX
    let currentY = y + roundedRadius

    for (const [index, slot] of this.allSlots.entries()) {
      const [slotWidth, slotHeight] = slot.measure()
      const port = layoutStore.getSlotBounds(
        this.subgraph.id,
        this.id,
        index,
        slotDirection,
      )
      if (port) {
        anchorX = x + port.x + (port.width + anchorSide * slotHeight) / 2
        currentY = y + port.y + (port.height - slotHeight) / 2
      }
      slot.arrange([anchorX, currentY, slotWidth, slotHeight])
      if (port) includePort(slot.boundingRect, x, y, port)

      currentY += slotHeight
      if (slotWidth > maxWidth) maxWidth = slotWidth
    }

    if (!measuredSize)
      this.fitted = [maxWidth + 2 * roundedRadius, currentY - y + roundedRadius]
  }

  protected fitSize(width: number, height: number): Point {
    return [width, height]
  }

  draw(
    ctx: CanvasRenderingContext2D,
    colorContext: DefaultConnectionColors,
    fromSlot?:
      | INodeInputSlot
      | INodeOutputSlot
      | SubgraphInput
      | SubgraphOutput,
    editorAlpha?: number,
  ): void {
    if (this.measuredSize) return
    const { lineWidth, strokeStyle, fillStyle, font, textBaseline } = ctx
    this.drawProtected(ctx, colorContext, fromSlot, editorAlpha)
    Object.assign(ctx, {
      lineWidth,
      strokeStyle,
      fillStyle,
      font,
      textBaseline,
    })
  }

  /** @internal Leaves {@link ctx} dirty. */
  protected abstract drawProtected(
    ctx: CanvasRenderingContext2D,
    colorContext: DefaultConnectionColors,
    fromSlot?:
      | INodeInputSlot
      | INodeOutputSlot
      | SubgraphInput
      | SubgraphOutput,
    editorAlpha?: number,
  ): void

  /** @internal Leaves {@link ctx} dirty. */
  protected drawSlots(
    ctx: CanvasRenderingContext2D,
    colorContext: DefaultConnectionColors,
    fromSlot?:
      | INodeInputSlot
      | INodeOutputSlot
      | SubgraphInput
      | SubgraphOutput,
    editorAlpha?: number,
  ): void {
    ctx.fillStyle = '#AAA'
    ctx.font = '12px Inter, sans-serif'
    ctx.textBaseline = 'middle'

    for (const slot of this.allSlots) {
      slot.draw({ ctx, colorContext, fromSlot, editorAlpha })
    }
  }

  configure(data: ExportedSubgraphIONode): void {
    nodeGeometryBuffer(this).set(data.bounding)
    attachIoNodeLayout(this)
    this.pinned = data.pinned ?? false
  }

  asSerialisable(): ExportedSubgraphIONode {
    return {
      id: serializeNodeId(this.id),
      bounding: this.layoutRect.export(),
      pinned: this.pinned ? true : undefined,
    }
  }
}

function includePort(
  rect: Rectangle,
  originX: number,
  originY: number,
  { x, y, width, height }: Bounds,
): void {
  const left = originX + x
  const top = originY + y
  rect.resizeTopLeft(Math.min(rect.left, left), Math.min(rect.top, top))
  rect.resizeBottomRight(
    Math.max(rect.right, left + width),
    Math.max(rect.bottom, top + height),
  )
}

type RegisteredSubgraphIONode = SubgraphIONodeBase<
  SubgraphInput | SubgraphOutput
>

declare module '@comfyorg/graph-model/entityRegistry' {
  interface SubgraphIONode extends RegisteredSubgraphIONode {}
}
