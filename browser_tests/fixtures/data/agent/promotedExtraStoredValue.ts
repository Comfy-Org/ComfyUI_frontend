import type { WorkflowJSON } from '@comfyorg/comfy-multi-player'

import { AGENT_SUBGRAPH_HOST_ID } from '@e2e/fixtures/data/agent/agentSubgraphFollower'

/** Both document cases use positional storage so only the extra value varies. */
export function withPositionalHostValues(
  seed: WorkflowJSON,
  count: number,
): WorkflowJSON {
  const host = seed.nodes.find(
    ({ id }) => String(id) === String(AGENT_SUBGRAPH_HOST_ID),
  )
  if (!host) throw new Error('seed has no subgraph host')
  const values = host.widgets_values
  if (!Array.isArray(values) || values.length !== 2)
    throw new Error(
      'expected a subgraph host with a two-element widgets_values array',
    )
  if (count !== 2 && count !== 3)
    throw new Error('expected two or three stored host values')
  if (count === 3) host.widgets_values = [...values, 'stored extra value']
  if ('widgets_values_form' in host) delete host.widgets_values_form
  return seed
}
