import { LGraphBadge } from './LGraphBadge'
import type { LGraphBadgeOptions } from './LGraphBadge'
import { Rectangle } from './infrastructure/Rectangle'
import { cachedMeasureText } from './utils/textMeasureCache'

export interface LGraphButtonOptions extends LGraphBadgeOptions {
  name?: string
  /** Human-readable action name for assistive technology and tooltips, such as "Show help". */
  label?: string
  /** Iconify class the Vue node header renders, such as `icon-[lucide--circle-help]`. The canvas draws `text` instead. */
  iconClass?: string
}

export class LGraphButton extends LGraphBadge {
  name?: string
  label?: string
  iconClass?: string
  _last_area: Rectangle = new Rectangle()

  constructor(options: LGraphButtonOptions) {
    super(options)
    this.name = options.name
    this.label = options.label
    this.iconClass = options.iconClass
  }

  override getWidth(ctx: CanvasRenderingContext2D): number {
    if (!this.visible) return 0

    const { font } = ctx
    ctx.font = `${this.fontSize}px 'PrimeIcons'`

    const textWidth = this.text ? cachedMeasureText(ctx, this.text) : 0

    ctx.font = font
    return textWidth
  }

  /** @internal */
  override draw(ctx: CanvasRenderingContext2D, x: number, y: number): void {
    if (!this.visible) {
      return
    }

    const width = this.getWidth(ctx)

    this._last_area[0] = x + this.xOffset
    this._last_area[1] = y + this.yOffset
    this._last_area[2] = width
    this._last_area[3] = this.height

    const adjustedX = x + this.xOffset
    const adjustedY = y + this.yOffset

    const { font, fillStyle, textBaseline, textAlign } = ctx

    const titleTextColor = ctx.fillStyle || 'white'

    ctx.font = `${this.fontSize}px 'PrimeIcons'`
    ctx.fillStyle = titleTextColor
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'center'

    const centerX = adjustedX + width / 2
    const centerY = adjustedY + this.height / 2

    if (this.text) {
      ctx.fillText(this.text, centerX, centerY)
    }

    ctx.font = font
    ctx.fillStyle = fillStyle
    ctx.textBaseline = textBaseline
    ctx.textAlign = textAlign
  }

  /** Checks if a point is inside the button's last rendered area. */
  isPointInside(x: number, y: number): boolean {
    return this._last_area.containsPoint([x, y])
  }
}
