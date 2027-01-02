import type { ITextareaWidget } from '@comfyorg/graph-model/widgets'

import { BaseWidget } from './BaseWidget'
import type { DrawWidgetOptions, WidgetEventOptions } from './BaseWidget'

/** This widget only has a Vue implementation. */
export class TextareaWidget
  extends BaseWidget<ITextareaWidget>
  implements ITextareaWidget
{
  drawWidget(ctx: CanvasRenderingContext2D, options: DrawWidgetOptions): void {
    this.drawVueOnlyWarning(ctx, options, 'Textarea')
  }

  onClick(_options: WidgetEventOptions): void {}
}
