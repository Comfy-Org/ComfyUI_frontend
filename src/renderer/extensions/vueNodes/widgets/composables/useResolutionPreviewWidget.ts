import type {
  IResolutionPreviewWidget,
  IWidgetResolutionPreviewOptions,
} from '@comfyorg/graph-model/widgets'
import { isResolutionPreviewInputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type { InputSpec as InputSpecV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

export const useResolutionPreviewWidget = (): ComfyWidgetConstructorV2 => {
  return (
    node: LGraphNode,
    inputSpec: InputSpecV2,
  ): IResolutionPreviewWidget => {
    const spec = isResolutionPreviewInputSpec(inputSpec) ? inputSpec : undefined
    const options: IWidgetResolutionPreviewOptions = {
      serialize: false,
      canvasOnly: false,
      hideInPanel: true,
      ratio_widget: spec?.ratio_widget,
      megapixels_widget: spec?.megapixels_widget,
      multiple_widget: spec?.multiple_widget,
    }
    const rawWidget = node.addWidget(
      'resolutionpreview',
      inputSpec.name,
      null,
      () => {},
      options,
    )
    rawWidget.serialize = false

    return rawWidget as IResolutionPreviewWidget
  }
}
