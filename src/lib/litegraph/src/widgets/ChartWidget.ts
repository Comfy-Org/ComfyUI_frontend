import type { IChartWidget } from '@comfyorg/graph-model/widgets'

import { VueOnlyWidget } from './VueOnlyWidget'

export class ChartWidget
  extends VueOnlyWidget<IChartWidget>
  implements IChartWidget
{
  protected get vueOnlyLabel(): string {
    return 'Chart'
  }
}
