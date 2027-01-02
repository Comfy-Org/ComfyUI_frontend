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
  copyWidgets: ['model_file', 'width', 'height'],
  copyProperties: viewerProperties,
}

const loaderOutputEnds = Object.fromEntries(
  loaderOutputs.map((name) => [name, ['loader', name] as const]),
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

export const load3dSplit: NodeSplitRule = {
  type: 'Load3D',
  blocker: viewerBlocker,
  nodes: {
    loader,
    render: { type: 'Render3D' },
  },
  connect: loaderOutputs.map((name) => [
    ['loader', name],
    ['render', name],
  ]),
  outputs: {
    image: ['render', 'image'],
    mask: ['render', 'mask'],
    normal: ['render', 'normal'],
    ...loaderOutputEnds,
  },
}

export const load3dMeshSplit: NodeSplitRule = {
  type: 'Load3D',
  blocker: meshBlocker,
  nodes: {
    loader,
    components: { type: 'Get3DComponents' },
    render: {
      type: 'RenderMesh',
      copyWidgets: ['width', 'height'],
    },
  },
  connect: [
    [
      ['loader', 'model_3d'],
      ['components', 'model_3d'],
    ],
    [
      ['components', 'mesh'],
      ['render', 'mesh'],
    ],
    ...(['model_3d_info', 'camera_info'] as const).map(
      (name) =>
        [
          ['loader', name],
          ['render', name],
        ] as const,
    ),
  ],
  outputs: {
    image: ['render', 'image'],
    mask: ['render', 'mask'],
    ...loaderOutputEnds,
  },
}
