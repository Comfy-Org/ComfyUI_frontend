import type { ISelectButtonWidget } from '@comfyorg/graph-model/widgets'

import { VueOnlyWidget } from './VueOnlyWidget'

export class SelectButtonWidget
  extends VueOnlyWidget<ISelectButtonWidget>
  implements ISelectButtonWidget
{
  protected get vueOnlyLabel(): string {
    return 'SelectButton'
  }
}
