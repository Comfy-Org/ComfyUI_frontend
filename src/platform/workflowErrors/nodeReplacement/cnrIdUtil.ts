import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'

export function getCnrIdFromProperties(
  properties: Record<string, unknown> | undefined | null,
): string | undefined {
  if (typeof properties?.cnr_id === 'string' && properties.cnr_id.length > 0)
    return properties.cnr_id
  if (typeof properties?.aux_id === 'string') return properties.aux_id
  return undefined
}

export function getCnrIdFromNode(node: LGraphNode): string | undefined {
  return getCnrIdFromProperties(node.properties)
}
