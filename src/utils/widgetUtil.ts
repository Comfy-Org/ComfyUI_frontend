import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useDialogService } from '@/services/dialogService'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

export type WidgetValue = boolean | number | string | object | undefined

export function getWidgetDefaultValue(
  spec: InputSpec | undefined,
): WidgetValue {
  if (!spec) return undefined

  if (spec.default !== undefined) return spec.default as WidgetValue

  switch (spec.type) {
    case 'INT':
    case 'FLOAT':
      return 0
    case 'BOOLEAN':
      return false
    case 'STRING':
      return ''
    default:
      if (Array.isArray(spec.options) && spec.options.length > 0) {
        return spec.options[0] as WidgetValue
      }
      return undefined
  }
}

export function renameWidget(
  widget: IBaseWidget,
  node: LGraphNode,
  newLabel: string,
): boolean {
  const label = newLabel || undefined
  const input =
    (widget.widgetId &&
      node.inputs.find((inp) => inp.widgetId === widget.widgetId)) ||
    node.inputs.find((inp) => inp.widget?.name === widget.name)
  const widgetState = widget.widgetId
    ? useWidgetValueStore().getWidget(widget.widgetId)
    : undefined

  widget.label = label
  if (widgetState) widgetState.label = label
  if (input) input.label = label

  node.graph?.trigger('node:slot-label:changed', {
    nodeId: node.id,
    slotType: NodeSlotType.INPUT,
  })

  return true
}

export async function promptWidgetLabel(
  widget: IBaseWidget,
  t: (key: string) => string,
): Promise<string | null> {
  return useDialogService().prompt({
    title: t('g.rename'),
    message: t('g.enterNewNamePrompt'),
    defaultValue: widget.label,
    placeholder: widget.name,
  })
}

export async function promptRenameWidget(
  widget: IBaseWidget,
  node: LGraphNode,
  t: (key: string) => string,
): Promise<string | null> {
  const rawLabel = await promptWidgetLabel(widget, t)
  if (rawLabel === null) return null

  const normalizedLabel = rawLabel.trim()
  if (!normalizedLabel) return null

  if (!renameWidget(widget, node, normalizedLabel)) return null

  widget.callback?.(widget.value)
  useCanvasStore().canvas?.setDirty(true)
  return normalizedLabel
}
