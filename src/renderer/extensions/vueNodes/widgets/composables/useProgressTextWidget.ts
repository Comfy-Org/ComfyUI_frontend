import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import { resolveNodeRootGraphId } from '@comfyorg/litegraph/litegraph'
import type { LGraphNode } from '@comfyorg/litegraph/litegraph'
import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import TextPreviewWidget from '@/components/graph/widgets/TextPreviewWidget.vue'
import { useApp } from '@/scripts/appInstance'
import { ComponentWidgetImpl, addWidget } from '@/scripts/domWidget'
import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

const PADDING = 16

export function useTextPreviewWidget(
  options: {
    minHeight?: number
  } = {},
): ComfyWidgetConstructorV2 {
  function widgetConstructor(
    node: LGraphNode,
    inputSpec: InputSpec,
  ): IBaseWidget {
    function storedWidget() {
      const graphId = resolveNodeRootGraphId(
        node,
        useApp().rootGraphOrUndefined?.id,
      )
      return graphId
        ? useWidgetValueStore().getWidget(
            widgetId(graphId, node.id, inputSpec.name),
          )
        : undefined
    }

    const widget = new ComponentWidgetImpl<string | object>({
      node,
      name: inputSpec.name,
      component: TextPreviewWidget,
      inputSpec,
      options: {
        getValue: () => {
          const value = storedWidget()?.value ?? ''
          return typeof value === 'number' || typeof value === 'boolean'
            ? String(value)
            : value
        },
        setValue: (value: string | object) => {
          const widgetState = storedWidget()
          if (widgetState)
            widgetState.value =
              typeof value === 'string' ? value : String(value)
        },
        getMinHeight: () => options.minHeight ?? 42 + PADDING,
        serialize: false,
        read_only: true,
      },
      type: inputSpec.type,
    })
    widget.serialize = false
    addWidget(node, widget)
    return widget
  }

  return widgetConstructor
}
