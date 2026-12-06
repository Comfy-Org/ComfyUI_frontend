import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

export const MISSING_PACK_NODE_TYPES = [
  'TEST_MISSING_PACK_NODE_A',
  'TEST_MISSING_PACK_NODE_B'
]

function packNode(name: string): ComfyNodeDef {
  return {
    name,
    display_name: name,
    description: '',
    category: 'test-missing-node-pack',
    python_module: 'custom_nodes.test-missing-node-pack',
    output_node: true,
    input: { required: {} },
    output: [],
    output_name: [],
    output_is_list: []
  }
}

export const MISSING_PACK_NODE_DEFS: Record<string, ComfyNodeDef> =
  Object.fromEntries(
    MISSING_PACK_NODE_TYPES.map((type) => [type, packNode(type)])
  )
