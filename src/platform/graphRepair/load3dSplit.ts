import type { NodeSplitRule } from '@/platform/graphRepair/nodeSplit'

const viewerProperties = [
  'Camera Config',
  'Scene Config',
  'Model Config',
  'Light Config',
  'Resource Folder',
  'Last Time Model File',
  'Last Time Model Folder',
]

const loaderOutputs = ['model_3d', 'model_3d_info', 'camera_info'] as const
const sizeOutputs = ['width', 'height'] as const

/** Load 3D becomes Load 3D (Advanced) feeding Render 3D. */
export const load3dSplit: NodeSplitRule = {
  type: 'Load3D',
  nodes: {
    loader: {
      type: 'Load3DAdvanced',
      offset: () => [0, 0],
      widgets: { model_file: 'model_file', width: 'width', height: 'height' },
      properties: viewerProperties,
    },
    render: {
      type: 'Render3D',
      offset: (replaced) => [replaced.size[0] + 60, 0],
      widgets: {},
      properties: [],
    },
  },
  connect: [...loaderOutputs, ...sizeOutputs].map((name) => ({
    origin: { key: 'loader', output: name },
    target: { key: 'render', input: name },
  })),
  inputs: {},
  outputs: {
    image: { key: 'render', output: 'image' },
    mask: { key: 'render', output: 'mask' },
    normal: { key: 'render', output: 'normal' },
    ...Object.fromEntries(
      loaderOutputs.map((name) => [name, { key: 'loader', output: name }]),
    ),
  },
}
