import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

/**
 * The core `PrimitiveCombo` node from Comfy-Org/ComfyUI#17934, injected into
 * `object_info` so the spec does not depend on the pinned CI backend.
 */
export const primitiveComboNodeDef: ComfyNodeDef = {
  name: 'PrimitiveCombo',
  display_name: 'Combo',
  description: '',
  category: 'utilities/primitive',
  python_module: 'comfy_extras.nodes_primitive',
  output_node: false,
  output: ['COMBO'],
  output_is_list: [false],
  output_name: ['COMBO'],
  input: {
    required: {
      value: ['COMBO', { socketless: true, multiselect: false, options: [] }]
    },
    optional: {
      source: ['STRING', { default: '', socketless: true, multiline: false }]
    }
  },
  input_order: { required: ['value'], optional: ['source'] }
}
