import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

export const CANVAS_IMAGE_PREVIEW_WIDGET = '$$canvas-image-preview'
export const ANIM_PREVIEW_WIDGET = '$$comfy_animation_preview'
export const VIDEO_PREVIEW_WIDGET = 'video-preview'
export const SUBGRAPH_HOST_PREVIEW = '$$subgraph-host-preview'

const MEDIA_PREVIEW_WIDGETS = new Set([
  CANVAS_IMAGE_PREVIEW_WIDGET,
  ANIM_PREVIEW_WIDGET,
  VIDEO_PREVIEW_WIDGET,
])

export function isMediaPreviewWidgetName(name: string): boolean {
  return MEDIA_PREVIEW_WIDGETS.has(name)
}

/** The name a preview exposure addresses `node`'s preview `name` by: one name for every image, animation, or video preview, and a nested host's exposure names unchanged. */
export function previewSourceName(
  node: LGraphNode | undefined,
  name: string,
): string {
  if (node?.isSubgraphNode() || !isMediaPreviewWidgetName(name)) return name
  return CANVAS_IMAGE_PREVIEW_WIDGET
}

/** The name of `node`'s own preview region; a subgraph node's never matches one of its preview exposures. */
export function ownPreviewName(node: LGraphNode): string {
  return node.isSubgraphNode()
    ? SUBGRAPH_HOST_PREVIEW
    : CANVAS_IMAGE_PREVIEW_WIDGET
}
