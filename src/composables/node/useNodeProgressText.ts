import { widgetId } from '@comfyorg/graph-model/widgetId'

import { resolveNodeRootGraphId } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useTextPreviewWidget } from '@/renderer/extensions/vueNodes/widgets/composables/useProgressTextWidget'
import { useApp } from '@/scripts/appInstance'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

const TEXT_PREVIEW_WIDGET_NAME = '$$node-text-preview'

export function useNodeProgressText() {
  const textPreviewWidget = useTextPreviewWidget()

  const findTextPreviewWidget = (node: LGraphNode) =>
    node.widgets?.find((w) => w.name === TEXT_PREVIEW_WIDGET_NAME)

  const addTextPreviewWidget = (node: LGraphNode) =>
    textPreviewWidget(node, {
      name: TEXT_PREVIEW_WIDGET_NAME,
      type: 'progressText',
    })

  function showTextPreview(node: LGraphNode, text: string) {
    const widget = findTextPreviewWidget(node) ?? addTextPreviewWidget(node)
    widget.value = text
    node.setDirtyCanvas(true)
  }

  function removeTextPreview(node: LGraphNode) {
    if (!node.widgets) return

    const widgetIdx = node.widgets.findIndex(
      (w) => w.name === TEXT_PREVIEW_WIDGET_NAME,
    )

    if (widgetIdx > -1) {
      node.widgets[widgetIdx].onRemove?.()
      node.widgets.splice(widgetIdx, 1)
      const graphId = resolveNodeRootGraphId(node, useApp().rootGraph.id)
      useWidgetValueStore().deleteWidget(
        widgetId(graphId, node.id, TEXT_PREVIEW_WIDGET_NAME),
      )
    }
  }

  return {
    showTextPreview,
    removeTextPreview,
  }
}
