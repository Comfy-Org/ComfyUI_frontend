import type { IImageCropWidget } from '@comfyorg/graph-model/widgets'

import { BaseWidget } from './BaseWidget'
import type { DrawWidgetOptions, WidgetEventOptions } from './BaseWidget'

/** This widget only has a Vue implementation. */
export class ImageCropWidget
  extends BaseWidget<IImageCropWidget>
  implements IImageCropWidget
{
  drawWidget(ctx: CanvasRenderingContext2D, options: DrawWidgetOptions): void {
    this.drawVueOnlyWarning(ctx, options, 'ImageCrop')
  }

  onClick(_options: WidgetEventOptions): void {}
}
