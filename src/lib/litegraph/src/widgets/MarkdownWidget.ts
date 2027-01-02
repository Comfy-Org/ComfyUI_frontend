import type { IMarkdownWidget } from '@comfyorg/graph-model/widgets'

import { VueOnlyWidget } from './VueOnlyWidget'

export class MarkdownWidget
  extends VueOnlyWidget<IMarkdownWidget>
  implements IMarkdownWidget
{
  protected get vueOnlyLabel(): string {
    return 'Markdown'
  }
}
