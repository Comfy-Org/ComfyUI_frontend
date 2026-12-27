import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

export const missingExampleNodeWorkflow: ComfyWorkflowJSON = {
  last_node_id: 2,
  last_link_id: 0,
  nodes: [
    {
      id: 1,
      type: 'MissingExampleNode',
      pos: [120, 180],
      size: [260, 140],
      flags: {},
      order: 0,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: [],
    },
  ],
  links: [],
  version: 0.4,
}
