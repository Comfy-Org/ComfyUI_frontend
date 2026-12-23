import { widgetId } from '@comfyorg/graph-model/widgetId'
import { useWidgetValueStore } from '@comfyorg/graph-state/widgetValueStore'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import { resolveNodeRootGraphId } from '@comfyorg/litegraph/litegraph'
import type { CustomInputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import WidgetTextPreview from '@/renderer/extensions/vueNodes/widgets/components/WidgetTextPreview.vue'
import { useApp } from '@/scripts/appInstance'
import { ComponentWidgetImpl, addWidget } from '@/scripts/domWidget'
import { ComfyWidgets } from '@/scripts/widgets'

const PREVIEW_WIDGET_NAME = 'preview_text'
const MODE_WIDGET_NAME = 'preview_mode'

const inputSpecTextPreview: CustomInputSpec = {
  name: PREVIEW_WIDGET_NAME,
  type: 'TEXT_PREVIEW',
  isPreview: true,
}

export function addTextPreviewWidgets(node: LGraphNode) {
  const widgetStore = useWidgetValueStore()
  let fallbackValue = ''

  const storedPreview = () => {
    const graphId = resolveNodeRootGraphId(
      node,
      useApp().rootGraphOrUndefined?.id,
    )
    return graphId
      ? widgetStore.getWidget(widgetId(graphId, node.id, PREVIEW_WIDGET_NAME))
      : undefined
  }

  const preview = new ComponentWidgetImpl<string | object>({
    node,
    name: PREVIEW_WIDGET_NAME,
    component: WidgetTextPreview,
    inputSpec: inputSpecTextPreview,
    type: 'textPreview',
    options: {
      serialize: false,
      hideInPanel: true,
      getMinHeight: () => 60,
      getValue: () => {
        const stored = storedPreview()?.value
        return typeof stored === 'string' ? stored : fallbackValue
      },
      setValue: (value: string | object) => {
        fallbackValue = typeof value === 'string' ? value : ''
        const state = storedPreview()
        if (state) state.value = fallbackValue
      },
    },
  })
  preview.serialize = false
  addWidget(node, preview)

  const modeWidget = ComfyWidgets['BOOLEAN'](
    node,
    MODE_WIDGET_NAME,
    [
      'BOOLEAN',
      { label_on: 'Markdown', label_off: 'Plain text', default: false },
    ],
    useApp(),
  ).widget

  modeWidget.options.serialize = false
  modeWidget.serialize = false
}

export function toPreviewText(text: unknown): string {
  if (text == null) return ''
  if (Array.isArray(text))
    return text.filter((part) => part != null).join('\n\n')
  return String(text)
}
