import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import upscale from '@/prototypes/des1417/fixtures/upscale.json'

const EMPTY = {
  id: 'd1417000-0000-4000-8000-000000000004',
  revision: 0,
  last_node_id: 0,
  last_link_id: 0,
  nodes: [],
  links: [],
  groups: [],
  config: {},
  extra: { ds: { scale: 1, offset: [0, 0] as [number, number] } },
  version: 0.4,
}

/** Workflows the assistant makes, which are not saved anywhere yet. */
export const newWorkflows: Record<string, ComfyWorkflowJSON | undefined> = {
  'Upscale a photo': EMPTY,
  'Upscale a sketch': JSON.parse(
    JSON.stringify({
      ...upscale,
      id: 'd1417000-0000-4000-8000-000000000005',
    }).replace('product-shot.png', 'bottle-sketch.png'),
  ),
}
