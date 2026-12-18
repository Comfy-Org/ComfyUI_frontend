import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import {
  getNodeWidgetValue,
  setNodeWidgetValue
} from '@/core/graph/widgets/nodeWidgetValues'
import { uploadPainterDrawing } from '@/renderer/extensions/painter/uploadPainterDrawing'
import { usePainterDraftStore } from '@/renderer/extensions/painter/painterDraftStore'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { InputSpec as InputSpecV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

async function serializePainterValue(
  node: LGraphNode,
  name: string
): Promise<string> {
  const stored = getNodeWidgetValue(node, name)
  const value = typeof stored === 'string' ? stored : ''
  const graphId = node.graph?.rootGraph.id
  if (!graphId) return value

  const id = widgetId(graphId, node.id, name)
  const drafts = usePainterDraftStore()
  const draft = drafts.getDraft(id)
  if (!draft?.image || draft.mask !== value) return value

  const blob = await draft.image
  if (!blob) return value

  const upload = await uploadPainterDrawing(node.id, blob)
  if (!upload.ok) throw upload.error
  if (getNodeWidgetValue(node, name) !== stored) return upload.path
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
      { hideInPanel: true }
    )
    widget.serializeValue = () => serializePainterValue(node, widget.name)
    return widget
  }
}
