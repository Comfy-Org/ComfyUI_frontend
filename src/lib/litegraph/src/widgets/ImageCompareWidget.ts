import type { IImageCompareWidget } from '@comfyorg/graph-model/widgets'

import { VueOnlyWidget } from './VueOnlyWidget'

export class ImageCompareWidget
  extends VueOnlyWidget<IImageCompareWidget>
  implements IImageCompareWidget
{
  protected get vueOnlyLabel(): string {
    return 'ImageCompare'
  }
}
