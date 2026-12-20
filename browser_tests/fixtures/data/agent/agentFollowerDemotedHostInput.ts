import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'

import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { AGENT_SUBGRAPH_HOST_ID } from '@e2e/fixtures/data/agent/agentSubgraphFollower'

export const demotedHostWorkflowId = 'c2827000-0000-4000-8000-000000000001'
export const demotedHostMessageId = 'c2827000-0000-4000-8000-000000000002'
export const demotedHostThreadId = 'c2827000-0000-4000-8000-000000000003'
export const demotedHostDocText = 'a photo of a harbour'
export const demotedHostDocSeed = 7
export const demotedHostEditedText = 'a photo of a lighthouse'

export const demotedHostCatalog: WidgetCatalog = {
  types: {
    AgentClipSource: { widget_order: [] },
    CLIPTextEncode: { widget_order: ['text'] },
    KSampler: {
      widget_order: [
        'seed',
        'control_after_generate',
        'steps',
        'cfg',
        'sampler_name',
        'scheduler',
        'denoise',
      ],
    },
  },
}

/**
 * The saved workflow as the cloud doc host mints an uncatalogued subgraph
 * host: promoted values declared by name (`text`, `seed`), carrying values
 * that differ from the local asset so a catch-up is observable.
 */
export function declaredHostSeed(): WorkflowJSON {
  const seed = structuredClone(subgraphWorkflow) as WorkflowJSON
  const host = seed.nodes.find(
    ({ id }) => String(id) === String(AGENT_SUBGRAPH_HOST_ID),
  )
  if (!host)
    throw new Error(`asset has no subgraph host ${AGENT_SUBGRAPH_HOST_ID}`)
  Object.assign(host, {
    widgets_values: [demotedHostDocText, demotedHostDocSeed],
    widgets_values_form: { order: ['text', 'seed'] },
  })
  return seed
}
