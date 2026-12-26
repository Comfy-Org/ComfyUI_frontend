import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'

const NODES_PER_GROUP = 4
const GROUPS_PER_ROW = 16
const COLUMN_SPACING = 480
const ROW_SPACING = 2020
const WIDGETS_PER_TYPE = 8

export function createManyWidgetsWorkflow(
  nodeCount: number,
): ComfyWorkflowJSON {
  if (nodeCount % NODES_PER_GROUP !== 0) {
    throw new Error(`nodeCount must be a multiple of ${NODES_PER_GROUP}`)
  }
  const nodes: unknown[] = []
  const links: unknown[] = []
  let lastNodeId = 0
  let lastLinkId = 0
  for (let group = 0; group < nodeCount / NODES_PER_GROUP; group++) {
    const x = (group % GROUPS_PER_ROW) * COLUMN_SPACING
    const y = Math.floor(group / GROUPS_PER_ROW) * ROW_SPACING
    const latent = ++lastNodeId
    const prompt = ++lastNodeId
    const sampler = ++lastNodeId
    const manyWidgets = ++lastNodeId
    const latentImage = ++lastLinkId
    const positive = ++lastLinkId
    const text = ++lastLinkId
    const base = { flags: {}, mode: 0 }
    nodes.push(
      {
        ...base,
        id: latent,
        type: 'EmptyLatentImage',
        pos: [x, y + 1250],
        size: [300, 106],
        order: nodes.length,
        outputs: [{ name: 'LATENT', type: 'LATENT', links: [latentImage] }],
        properties: { 'Node name for S&R': 'EmptyLatentImage' },
        widgets_values: [512, 512, 1],
      },
      {
        ...base,
        id: prompt,
        type: 'CLIPTextEncode',
        pos: [x, y + 1420],
        size: [300, 180],
        order: nodes.length + 1,
        inputs: [
          { name: 'clip', type: 'CLIP', link: null },
          {
            name: 'text',
            type: 'STRING',
            widget: { name: 'text' },
            link: text,
          },
        ],
        outputs: [
          { name: 'CONDITIONING', type: 'CONDITIONING', links: [positive] },
        ],
        properties: { 'Node name for S&R': 'CLIPTextEncode' },
        widgets_values: ['beautiful landscape'],
      },
      {
        ...base,
        id: sampler,
        type: 'KSampler',
        pos: [x, y + 1650],
        size: [300, 262],
        order: nodes.length + 2,
        inputs: [
          { name: 'model', type: 'MODEL', link: null },
          { name: 'positive', type: 'CONDITIONING', link: positive },
          { name: 'negative', type: 'CONDITIONING', link: null },
          { name: 'latent_image', type: 'LATENT', link: latentImage },
        ],
        outputs: [{ name: 'LATENT', type: 'LATENT', links: [] }],
        properties: { 'Node name for S&R': 'KSampler' },
        widgets_values: [0, 'randomize', 20, 8, 'euler', 'normal', 1],
      },
      {
        ...base,
        id: manyWidgets,
        type: 'DevToolsNodeWithManyWidgets',
        pos: [x, y],
        size: [300, 1200],
        order: nodes.length + 3,
        outputs: [{ name: 'text', type: 'STRING', links: [text] }],
        properties: { 'Node name for S&R': 'DevToolsNodeWithManyWidgets' },
        widgets_values: Array.from({ length: WIDGETS_PER_TYPE }, (_, index) => [
          index,
          0.5,
          'first',
          false,
          'text',
        ]).flat(),
      },
    )
    links.push(
      [latentImage, latent, 0, sampler, 3, 'LATENT'],
      [positive, prompt, 0, sampler, 1, 'CONDITIONING'],
      [text, manyWidgets, 0, prompt, 1, 'STRING'],
    )
  }
  return zComfyWorkflow.parse({
    last_node_id: lastNodeId,
    last_link_id: lastLinkId,
    nodes,
    links,
    groups: [],
    config: {},
    extra: { ds: { scale: 0.5, offset: [0, 0] } },
    version: 0.4,
  })
}
