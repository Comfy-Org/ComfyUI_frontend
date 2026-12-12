import type {
  LGraphCanvas,
  LGraphNode
} from '@comfyorg/graph-model/entityRegistry'

import { lookSignature } from '@/lib/litegraph/src/canvas/renderSignature'
import type { LookPart } from '@/lib/litegraph/src/canvas/renderSignature'
import { LGraphBadge } from '@/lib/litegraph/src/LGraphBadge'
import { badgeDrawObjects, badgeRows } from '@/lib/litegraph/src/nodeBadgeDraw'

const textHashes = new WeakMap<object, { text: string; hash: number }>()

function textHash(owner: object, text: string): number {
  const last = textHashes.get(owner)
  if (last?.text === text) return last.hash
  const hash = lookSignature([text])
  textHashes.set(owner, { text, hash })
  return hash
}

function valueParts(owner: object, value: unknown): LookPart[] {
  if (value == null || typeof value === 'number' || typeof value === 'boolean')
    return [String(value)]
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  return [text.length, textHash(owner, text)]
}

function badgeParts(badge: LGraphBadge): LookPart[] {
  const { icon } = badge
  return [
    badge.text,
    badge.fgColor,
    badge.bgColor,
    badge.fontSize,
    badge.padding,
    badge.height,
    badge.cornerRadius,
    badge.xOffset,
    badge.yOffset,
    badge.centerOnCapHeight,
    icon?.unicode,
    icon?.fontFamily,
    icon?.image?.src,
    icon?.color,
    icon?.bgColor,
    icon?.fontSize,
    icon?.size,
    icon?.circlePadding,
    icon?.xOffset,
    icon?.yOffset
  ]
}

/**
 * Everything {@link LGraphCanvas.drawNode} reads to draw a node, apart from the
 * zoom: when this changes, a picture of the node is stale. `undefined` when the
 * look cannot be read, such as a widget value that cannot be serialized or an
 * extension callback that throws: such a node is always drawn live.
 */
export function nodeLook(
  lgCanvas: LGraphCanvas,
  node: LGraphNode
): number | undefined {
  try {
    return lookSignature(lookParts(lgCanvas, node))
  } catch {
    return undefined
  }
}

function lookParts(lgCanvas: LGraphCanvas, node: LGraphNode): LookPart[] {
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
  for (const badge of badgeDrawObjects(node, badgeRows(node)))
    parts.push(...badgeParts(badge))
  for (const entry of node.badges) {
    parts.push(...badgeParts(entry instanceof LGraphBadge ? entry : entry()))
  }
  for (const image of node.imgs ?? [])
    parts.push(
      ...valueParts(image, image.src),
      image.complete,
      image.naturalWidth
    )
  for (const button of node.title_buttons) parts.push(button.visible)
  for (const widget of node.widgets ?? []) {
    parts.push(
      widget.name,
      widget.label,
      widget.hidden,
      widget.disabled,
      widget.computedDisabled,
      widget.options.precision,
      widget.options.round,
      ...valueParts(widget, widget.value)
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
  return parts
}
