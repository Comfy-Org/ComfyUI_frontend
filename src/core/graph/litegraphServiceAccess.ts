import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

interface LitegraphServiceAccess {
  addNodeInput(node: LGraphNode, inputSpec: InputSpec): void
  fitView(): void
}

export let useLitegraphServiceAccess: () => LitegraphServiceAccess

export function provideLitegraphService(
  useService: () => LitegraphServiceAccess,
): void {
  useLitegraphServiceAccess = useService
}
