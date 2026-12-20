import type { GetPublishedWorkflowResponses } from '@comfyorg/ingest-types'

export const outsidePilotShareId = 'outside-pilot-shared-app'

const saveNodeId = 9

export const outsidePilotSharedApp: GetPublishedWorkflowResponses[200] = {
  share_id: outsidePilotShareId,
  workflow_id: 'outside-pilot-shared-app-workflow',
  name: 'Outside Pilot Shared App',
  listed: true,
  publish_time: '2026-12-01T00:00:00Z',
  workflow_json: {
    version: 0.4,
    last_node_id: saveNodeId,
    last_link_id: 0,
    nodes: [
      {
        id: saveNodeId,
        type: 'SaveImage',
        pos: [400, 200],
        size: [315, 270],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [{ name: 'images', type: 'IMAGE', link: null }],
        outputs: [],
        properties: { 'Node name for S&R': 'SaveImage' },
        widgets_values: ['ComfyUI'],
      },
    ],
    links: [],
    groups: [],
    config: {},
    extra: {
      ds: { offset: [0, 0], scale: 1 },
      linearData: { inputs: [], outputs: [saveNodeId] },
    },
  },
  assets: [],
}
