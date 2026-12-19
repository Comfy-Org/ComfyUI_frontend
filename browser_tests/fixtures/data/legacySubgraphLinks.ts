import type { WidgetCatalog } from '@comfyorg/comfy-multi-player'

import workflow from '@e2e/assets/subgraphs/subgraph-with-two-save-image-links.json' with { type: 'json' }
import { agentReplayNodeDefs } from '@e2e/fixtures/data/agentReplayNodeDefs'

export const WORKFLOW_ID = '52620000-0000-4000-8000-000000000001'
export const DEFINITION = workflow.definitions.subgraphs[0]
export const CATALOG: WidgetCatalog = {
  types: {
    LoadImage: { widget_order: ['image', 'upload'] },
    SaveImage: { widget_order: ['filename_prefix'] },
  },
}

export const NODE_DEFS = {
  LoadImage: agentReplayNodeDefs.LoadImage,
  SaveImage: agentReplayNodeDefs.SaveImage,
}

export function savedWorkflow(linkFormat: 'object' | 'array' | 'mixed') {
  const links = DEFINITION.links.map((link, index) =>
    linkFormat === 'array' || (linkFormat === 'mixed' && index === 0)
      ? [
          link.id,
          link.origin_id,
          link.origin_slot,
          link.target_id,
          link.target_slot,
          link.type,
        ]
      : link,
  )
  return {
    ...workflow,
    definitions: { subgraphs: [{ ...DEFINITION, links }] },
  }
}
