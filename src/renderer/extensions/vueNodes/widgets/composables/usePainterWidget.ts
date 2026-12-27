import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { InputSpec as InputSpecV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import {
  getNodeWidgetValue,
  setNodeWidgetValue,
} from '@/core/graph/widgets/nodeWidgetValues'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { usePainterDraftStore } from '@/renderer/extensions/painter/painterDraftStore'
import { uploadPainterDrawing } from '@/renderer/extensions/painter/uploadPainterDrawing'
import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

function canvasSize(node: LGraphNode, name: string): number {
  const value = getNodeWidgetValue(node, name)
  return typeof value === 'number' && value > 0 ? value : 512
}

function transparentImage(node: LGraphNode): Promise<Blob | null> {
  const canvas = document.createElement('canvas')
  canvas.width = canvasSize(node, 'width')
  canvas.height = canvasSize(node, 'height')
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
}

async function serializePainterValue(
  node: LGraphNode,
  name: string,
): Promise<string> {
  const stored = getNodeWidgetValue(node, name)
  const value = typeof stored === 'string' ? stored : ''
  const graphId = node.graph?.rootGraph.id
  if (!graphId) return value

  const id = widgetId(graphId, node.id, name)
  const drafts = usePainterDraftStore()
  drafts.captureLiveDrawing(id)
  const draft = drafts.getDraft(id)
  const drawing = draft?.mask === value ? draft.image : undefined
  if (!drawing && value) return value

  const blob = await (drawing ?? transparentImage(node))
  if (!blob) return value

  const upload = await uploadPainterDrawing(node.id, blob)
  if (!upload.ok) throw upload.error
  if (getNodeWidgetValue(node, name) !== stored) return upload.path
  const current = drafts.getDraft(id)
  if (current !== draft && !current?.image) return upload.path
  drafts.markUploaded(id, draft, upload.path)
  setNodeWidgetValue(node, name, upload.path)
  return upload.path
}

export const usePainterWidget = (): ComfyWidgetConstructorV2 => {
  return (node: LGraphNode, inputSpec: InputSpecV2): IBaseWidget => {
    const widget = node.addWidget(
      'painter',
      inputSpec.name,
      inputSpec.default,
      null,
      { hideInPanel: true },
    )
    widget.serializeValue = () => serializePainterValue(node, widget.name)
    return widget
  }
}
