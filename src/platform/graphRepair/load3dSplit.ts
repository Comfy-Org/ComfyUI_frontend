import { useLoad3dService } from '@/extensions/core/load3d/services/load3dService'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { NodeSplitRule } from '@/platform/graphRepair/nodeSplit'
import { parseAnnotatedPath } from '@/utils/createAnnotatedPath'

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

const loader = {
  type: 'Load3DAdvanced',
  offset: () => [0, 0] as const,
  widgets: { model_file: 'model_file', width: 'width', height: 'height' },
  properties: viewerProperties,
}

const loaderOutputEnds = Object.fromEntries(
  loaderOutputs.map((name) => [name, { key: 'loader', output: name }]),
)

function viewerBlocker(node: LGraphNode) {
  const viewer = useLoad3dService().getLoad3d(node)
  if (
    viewer &&
    (viewer.isRecording() || viewer.getRecordingManager().hasRecording())
  )
    return 'retainedData'
}

function meshBlocker(node: LGraphNode) {
  const blocker = viewerBlocker(node)
  if (blocker) return blocker
  const modelFile = node.widgets?.find(
    (widget) => widget.name === 'model_file',
  )?.value
  if (typeof modelFile !== 'string' || !modelFile || modelFile === 'none')
    return
  const { filepath } = parseAnnotatedPath(modelFile)
  if (!/\.(glb|gltf|obj|stl)$/i.test(filepath)) return 'unsupportedFormat'
}

/** Load 3D becomes Load 3D (Advanced) feeding Render 3D. */
export const load3dSplit: NodeSplitRule = {
  type: 'Load3D',
  blocker: viewerBlocker,
  nodes: {
    loader,
    render: {
      type: 'Render3D',
      offset: (replaced) => [replaced.size[0] + 60, 0],
      widgets: {},
      properties: [],
    },
  },
  connect: loaderOutputs.map((name) => ({
    origin: { key: 'loader', output: name },
    target: { key: 'render', input: name },
  })),
  inputs: {},
  outputs: {
    image: { key: 'render', output: 'image' },
    mask: { key: 'render', output: 'mask' },
    normal: { key: 'render', output: 'normal' },
    ...loaderOutputEnds,
  },
}

/** Load 3D becomes Load 3D (Advanced) feeding Get 3D Components and Render Mesh. */
export const load3dMeshSplit: NodeSplitRule = {
  type: 'Load3D',
  blocker: meshBlocker,
  nodes: {
    loader,
    components: {
      type: 'Get3DComponents',
      offset: (replaced) => [replaced.size[0] + 60, 0],
      widgets: {},
      properties: [],
    },
    render: {
      type: 'RenderMesh',
      offset: (replaced) => [replaced.size[0] + 360, 0],
      widgets: { width: 'width', height: 'height' },
      properties: [],
    },
  },
  connect: [
    {
      origin: { key: 'loader', output: 'model_3d' },
      target: { key: 'components', input: 'model_3d' },
    },
    {
      origin: { key: 'components', output: 'mesh' },
      target: { key: 'render', input: 'mesh' },
    },
    ...(['model_3d_info', 'camera_info'] as const).map((name) => ({
      origin: { key: 'loader', output: name },
      target: { key: 'render', input: name },
    })),
  ],
  inputs: {},
  outputs: {
    image: { key: 'render', output: 'image' },
    mask: { key: 'render', output: 'mask' },
    ...loaderOutputEnds,
  },
}
