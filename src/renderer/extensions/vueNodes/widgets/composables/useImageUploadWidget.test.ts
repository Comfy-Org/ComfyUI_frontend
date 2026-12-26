import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { IComboWidget } from '@comfyorg/graph-model/widgets'
import type { InputSpec } from '@comfyorg/object-info-parser'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import type { useNodeImageUpload } from '@/composables/node/useNodeImageUpload'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useImageUploadWidget } from '@/renderer/extensions/vueNodes/widgets/composables/useImageUploadWidget'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { isWidgetVisibleOnSurface } from '@/types/widgetVisibility'

type CapturedImageUploadOptions = Parameters<typeof useNodeImageUpload>[1]

const mocks = vi.hoisted(() => ({
  capturedUploadOptions: undefined as CapturedImageUploadOptions | undefined,
  openFileSelection: vi.fn(),
  showPreview: vi.fn(),
  captureCanvasState: vi.fn(),
}))

vi.mock(import('@/composables/node/useNodeImage'), () => ({
  useNodeImage: () => ({ showPreview: mocks.showPreview }),
  useNodeVideo: () => ({ showPreview: mocks.showPreview }),
}))

vi.mock<unknown>(import('@/composables/node/useNodeImageUpload'), () => ({
  useNodeImageUpload: (
    _node: LGraphNode,
    options: CapturedImageUploadOptions,
  ) => {
    mocks.capturedUploadOptions = options
    return { openFileSelection: mocks.openFileSelection }
  },
}))

vi.mock(import('@/i18n'))

vi.mock(import('@/utils/litegraphUtil'))

function createUploadNode(initialValue: string = 'missing.png') {
  const onWidgetChanged = vi.fn()
  const node = new LGraphNode('LoadImage', 'LoadImage')
  node.onWidgetChanged = onWidgetChanged
  const fileComboWidget = node.addWidget(
    'combo',
    'image',
    initialValue,
    () => undefined,
    { values: ['missing.png'] },
  ) as IComboWidget

  return { fileComboWidget, node, onWidgetChanged }
}

function construct(node: LGraphNode) {
  useImageUploadWidget()(
    node,
    'upload',
    [
      'IMAGEUPLOAD',
      { imageInputName: 'image', image_upload: true },
    ] as InputSpec,
    fromPartial({}),
  )
}

function constructVideo(node: LGraphNode) {
  useImageUploadWidget()(
    node,
    'upload',
    [
      'IMAGEUPLOAD',
      { imageInputName: 'image', video_upload: true },
    ] as InputSpec,
    fromPartial({}),
  )
}

const outputFolderCases: {
  name: string
  value: string | ResultItem
  expected: string
}[] = [
  {
    name: 'formats dropped ResultItems from their own type',
    value: {
      filename: 'generated.png',
      subfolder: 'runs',
      type: 'output',
    },
    expected: 'runs/generated.png [output]',
  },
  {
    name: 'formats string uploads from the declared image folder',
    value: 'uploaded.png',
    expected: 'uploaded.png [output]',
  },
]

beforeEach(() => {
  useWorkflowStore().activeWorkflow = fromPartial({
    changeTracker: { captureCanvasState: mocks.captureCanvasState },
  })
  vi.mocked(useNodeOutputStore().setNodeOutputs).mockImplementation(
    () => undefined,
  )
})

describe('useImageUploadWidget', () => {
  beforeEach(() => {
    mocks.capturedUploadOptions = undefined
    mocks.captureCanvasState.mockClear()
    vi.stubGlobal('requestAnimationFrame', vi.fn())
  })

  it('creates the upload button without an input socket', () => {
    const { node } = createUploadNode()

    construct(node)

    const uploadWidget = node.widgets?.find((w) => w.name === 'upload')
    expect(uploadWidget?.options.socketless).toBe(true)
  })

  it.for([
    { target: 'combo', options: { values: [] }, shownOffCanvas: false },
    { target: 'text', options: {}, shownOffCanvas: true },
  ] as const)(
    'with a $target target, shows the upload button off the canvas: $shownOffCanvas',
    ({ target, options, shownOffCanvas }) => {
      const node = new LGraphNode('UploadTarget', 'UploadTarget')
      node.addWidget(target, 'image', '', () => undefined, options)

      construct(node)

      const visibility = node.widgets?.find(
        (w) => w.name === 'upload',
      )?.visibility
      assert(visibility)
      const view = { showAdvanced: false }
      expect(isWidgetVisibleOnSurface(visibility, 'vueNode', view)).toBe(
        shownOffCanvas,
      )
      expect(isWidgetVisibleOnSurface(visibility, 'panel', view)).toBe(
        shownOffCanvas,
      )
      expect(isWidgetVisibleOnSurface(visibility, 'canvas', view)).toBe(true)
    },
  )

  it('writes the uploaded file into a text target without listing it', () => {
    const node = new LGraphNode('UploadTarget', 'UploadTarget')
    const target = node.addWidget('text', 'image', '', () => undefined, {
      values: ['suggested.png'],
    })

    construct(node)
    mocks.capturedUploadOptions?.onUploadComplete(['uploaded.png'])

    expect(target.value).toBe('uploaded.png')
    expect(target.options.values).toEqual(['suggested.png'])
  })

  it('lists the uploaded file in a combo target', () => {
    const { fileComboWidget, node } = createUploadNode()

    construct(node)
    mocks.capturedUploadOptions?.onUploadComplete(['uploaded.png'])

    expect(fileComboWidget.options.values).toContain('uploaded.png')
  })

  it('emits onWidgetChanged after upload changes the combo widget value', () => {
    const { fileComboWidget, node, onWidgetChanged } = createUploadNode()

    construct(node)

    mocks.capturedUploadOptions?.onUploadComplete(['uploaded.png'])

    expect(fileComboWidget.value).toBe('uploaded.png')
    expect(useNodeOutputStore().setNodeOutputs).toHaveBeenCalledWith(
      node,
      'uploaded.png',
      {
        isAnimated: false,
      },
    )
    expect(onWidgetChanged).toHaveBeenCalledWith(
      'image',
      'uploaded.png',
      'missing.png',
      fileComboWidget,
    )
  })

  it('gives video upload widgets a filter for uploadable videos', () => {
    const { node } = createUploadNode()
    constructVideo(node)

    expect(
      mocks.capturedUploadOptions?.fileFilter?.(
        new File([], 'extensionless', { type: 'video/mp4' }),
      ),
    ).toBe(false)
    expect(
      mocks.capturedUploadOptions?.fileFilter?.(
        new File([], 'clip.mp4', { type: 'video/mp4' }),
      ),
    ).toBe(true)
  })

  it('reserves hover for extensionless videos', () => {
    const { node } = createUploadNode()
    constructVideo(node)

    expect(
      mocks.capturedUploadOptions?.canHandleRejectedFile?.(
        new File([], 'extensionless', { type: 'video/mp4' }),
      ),
    ).toBe(true)
    expect(
      mocks.capturedUploadOptions?.canHandleRejectedFile?.(
        new File([], 'clip.mp4', { type: 'video/mp4' }),
      ),
    ).toBe(false)
    expect(
      mocks.capturedUploadOptions?.canHandleRejectedFile?.(
        new File([], 'image.png', { type: 'image/png' }),
      ),
    ).toBe(false)
    expect(useToast().warning).not.toHaveBeenCalled()
  })

  it('claims and alerts only when a video lacks an extension', () => {
    const { node } = createUploadNode()
    constructVideo(node)

    expect(
      mocks.capturedUploadOptions?.onReject?.([
        new File([], 'extensionless', { type: 'video/mp4' }),
      ]),
    ).toBe(true)

    expect(useToast().warning).toHaveBeenCalledWith(
      'g.videoFilenameExtensionRequired',
    )

    vi.mocked(useToast().warning).mockClear()

    expect(
      mocks.capturedUploadOptions?.onReject?.([
        new File([], 'image.png', { type: 'image/png' }),
      ]),
    ).toBe(false)
    expect(useToast().warning).not.toHaveBeenCalled()
  })

  it('reserves hover and claims the drop for an untyped extensionless file', () => {
    const { node } = createUploadNode()
    constructVideo(node)
    const file = new File([], 'extensionless')

    expect(mocks.capturedUploadOptions?.canHandleRejectedFile?.(file)).toBe(
      true,
    )
    expect(useToast().warning).not.toHaveBeenCalled()
    expect(mocks.capturedUploadOptions?.onReject?.([file])).toBe(true)
    expect(useToast().warning).toHaveBeenCalledWith(
      'g.videoFilenameExtensionRequired',
    )
  })

  it('previews the combo value once the initial frame runs', () => {
    const { node } = createUploadNode('beach.jpg')
    const frame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame)

    construct(node)
    frame.mock.calls[0][0]()

    expect(useNodeOutputStore().setNodeOutputs).toHaveBeenCalledWith(
      node,
      'beach.jpg',
      {
        isAnimated: false,
      },
    )
  })

  it.for([
    {
      name: 'classic image',
      vue: false,
      build: construct,
      previewCalls: [[{ block: false }]],
    },
    { name: 'Vue image', vue: true, build: construct, previewCalls: [] },
    {
      name: 'Vue video',
      vue: true,
      build: constructVideo,
      previewCalls: [[{ block: false }]],
    },
  ])(
    'updates outputs and schedules the required legacy preview for $name when the combo changes',
    ({ vue, build, previewCalls }) => {
      const previousMode = LiteGraph.vueNodesMode
      onTestFinished(() => {
        LiteGraph.vueNodesMode = previousMode
      })
      LiteGraph.vueNodesMode = vue
      const { fileComboWidget, node } = createUploadNode()
      build(node)
      fileComboWidget.value = 'beach.jpg'

      fileComboWidget.callback?.('beach.jpg')

      expect(useNodeOutputStore().setNodeOutputs).toHaveBeenCalledWith(
        node,
        'beach.jpg',
        { isAnimated: false },
      )
      expect(mocks.showPreview.mock.calls).toEqual(previewCalls)
    },
  )

  it('does not preview a combo whose value is still unset', () => {
    const { fileComboWidget, node } = createUploadNode()
    Object.assign(fileComboWidget, { value: undefined })
    const frame = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame)

    construct(node)
    frame.mock.calls[0][0]()

    expect(useNodeOutputStore().setNodeOutputs).not.toHaveBeenCalled()
    expect(mocks.showPreview).toHaveBeenCalled()
  })

  it.for(outputFolderCases)('$name', ({ value, expected }) => {
    const { fileComboWidget, node } = createUploadNode()
    const constructor = useImageUploadWidget()

    constructor(
      node,
      'upload',
      [
        'IMAGEUPLOAD',
        {
          imageInputName: 'image',
          image_upload: true,
          image_folder: 'output',
        },
      ] as InputSpec,
      fromPartial({}),
    )

    mocks.capturedUploadOptions?.onUploadComplete([value])

    expect(fileComboWidget.value).toBe(expected)
  })

  it('captures canvas state after upload so the draft persists the new value', () => {
    const { fileComboWidget, node } = createUploadNode()
    const constructor = useImageUploadWidget()

    constructor(
      node,
      'upload',
      [
        'IMAGEUPLOAD',
        { imageInputName: 'image', image_upload: true },
      ] as InputSpec,
      fromPartial({}),
    )

    mocks.capturedUploadOptions?.onUploadComplete(['uploaded.png'])

    expect(fileComboWidget.value).toBe('uploaded.png')
    expect(mocks.captureCanvasState).toHaveBeenCalled()
  })

  it('captures canvas state when the server keeps the optimistic filename', () => {
    const { fileComboWidget, node } = createUploadNode()
    const constructor = useImageUploadWidget()

    constructor(
      node,
      'upload',
      [
        'IMAGEUPLOAD',
        { imageInputName: 'image', image_upload: true },
      ] as InputSpec,
      fromPartial({}),
    )

    mocks.capturedUploadOptions?.onUploadStart?.([
      new File([], 'uploaded.png', { type: 'image/png' }),
    ])
    mocks.capturedUploadOptions?.onUploadComplete(['uploaded.png'])

    expect(fileComboWidget.value).toBe('uploaded.png')
    expect(mocks.captureCanvasState).toHaveBeenCalled()
  })
})
