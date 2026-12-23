import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { LGraphNode } from '@comfyorg/litegraph/litegraph'
import type {
  ColorsInputSpec,
  InputSpec as InputSpecV2,
} from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

export const useColorsWidget = (): ComfyWidgetConstructorV2 => {
  return (node: LGraphNode, inputSpec: InputSpecV2): IBaseWidget => {
    const spec = inputSpec as ColorsInputSpec
    const defaultValue: string[] = spec.default ? [...spec.default] : []
    return node.addWidget('colors', spec.name, defaultValue, null, {
      hideInPanel: true,
    })
  }
}
