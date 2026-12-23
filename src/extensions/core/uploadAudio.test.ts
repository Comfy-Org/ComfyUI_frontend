import type { IStringComboWidget } from '@comfyorg/graph-model/widgets'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromAny } from '@total-typescript/shoehorn'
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
import { t } from '@/i18n'
import { createTestNode } from '@/lib/litegraph/src/__fixtures__/nodeHelpers'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import '@/scripts/domWidget'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { api } from '@/scripts/api'
import { app } from '@/scripts/app'
import { useDomWidgetStore } from '@/stores/domWidgetStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import type { ComfyExtension } from '@/types/comfy'
import { uploadTimeoutMs } from '@/utils/uploadTimeout'

const {
  mockMediaRecorderConstruct,
  mockMediaRecorderStart,
  mockMediaRecorderStop,
  mockStopAllTracks,
} = vi.hoisted(() => {
  return {
    mockMediaRecorderConstruct: vi.fn(),
    mockMediaRecorderStart: vi.fn(),
    mockMediaRecorderStop: vi.fn(),
    mockStopAllTracks: vi.fn(),
  }
})

type FileHandler = (files: File[]) => Promise<unknown>
let capturedDragDrop: FileHandler | undefined
let capturedPaste: FileHandler | undefined

vi.mock(import('extendable-media-recorder'), () => ({
  MediaRecorder: fromAny(
    class MockMediaRecorder {
      start = mockMediaRecorderStart
      stop = mockMediaRecorderStop

      constructor() {
        mockMediaRecorderConstruct()
      }
    },
  ),
}))

vi.mock(import('@/composables/node/useNodeDragAndDrop'), () => ({
  useNodeDragAndDrop: (_node, options) => {
    capturedDragDrop = options.onDrop
  },
}))

vi.mock(import('@/composables/node/useNodeFileInput'), () => ({
  useNodeFileInput: () => ({ openFileSelection: vi.fn() }),
}))

vi.mock(import('@/composables/node/useNodePaste'), () => ({
  useNodePaste: (_node, options) => {
    capturedPaste = options.onPaste
  },
}))

vi.mock(import('@/i18n'))

vi.mock(
  import('@/renderer/extensions/vueNodes/widgets/utils/audioUtils'),
  () => ({
    getResourceURL: (subfolder, filename, type = 'input') =>
      `/view?filename=${filename}&subfolder=${subfolder}&type=${type}`,
    splitFilePath: (path) => ['', path],
  }),
)

vi.mock(import('@/scripts/api'))

vi.mock(import('@/scripts/app'))

vi.mock(import('@/utils/graphTraversalUtil'))

vi.mock(import('@/services/audioService'), () => ({
  useAudioService: () => ({
    stopAllTracks: mockStopAllTracks,
    registerWavEncoder: vi.fn(),
    convertBlobToFileAndSubmit: vi.fn(),
  }),
}))

const { audioWidgetExtension, recordAudioExtension, uploadAudioExtension } =
  await import('./uploadAudio')

async function getCustomWidget(extension: ComfyExtension, widgetName: string) {
  if (!extension.getCustomWidgets) {
    throw new Error(`${extension.name} does not register custom widgets`)
  }
  const widgets = await extension.getCustomWidgets(app)
  return widgets[widgetName]
}

function createFile(name = 'clip.mp3'): File {
  return new File(['audio'], name, { type: 'audio/mpeg' })
}

function successResponse(name: string, subfolder?: string) {
  return new Response(JSON.stringify({ name, subfolder }), { status: 200 })
}

function failResponse(status = 500) {
  return new Response(null, {
    status,
    statusText: 'Server Error',
  })
}

let graph: LGraph

beforeEach(() => {
  const ownedGraph = new LGraph()
  graph = ownedGraph
  const domWidgets = useDomWidgetStore()
  onTestFinished(() => {
    expect(domWidgets.widgetStates.size).toBe(0)
  })
  return () => ownedGraph.clear()
})

function createAudioNode() {
  const node = createTestNode(graph)
  const audioWidget = node.addCustomWidget<IStringComboWidget>({
    name: 'audio',
    type: 'combo',
    value: 'previous.mp3',
    y: 0,
    options: { values: ['previous.mp3'] },
    callback: vi.fn(),
  })
  node.addDOMWidget('audioUI', 'audioUI', document.createElement('audio'))
  node.isUploading = false
  assert.exists(node.graph)
  vi.spyOn(node.graph, 'setDirtyCanvas')
  node.onWidgetChanged = vi.fn()

  return { audioWidget, node }
}

async function loadAudioUploadWidget() {
  const widget = await getCustomWidget(uploadAudioExtension, 'AUDIOUPLOAD')
  return (node: LGraphNode, inputName: string) =>
    widget(node, inputName, ['AUDIOUPLOAD', {}], app)
}

describe('Comfy.UploadAudio AUDIOUPLOAD widget', () => {
  beforeEach(() => {
    capturedDragDrop = undefined
    capturedPaste = undefined
  })

  it('creates the upload button without an input socket', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { node } = createAudioNode()

    AUDIOUPLOAD(node, 'upload')

    const uploadWidget = node.widgets?.find((w) => w.name === 'upload')
    expect(uploadWidget).toMatchObject({
      type: 'button',
      name: 'upload',
      value: '',
      callback: expect.any(Function),
      options: { socketless: true },
    })
  })

  it('does not preview an empty audio option', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { audioWidget, node } = createAudioNode()
    audioWidget.value = 'none'
    audioWidget.options.values = ['none']

    AUDIOUPLOAD(node, 'upload')

    expect(api.apiURL).not.toHaveBeenCalled()

    audioWidget.value = ''
    audioWidget.options.values = []
    audioWidget.callback?.(audioWidget.value)
    expect(api.apiURL).not.toHaveBeenCalled()

    audioWidget.value = 'none'
    audioWidget.options.values = ['none', 'other.mp3']
    audioWidget.callback?.(audioWidget.value)
    expect(api.apiURL).toHaveBeenCalledWith(
      '/view?filename=none&subfolder=&type=input',
    )
  })

  function registerAudioListNode() {
    useNodeDefStore().addNodeDef({
      name: 'LoadAudioList',
      display_name: 'Load Audio List',
      category: 'audio',
      python_module: 'custom_nodes.audio_list',
      description: '',
      input: {
        required: {
          audio: [['a.mp3', 'b.mp3'], { audio_upload: true, min: 0, max: 2 }],
        },
      },
      output: [],
      output_is_list: [],
      output_name: [],
      output_node: false,
      deprecated: false,
      experimental: false,
    })
  }

  function createAudioListNode() {
    registerAudioListNode()
    const nodeParts = createAudioNode()
    Object.assign(nodeParts.audioWidget, { value: ['a.mp3', 'b.mp3'] })
    Object.assign(nodeParts.node, { type: 'LoadAudioList' })
    return nodeParts
  }

  it('previews the newest file of a list-valued audio picker', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { node } = createAudioListNode()

    AUDIOUPLOAD(node, 'upload')

    expect(api.apiURL).toHaveBeenCalledWith(
      '/view?filename=b.mp3&subfolder=&type=input',
    )
  })

  it('appends an upload to a list-valued audio picker within its max', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { audioWidget, node } = createAudioListNode()
    AUDIOUPLOAD(node, 'upload')
    vi.mocked(api.fetchApi).mockResolvedValueOnce(successResponse('c.mp3'))

    await capturedDragDrop!([createFile('c.mp3')])

    expect(audioWidget.value).toEqual(['b.mp3', 'c.mp3'])
    expect(node.onWidgetChanged).toHaveBeenCalledWith(
      'audio',
      ['b.mp3', 'c.mp3'],
      ['a.mp3', 'b.mp3'],
      audioWidget,
    )
  })

  it('uploads every dropped clip into a list-valued audio picker and skips a failed one', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { audioWidget, node } = createAudioListNode()
    AUDIOUPLOAD(node, 'upload')
    vi.mocked(api.fetchApi)
      .mockResolvedValueOnce(successResponse('c.mp3'))
      .mockResolvedValueOnce(failResponse())
      .mockResolvedValueOnce(successResponse('e.mp3'))

    await capturedDragDrop!([
      createFile('c.mp3'),
      createFile('d.mp3'),
      createFile('e.mp3'),
    ])

    expect(audioWidget.value).toEqual(['c.mp3', 'e.mp3'])
    expect(node.isUploading).toBe(false)
  })

  it('sets isUploading while upload is in progress and clears it after success', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { audioWidget, node } = createAudioNode()
    AUDIOUPLOAD(node, 'upload')

    let resolveUpload: (response: ReturnType<typeof successResponse>) => void
    vi.mocked(api.fetchApi).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveUpload = resolve
      }),
    )

    const upload = capturedDragDrop!([createFile()])

    expect(node.isUploading).toBe(true)
    expect(audioWidget.value).toBe('clip.mp3')

    resolveUpload!(successResponse('uploaded.mp3', 'pasted'))
    await upload

    expect(node.isUploading).toBe(false)
    expect(audioWidget.value).toBe('pasted/uploaded.mp3')
    expect(audioWidget.options.values).toContain('pasted/uploaded.mp3')
    expect(node.onWidgetChanged).toHaveBeenCalledWith(
      'audio',
      'pasted/uploaded.mp3',
      'clip.mp3',
      audioWidget,
    )
    expect(node.graph?.setDirtyCanvas).toHaveBeenCalledWith(true)
  })

  it('rejects concurrent audio uploads without starting another request', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { node } = createAudioNode()
    AUDIOUPLOAD(node, 'upload')
    node.isUploading = true

    const result = await capturedDragDrop!([createFile()])

    expect(result).toEqual([])
    expect(useToast().warning).toHaveBeenCalledWith('g.uploadAlreadyInProgress')
    expect(api.fetchApi).not.toHaveBeenCalled()
  })

  it('rolls back the widget value and clears isUploading when upload fails', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { audioWidget, node } = createAudioNode()
    AUDIOUPLOAD(node, 'upload')
    vi.mocked(api.fetchApi).mockResolvedValueOnce(failResponse())

    await capturedPaste!([createFile()])

    expect(node.isUploading).toBe(false)
    expect(audioWidget.value).toBe('previous.mp3')
    expect(useToast().warning).toHaveBeenCalledWith('g.uploadFailed')
    expect(t).toHaveBeenCalledWith('g.uploadFailed', {
      reason: '500 - Server Error',
    })
    expect(node.graph?.setDirtyCanvas).toHaveBeenCalledWith(true)
  })

  it('rolls back the widget value and clears isUploading when upload throws synchronously', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { audioWidget, node } = createAudioNode()
    AUDIOUPLOAD(node, 'upload')
    const error = new Error('Upload failed before request promise')
    vi.mocked(api.fetchApi).mockImplementationOnce(() => {
      throw error
    })

    await capturedDragDrop!([createFile()])

    expect(node.isUploading).toBe(false)
    expect(audioWidget.value).toBe('previous.mp3')
    expect(useToast().warning).toHaveBeenCalledWith('g.uploadFailed')
    expect(t).toHaveBeenCalledWith('g.uploadFailed', { reason: error.message })
    expect(node.graph?.setDirtyCanvas).toHaveBeenCalledWith(true)
  })

  it('gives the upload a deadline that grows with the file size', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { node } = createAudioNode()
    AUDIOUPLOAD(node, 'upload')
    vi.mocked(api.fetchApi).mockResolvedValueOnce(successResponse('clip.mp3'))
    const file = createFile()

    await capturedDragDrop!([file])

    expect(api.fetchApi).toHaveBeenCalledWith(
      '/upload/image',
      expect.objectContaining({ timeoutMs: uploadTimeoutMs([file]) }),
    )
  })

  it('says the upload timed out and clears isUploading when the deadline passes', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { audioWidget, node } = createAudioNode()
    AUDIOUPLOAD(node, 'upload')
    vi.mocked(api.fetchApi).mockRejectedValueOnce(
      new DOMException('Fetch timeout', 'TimeoutError'),
    )

    await capturedDragDrop!([createFile()])

    expect(node.isUploading).toBe(false)
    expect(audioWidget.value).toBe('previous.mp3')
    expect(useToast().warning).toHaveBeenCalledWith('g.uploadTimedOut')
    expect(useToast().warning).not.toHaveBeenCalledWith('g.uploadFailed')
  })

  it('returns early when no files are provided', async () => {
    const AUDIOUPLOAD = await loadAudioUploadWidget()
    const { node } = createAudioNode()
    AUDIOUPLOAD(node, 'upload')

    const result = await capturedDragDrop!([])

    expect(result).toEqual([])
    expect(node.isUploading).toBe(false)
    expect(api.fetchApi).not.toHaveBeenCalled()
  })
})

async function loadAudioUIWidget() {
  const widget = await getCustomWidget(audioWidgetExtension, 'AUDIO_UI')
  return (node: LGraphNode, inputName: string) =>
    widget(node, inputName, ['AUDIO_UI', {}], app)
}

describe('Comfy.AudioWidget AUDIO_UI widget', () => {
  it('excludes the audio player from workflow and prompt serialization', async () => {
    const AUDIO_UI = await loadAudioUIWidget()
    const node = createTestNode(graph)
    node.constructor.nodeData = {
      name: 'LoadAudio',
      display_name: 'Load Audio',
      description: '',
      category: 'audio',
      python_module: 'nodes_audio',
      inputs: {},
      outputs: [],
      output_node: false,
    }

    AUDIO_UI(node, 'audioUI')
    const domWidget = node.widgets?.find(({ name }) => name === 'audioUI')

    assert.exists(domWidget)
    expect(domWidget.serialize).toBe(false)
    expect(domWidget.options.serialize).toBe(false)
    expect(
      useDomWidgetStore().activeWidgetStates.map(({ widget }) => widget),
    ).toEqual([domWidget])
  })
})

async function loadAudioRecordWidget() {
  const widget = await getCustomWidget(recordAudioExtension, 'AUDIO_RECORD')
  return (node: LGraphNode, inputName: string) =>
    widget(node, inputName, ['AUDIO_RECORD', {}], app)
}

const RECORDER_FAILURE_REPORT = {
  surface: 'assets',
  errorType: 'failure_starting_audio_recorder',
  tags: {
    failure_kind: 'caught_unexpected',
    feature_area: 'assets',
    operation: 'execute',
    outcome: 'recovered',
  },
  level: 'error',
}

async function pressRecord() {
  const AUDIO_RECORD = await loadAudioRecordWidget()
  const node = createTestNode(graph)
  AUDIO_RECORD(node, 'record')
  const recordWidget = node.widgets?.find(({ type }) => type === 'audiorecord')

  assert.exists(recordWidget)
  assert.exists(recordWidget.callback)
  await recordWidget.callback(recordWidget.value)

  return recordWidget
}

describe('Comfy.RecordAudio AUDIO_RECORD widget', () => {
  it('starts recording without reporting a failure', async () => {
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({}) },
    })

    const recordWidget = await pressRecord()

    expect(mockMediaRecorderConstruct).toHaveBeenCalledTimes(1)
    expect(mockMediaRecorderStart).toHaveBeenCalledTimes(1)
    expect(recordWidget.label).toBe('g.stopRecording')
    expect(reportError).not.toHaveBeenCalled()
    expect(useToast().warning).not.toHaveBeenCalled()
  })

  it('reports a recorder start failure after the microphone was granted', async () => {
    const accessError = new Error('recorder start failed')
    mockMediaRecorderStart.mockImplementationOnce(() => {
      throw accessError
    })
    mockMediaRecorderStop.mockImplementationOnce(() => {
      throw new Error('recorder stop failed')
    })
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue({}) },
    })

    await pressRecord()

    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      accessError,
      RECORDER_FAILURE_REPORT,
    )
    expect(mockMediaRecorderStop).toHaveBeenCalledTimes(1)
  })

  it('reports a recorder construction failure and releases the granted stream', async () => {
    const constructionError = new Error('mime type unsupported')
    mockMediaRecorderConstruct.mockImplementationOnce(() => {
      throw constructionError
    })
    const stream = { id: 'granted-stream' }
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn().mockResolvedValue(stream) },
    })

    const recordWidget = await pressRecord()

    expect(reportError).toHaveBeenCalledTimes(1)
    expect(reportError).toHaveBeenCalledWith(
      constructionError,
      RECORDER_FAILURE_REPORT,
    )
    expect(mockStopAllTracks).toHaveBeenCalledWith(stream)
    expect(useToast().warning).toHaveBeenCalledWith('g.recordingFailedToStart')
    expect(useToast().warning).not.toHaveBeenCalledWith('g.micPermissionDenied')
    expect(recordWidget.label).toBe('g.startRecording')
  })

  it('treats a rejected getUserMedia as a permission denial rather than a fault', async () => {
    const permissionError = new DOMException(
      'Permission denied',
      'NotAllowedError',
    )
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockRejectedValue(permissionError),
      },
    })

    await pressRecord()

    expect(useToast().warning).toHaveBeenCalledWith('g.micPermissionDenied')
    expect(reportError).not.toHaveBeenCalled()
    expect(mockMediaRecorderConstruct).not.toHaveBeenCalled()
  })

  it('reports a non-permission getUserMedia failure', async () => {
    const accessError = new DOMException('No microphone found', 'NotFoundError')
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: vi.fn().mockRejectedValue(accessError) },
    })

    await pressRecord()

    expect(reportError).toHaveBeenCalledWith(
      accessError,
      RECORDER_FAILURE_REPORT,
    )
    expect(useToast().warning).toHaveBeenCalledWith('g.recordingFailedToStart')
    expect(useToast().warning).not.toHaveBeenCalledWith('g.micPermissionDenied')
    expect(mockMediaRecorderConstruct).not.toHaveBeenCalled()
  })
})
