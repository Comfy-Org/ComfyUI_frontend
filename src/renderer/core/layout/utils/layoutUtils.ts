import type { LinkId } from '@comfyorg/graph-model/linkId'
import type { RerouteId } from '@comfyorg/graph-model/rerouteId'

export function makeLinkSegmentKey(
  linkId: LinkId,
  rerouteId: RerouteId | null,
): string {
  return `${linkId}:${rerouteId ?? 'final'}`
}
