import type { ICompositorWidget } from '@comfyorg/graph-model/widgets'

import { VueOnlyWidget } from './VueOnlyWidget'

/** Widget for the ImageCompositor node preview and editor launcher. */
export class CompositorWidget
  extends VueOnlyWidget<ICompositorWidget>
  implements ICompositorWidget
{
  protected get vueOnlyLabel(): string {
    return 'Compositor'
  }
}
