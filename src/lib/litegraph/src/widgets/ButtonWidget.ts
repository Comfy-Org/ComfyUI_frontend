import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

import type { IButtonWidget } from '@comfyorg/graph-model/widgets'

import { BaseWidget, extensionValue } from './BaseWidget'
import type { DrawWidgetOptions, WidgetEventOptions } from './BaseWidget'

type ButtonWidgetSource = Omit<IButtonWidget, 'options'> & {
  options?: IButtonWidget['options']
}

export class ButtonWidget
  extends BaseWidget<IButtonWidget>
  implements IButtonWidget
{
  declare clicked: boolean

  constructor(widget: ButtonWidgetSource, node: LGraphNode) {
    const normalizedWidget = Object.assign(widget, {
      options: widget.options ?? {}
    })
    super(normalizedWidget, node)
    this.clicked = extensionValue(this.clicked) ?? false
  }

  /**
   * Draws the widget
   * @param ctx The canvas context
   * @param options The options for drawing the widget
   */
  override drawWidget(
    ctx: CanvasRenderingContext2D,
    { width, showText = true }: DrawWidgetOptions
  ) {
    const { fillStyle, strokeStyle, textAlign } = ctx

    const { height, y } = this
    const { margin } = BaseWidget

    ctx.fillStyle = this.background_color
    if (this.clicked) {
      ctx.fillStyle = '#AAA'
      this.clicked = false
    }
    ctx.fillRect(margin, y, width - margin * 2, height)

    if (showText && !this.computedDisabled) {
      ctx.strokeStyle = this.getOutlineColor()
      ctx.strokeRect(margin, y, width - margin * 2, height)
    }

    if (showText) this.drawLabel(ctx, width * 0.5)

    Object.assign(ctx, { textAlign, strokeStyle, fillStyle })
  }

  drawLabel(ctx: CanvasRenderingContext2D, x: number): void {
    ctx.textAlign = 'center'
    ctx.fillStyle = this.text_color
    ctx.fillText(this.displayName, x, this.y + this.height * 0.7)
  }

  override onClick({ e, node, canvas }: WidgetEventOptions) {
    const pos = canvas.graph_mouse

    this.clicked = true
    canvas.setDirty(true)

    this.callback?.(this.value, canvas, node, pos, e)
  }
}
