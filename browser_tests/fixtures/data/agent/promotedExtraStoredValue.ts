import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'

import { AGENT_SUBGRAPH_HOST_ID } from '@e2e/fixtures/data/agent/agentSubgraphFollower'

/** Sizes the seeded subgraph host's stored value array to `count` entries. */
export function withStoredHostValues(
  seed: WorkflowJSON,
  count: number
): WorkflowJSON {
  const host = seed.nodes.find(
    ({ id }) => String(id) === String(AGENT_SUBGRAPH_HOST_ID)
  )
  if (!host) throw new Error('seed has no subgraph host')
  const values = [...(host.widgets_values as unknown[])]
  while (values.length < count) values.push('stored extra value')
  host.widgets_values = values
  // No `widgets_values_form`: the document keeps the positional array
  // (`opaque_widgets`) that a promoted write indexes.
  delete (host as { widgets_values_form?: unknown }).widgets_values_form
  return seed
}
