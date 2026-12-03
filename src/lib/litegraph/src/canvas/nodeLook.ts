import type {
  LGraphCanvas,
  LGraphNode
} from '@comfyorg/graph-model/entityRegistry'

import { lookSignature } from '@/lib/litegraph/src/canvas/renderSignature'
import type { LookPart } from '@/lib/litegraph/src/canvas/renderSignature'
import { LGraphBadge } from '@/lib/litegraph/src/LGraphBadge'
import { badgeRows } from '@/lib/litegraph/src/nodeBadgeDraw'

const TEXT_ENDS = 16

function valueParts(value: unknown): LookPart[] {
  if (value == null || typeof value === 'number' || typeof value === 'boolean')
    return [String(value)]
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return [text.length, text.slice(0, TEXT_ENDS), text.slice(-TEXT_ENDS)]
}

/**
 * Everything {@link LGraphCanvas.drawNode} reads to draw a node, apart from the
 * zoom: when this changes, a picture of the node is stale.
 */
export function nodeLook(lgCanvas: LGraphCanvas, node: LGraphNode): number {
  const [width, height] = node.renderingSize
  const parts: LookPart[] = [
    node.id,
    node.type,
    node.title,
    width,
    height,
    node.mode,
    node.renderingColor,
    node.renderingBgColor,
    node.renderingBoxColor,
    node.renderingShape,
    node.title_mode,
    node.has_errors,
    node.progress,
    node.imageIndex,
    node.selected,
    node.mouseOver?.inputId,
    node.mouseOver?.outputId,
    node.mouseOver?.overWidget?.name,
    lgCanvas.low_quality,
    lgCanvas.editor_alpha,
    lgCanvas.node_title_color,
    lgCanvas.title_text_font,
    lgCanvas.inner_text_font,
    lgCanvas.render_shadows,
    lgCanvas.node_widget?.[0] === node ? lgCanvas.node_widget[1].name : ''
  ]
  for (const [key, style] of Object.entries(node.strokeStyles)) {
    const stroke = style.call(node)
    parts.push(key, stroke && JSON.stringify(stroke))
  }
  for (const row of badgeRows(node)) parts.push(row.text, row.fgColor)
  for (const entry of node.badges) {
    const badge = entry instanceof LGraphBadge ? entry : entry()
    parts.push(badge.text, badge.fgColor, badge.bgColor)
  }
  for (const image of node.imgs ?? [])
    parts.push(...valueParts(image.src), image.complete, image.naturalWidth)
  for (const button of node.title_buttons) parts.push(button.visible)
  for (const widget of node.widgets ?? []) {
    parts.push(
      widget.name,
      widget.label,
      widget.hidden,
      widget.disabled,
      widget.computedDisabled,
      ...valueParts(widget.value)
    )
  }
  node.inputs.forEach((input, slot) =>
    parts.push(
      input.label ?? input.name,
      String(input.type),
      node.isInputConnected(slot)
    )
  )
  node.outputs.forEach((output, slot) =>
    parts.push(
      output.label ?? output.name,
      String(output.type),
      node.isOutputConnected(slot)
    )
  )
  return lookSignature(parts)
}
