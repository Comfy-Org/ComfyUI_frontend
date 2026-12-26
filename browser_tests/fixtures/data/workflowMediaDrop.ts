import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

export const workflowMediaUrl =
  'https://comfyanonymous.github.io/ComfyUI_examples/hidream/hidream_dev_example.png?filename=url-drop-workflow.png'

const sourceGraphId = '2019a65c-908a-42ea-9d38-09799ee35f5a'

export const workflowJsonFixture = {
  id: sourceGraphId,
  version: 0.4,
  last_node_id: 0,
  last_link_id: 0,
  nodes: [],
  links: [],
  extra: {
    linearData: { inputs: [[`${sourceGraphId}:3:seed`, 'seed']] },
  },
} satisfies ComfyWorkflowJSON
