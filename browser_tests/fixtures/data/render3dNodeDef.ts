import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

/** Render 3D as the Load 3D conversion assumes it, for backends that do not have the node yet. */
export const render3dNodeDef: ComfyNodeDef = {
  name: 'Render3D',
  display_name: 'Render 3D',
  description: '',
  category: '3d',
  output_node: false,
  python_module: 'comfy_extras.nodes_load_3d',
  input: {
    required: {
      model_3d: ['FILE_3D', {}],
      model_3d_info: ['LOAD3D_MODEL_INFO', {}],
      camera_info: ['LOAD3D_CAMERA', {}],
      background_color: ['STRING', { default: '#000000' }],
      light_intensity: ['FLOAT', { default: 1, min: 0, max: 10 }],
    },
    optional: {
      light_info: ['LOAD3D_LIGHT_INFO', {}],
      bg_image: ['IMAGE', {}],
    },
  },
  input_order: {
    required: [
      'model_3d',
      'model_3d_info',
      'camera_info',
      'background_color',
      'light_intensity',
    ],
    optional: ['light_info', 'bg_image'],
  },
  output: ['IMAGE', 'MASK', 'IMAGE', 'IMAGE'],
  output_name: ['image', 'mask', 'normal', 'depth'],
}
