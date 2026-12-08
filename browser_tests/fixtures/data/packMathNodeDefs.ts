import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

function packNode(
  name: string,
  python_module: string,
  required: NonNullable<ComfyNodeDef['input']>['required'],
  output: string,
): ComfyNodeDef {
  return {
    name,
    display_name: name,
    description: '',
    category: 'math',
    output_node: false,
    python_module,
    input: { required },
    input_order: { required: Object.keys(required ?? {}) },
    output: [output],
  }
}

/** Definitions for the pack math nodes the conversion spec uses, so it runs on a backend without the packs. */
export const packMathNodeDefs: ComfyNodeDef[] = [
  packNode(
    'JWIntegerAdd',
    'custom_nodes.comfyui-various',
    { a: ['INT', { default: 0 }], b: ['INT', { default: 0 }] },
    'INT',
  ),
  packNode(
    'JWIntegerDiv',
    'custom_nodes.comfyui-various',
    { a: ['INT', { default: 0 }], b: ['INT', { default: 0 }] },
    'FLOAT',
  ),
  packNode(
    'CM_IntBinaryOperation',
    'custom_nodes.ComfyMath',
    {
      op: [['Add', 'Sub', 'Mul', 'Div', 'Mod', 'Pow']],
      a: ['INT', { default: 0 }],
      b: ['INT', { default: 0 }],
    },
    'INT',
  ),
  packNode(
    'CM_FloatBinaryCondition',
    'custom_nodes.ComfyMath',
    {
      op: [['Eq', 'Neq', 'Gt', 'Gte', 'Lt', 'Lte']],
      a: ['FLOAT', { default: 0 }],
      b: ['FLOAT', { default: 0 }],
    },
    'BOOLEAN',
  ),
]
