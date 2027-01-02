import type { IMultiSelectWidget } from '@comfyorg/graph-model/widgets'

import { VueOnlyWidget } from './VueOnlyWidget'

export class MultiSelectWidget
  extends VueOnlyWidget<IMultiSelectWidget>
  implements IMultiSelectWidget
{
  protected get vueOnlyLabel(): string {
    return 'MultiSelect'
  }
}
