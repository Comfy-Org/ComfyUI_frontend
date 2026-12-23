import type { IFileUploadWidget } from '@comfyorg/graph-model/widgets'

import { VueOnlyWidget } from './VueOnlyWidget'

export class FileUploadWidget
  extends VueOnlyWidget<IFileUploadWidget>
  implements IFileUploadWidget
{
  protected get vueOnlyLabel(): string {
    return 'Fileupload'
  }
}
