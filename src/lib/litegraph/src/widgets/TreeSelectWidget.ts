import type { ITreeSelectWidget } from '@comfyorg/graph-model/widgets'

import { BaseWidget } from './BaseWidget'
import type { DrawWidgetOptions, WidgetEventOptions } from './BaseWidget'

/** This widget only has a Vue implementation. */
export class TreeSelectWidget
  extends BaseWidget<ITreeSelectWidget>
  implements ITreeSelectWidget
{
  drawWidget(ctx: CanvasRenderingContext2D, options: DrawWidgetOptions): void {
    this.drawVueOnlyWarning(ctx, options, 'TreeSelect')
  }

  onClick(_options: WidgetEventOptions): void {}
}
