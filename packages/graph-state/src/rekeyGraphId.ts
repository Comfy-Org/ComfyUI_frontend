import type { UUID } from '@comfyorg/graph-model/uuid'

import { useEntityIdStore } from './entityIdStore'
import { useGraphMetadataStore } from './graphMetadataStore'

type GraphIdOwner = { kind: 'root' } | { kind: 'subgraph'; rootGraphId: UUID }

/** Whether a live root graph already holds `id`, so no other root may take it. */
export function isRootGraphIdHeld(id: UUID): boolean {
  return useGraphMetadataStore().hasRoot(id) || useEntityIdStore().has(id)
}

export function rekeyGraphId(
  previousId: UUID,
  nextId: UUID,
  owner: GraphIdOwner,
): boolean {
  if (previousId === nextId) return true

  const metadata = useGraphMetadataStore()
  const entityIds = useEntityIdStore()
  const occupied =
    owner.kind === 'root'
      ? isRootGraphIdHeld(nextId)
      : metadata.has(owner.rootGraphId, nextId)

  if (occupied) {
    return false
  }

  if (owner.kind === 'root') {
    metadata.rekeyRoot(previousId, nextId)
    entityIds.rekey(previousId, nextId)
  } else {
    metadata.rekeyGraph(owner.rootGraphId, previousId, nextId)
  }
  return true
}
