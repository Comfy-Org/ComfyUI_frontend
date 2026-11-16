import type {
  LGraphNode,
  SubgraphInput,
  SubgraphOutput,
} from '@comfyorg/graph-model/entityRegistry'
import { LinkDirection, RenderShape } from '@comfyorg/graph-model/globalEnums'
import type {
  CanvasColour,
  DefaultConnectionColors,
  INodeSlot,
  OptionalProps,
} from '@comfyorg/graph-model/interfaces'
import type {
  INodeInputSlot,
  INodeOutputSlot,
  ISubgraphInput,
  SlotDescriptor,
} from '@comfyorg/graph-model/slots'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { shallowReactive } from 'vue'

import { MAX_MULTITYPE_SLICES } from '@/constants/slotColors'
import { LabelPosition, SlotShape, SlotType } from '@/lib/litegraph/src/draw'
import { Rectangle } from '@/lib/litegraph/src/infrastructure/Rectangle'
import { LiteGraph } from '@/lib/litegraph/src/litegraphInstance'
import { getCenter } from '@/lib/litegraph/src/measure'

import { SlotBase } from './SlotBase'
import { bindSlotDescriptor } from './slotDescriptorState'

let isNodeInputSlot: (slot: NodeSlot) => boolean

export function provideNodeInputSlotGuard(
  guard: (slot: NodeSlot) => boolean,
): void {
  isNodeInputSlot = guard
}

export interface IDrawOptions {
  colorContext: DefaultConnectionColors
  labelPosition?: LabelPosition
  lowQuality?: boolean
  doStroke?: boolean
  highlight?: boolean
}

const ROTATION_OFFSET = -Math.PI

/** Shared base class for {@link LGraphNode} input and output slots. */
export abstract class NodeSlot extends SlotBase implements INodeSlot {
  pos?: Point
  declare readonly _state: SlotDescriptor
  declare alwaysVisible?: boolean
  declare widgetId?: INodeInputSlot['widgetId']
  declare slot_index?: number

  /** The offset from the parent node to the center point of this slot. */
  private get _centreOffset(): Readonly<Point> {
    const nodePos = this.node.pos
    const { boundingRect } = this

    // Use height; widget input slots may be thinner.
    const diameter = boundingRect[3]

    return getCenter([
      boundingRect[0] - nodePos[0],
      boundingRect[1] - nodePos[1],
      diameter,
      diameter,
    ])
  }

  /** The center point of this slot when the node is collapsed. */
  abstract get collapsedPos(): Readonly<Point>

  protected _node: LGraphNode
  get node(): LGraphNode {
    return this._node
  }

  get highlightColor(): CanvasColour {
    return LiteGraph.NODE_TEXT_HIGHLIGHT_COLOR
  }

  abstract get isWidgetInputSlot(): boolean

  constructor(
    slot:
      | OptionalProps<INodeSlot, 'boundingRect'>
      | OptionalProps<ISubgraphInput, 'link' | 'boundingRect'>,
    node: LGraphNode,
    descriptor?: SlotDescriptor,
  ) {
    const { boundingRect, name, type, ...rest } = slot
    if ('_listenerController' in rest) delete rest._listenerController
    const rectangle = boundingRect
      ? Rectangle.ensureRect(boundingRect)
      : new Rectangle()

    super(name, type, rectangle)

    Object.assign(this, rest)
    this._node = node

    const view = shallowReactive(this)
    Object.defineProperty(this, '_state', {
      value: bindSlotDescriptor(view, descriptor),
    })
    return view
  }

  /**
   * Whether this slot is a valid target for a dragging link.
   * @param fromSlot The slot that the link is being connected from.
   */
  abstract isValidTarget(
    fromSlot: INodeInputSlot | INodeOutputSlot | SubgraphInput | SubgraphOutput,
  ): boolean

  /**
   * The label to display in the UI.
   */
  get renderingLabel(): string {
    return this.label || this.localized_name || this.name || ''
  }

  draw(
    ctx: CanvasRenderingContext2D,
    {
      colorContext,
      labelPosition = LabelPosition.Right,
      lowQuality = false,
      highlight = false,
      doStroke = false,
    }: IDrawOptions,
  ) {
    // Save the current fillStyle and strokeStyle
    const originalFillStyle = ctx.fillStyle
    const originalStrokeStyle = ctx.strokeStyle
    const originalLineWidth = ctx.lineWidth

    const labelColor = highlight
      ? this.highlightColor
      : LiteGraph.NODE_TEXT_COLOR

    const pos = this._centreOffset
    const slot_type = this.type
    const slot_shape = (
      slot_type === SlotType.Array ? SlotShape.Grid : this.shape
    ) as SlotShape

    ctx.save()
    ctx.beginPath()
    let doFill = true

    ctx.fillStyle = this.renderingColor(colorContext)
    ctx.lineWidth = 1
    if (slot_type === SlotType.Event || slot_shape === SlotShape.Box) {
      ctx.rect(pos[0] - 6 + 0.5, pos[1] - 5 + 0.5, 14, 10)
    } else if (slot_shape === SlotShape.Arrow) {
      ctx.moveTo(pos[0] + 8, pos[1] + 0.5)
      ctx.lineTo(pos[0] - 4, pos[1] + 6 + 0.5)
      ctx.lineTo(pos[0] - 4, pos[1] - 6 + 0.5)
      ctx.closePath()
    } else if (slot_shape === SlotShape.Grid) {
      const gridSize = 3
      const cellSize = 2
      const spacing = 3

      for (let x = 0; x < gridSize; x++) {
        for (let y = 0; y < gridSize; y++) {
          ctx.rect(
            pos[0] - 4 + x * spacing,
            pos[1] - 4 + y * spacing,
            cellSize,
            cellSize,
          )
        }
      }
      doStroke = false
    } else {
      // Default rendering for circle, hollow circle.
      if (lowQuality) {
        ctx.rect(pos[0] - 4, pos[1] - 4, 8, 8)
      } else {
        if (slot_shape === SlotShape.HollowCircle) {
          const path = new Path2D()
          path.arc(pos[0], pos[1], 10, 0, Math.PI * 2)
          path.arc(pos[0], pos[1], highlight ? 2.5 : 1.5, 0, Math.PI * 2)
          ctx.clip(path, 'evenodd')
        }

        const radius = highlight ? 5 : 4
        const colorMapper = this.isConnected
          ? colorContext.getConnectedColor
          : colorContext.getDisconnectedColor
        const types = `${this.type}`
          .split(',')
          .map(colorMapper)
          .slice(0, MAX_MULTITYPE_SLICES)

        if (types.length > 1) {
          doFill = false
          const arcLen = (Math.PI * 2) / types.length
          types.forEach((type, idx) => {
            ctx.moveTo(pos[0], pos[1])
            ctx.fillStyle = type
            ctx.arc(
              pos[0],
              pos[1],
              radius,
              arcLen * idx + ROTATION_OFFSET,
              Math.PI * 2 + ROTATION_OFFSET,
            )
            ctx.fill()
            ctx.beginPath()
          })
          //add stroke dividers
          ctx.save()
          ctx.strokeStyle = 'black'
          ctx.lineWidth = 0.5
          types.forEach((_, idx) => {
            ctx.moveTo(pos[0], pos[1])
            const xOffset = Math.cos(arcLen * idx + ROTATION_OFFSET) * radius
            const yOffset = Math.sin(arcLen * idx + ROTATION_OFFSET) * radius
            ctx.lineTo(pos[0] + xOffset, pos[1] + yOffset)
          })
          ctx.stroke()
          ctx.restore()
          ctx.beginPath()
        }
        ctx.arc(pos[0], pos[1], radius, 0, Math.PI * 2)
      }
    }

    if (doFill) ctx.fill()
    if (!lowQuality && doStroke) ctx.stroke()
    ctx.restore()

    // render slot label
    const hideLabel = lowQuality || this.isWidgetInputSlot
    if (!hideLabel) {
      const text = this.renderingLabel
      if (text) {
        // TODO: Finish impl.  Highlight text on mouseover unless we're connecting links.
        ctx.fillStyle = labelColor

        if (labelPosition === LabelPosition.Right) {
          if (this.dir == LinkDirection.UP) {
            ctx.fillText(text, pos[0], pos[1] - 10)
          } else {
            ctx.fillText(text, pos[0] + 10, pos[1] + 5)
          }
        } else {
          if (this.dir == LinkDirection.DOWN) {
            ctx.fillText(text, pos[0], pos[1] - 8)
          } else {
            ctx.fillText(text, pos[0] - 10, pos[1] + 5)
          }
        }
      }
    }

    // Draw a red circle if the slot has errors.
    if (this.hasErrors) {
      ctx.lineWidth = 2
      ctx.strokeStyle = 'red'
      ctx.beginPath()
      ctx.arc(pos[0], pos[1], 12, 0, Math.PI * 2)
      ctx.stroke()
    }

    // Restore the original fillStyle and strokeStyle
    ctx.fillStyle = originalFillStyle
    ctx.strokeStyle = originalStrokeStyle
    ctx.lineWidth = originalLineWidth
  }

  /**
   * Custom JSON serialization to prevent circular reference errors.
   * Returns only serializable slot properties without the node back-reference.
   */
  toJSON(): INodeSlot {
    return {
      name: this.name,
      type: this.type,
      label: this.label,
      color_on: this.color_on,
      color_off: this.color_off,
      shape: this.shape,
      dir: this.dir,
      localized_name: this.localized_name,
      pos: this.pos,
      boundingRect: [...this.boundingRect] as [number, number, number, number],
    }
  }

  drawCollapsed(ctx: CanvasRenderingContext2D) {
    const [x, y] = this.collapsedPos

    // Save original styles
    const { fillStyle } = ctx

    ctx.fillStyle = '#686'
    ctx.beginPath()

    if (this.type === SlotType.Event || this.shape === RenderShape.BOX) {
      ctx.rect(x - 7 + 0.5, y - 4, 14, 8)
    } else if (this.shape === RenderShape.ARROW) {
      // Adjust arrow direction based on whether this is an input or output slot
      const isInput = isNodeInputSlot(this)
      if (isInput) {
        ctx.moveTo(x + 8, y)
        ctx.lineTo(x - 4, y - 4)
        ctx.lineTo(x - 4, y + 4)
      } else {
        ctx.moveTo(x + 6, y)
        ctx.lineTo(x - 6, y - 4)
        ctx.lineTo(x - 6, y + 4)
      }
      ctx.closePath()
    } else {
      ctx.arc(x, y, 4, 0, Math.PI * 2)
    }
    ctx.fill()

    // Restore original styles
    ctx.fillStyle = fillStyle
  }
}
