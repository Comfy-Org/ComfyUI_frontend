import { zClipboardItems } from '@comfyorg/graph-model/workflowSchema'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { effectScope } from 'vue'
import type { EffectScope } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  forgetCanvasCopy,
  pasteFromCanvasClipboard,
} from '@/core/graph/clipboard/canvasClipboard'
import { CANVAS_CLIPBOARD_KEY } from '@/core/graph/clipboard/clipboardStorage'
import {
  serializeItems,
  insertItems,
} from '@/core/graph/clipboard/graphTransfer'
import type {
  LGraphCanvas,
  LGraphNode,
  Positionable,
} from '@/lib/litegraph/src/litegraph'
import { setProjectSwitching } from '@/platform/workspace/projects/projectSwitchState'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { createMockLGraphNode } from '@/utils/__tests__/litegraphTestUtils'
import { createNode } from '@/utils/createNode'

import { shouldIgnoreCopyPaste } from './clipboardTarget'
import {
  pasteAudioNode,
  pasteAudioNodes,
  pasteImageNode,
  pasteImageNodes,
  pasteVideoNode,
  pasteVideoNodes,
} from './mediaClipboard'
import { useCopy } from './useCopy'
import { useGraphClipboard } from './useGraphClipboard'
import { cloneDataTransfer, usePaste as usePasteImpl } from './usePaste'

vi.mock(import('firebase/auth'))

function createMockNode(): LGraphNode {
  return createMockLGraphNode({
    pos: [0, 0],
    pasteFile: vi.fn(),
    pasteFiles: vi.fn(),
  })
}

function createImageFile(
  name: string = 'test.png',
  type: string = 'image/png',
): File {
  return new File([''], name, { type })
}

function createAudioFile(
  name: string = 'test.mp3',
  type: string = 'audio/mpeg',
): File {
  return new File([''], name, { type })
}

function createVideoFile(
  name: string = 'test.mp4',
  type: string = 'video/mp4',
): File {
  return new File([''], name, { type })
}

function createDataTransfer(files: File[] = []): DataTransfer {
  const dataTransfer = new DataTransfer()
  files.forEach((file) => dataTransfer.items.add(file))
  return dataTransfer
}

function pastedClipboard(kind: 'workflow JSON' | 'an image'): DataTransfer {
  if (kind === 'an image') return createDataTransfer([createImageFile()])
  const dataTransfer = new DataTransfer()
  dataTransfer.setData(
    'text/plain',
    JSON.stringify({ version: '1.0', nodes: [], extra: {} }),
  )
  return dataTransfer
}

function clipboardHtml(data: unknown, attribute = 'data-comfy-metadata') {
  const encoded = btoa(JSON.stringify(data))
  return `<meta charset="utf-8"><div><span ${attribute}="${encoded}"></span></div><span style="white-space:pre-wrap;">Text</span>`
}

function mountRichTextEditor() {
  const editor = document.createElement('div')
  editor.contentEditable = 'true'
  const paragraph = editor.appendChild(document.createElement('p'))
  const chip = paragraph.appendChild(document.createElement('span'))
  chip.contentEditable = 'false'
  const chipLabel = chip.appendChild(document.createElement('span'))
  chipLabel.textContent = 'KSampler #5'
  document.body.append(editor)
  return { editor, paragraph, chipLabel }
}

const mockCanvas = fromPartial<LGraphCanvas>({
  current_node: null,
  graph_mouse: [100, 200],
  selectedItems: new Set<Positionable>(),
})

function selectOnly(node: LGraphNode) {
  mockCanvas.current_node = node
  mockCanvas.selectedItems.add(node)
}

function copiedItems(data: unknown): ReturnType<typeof serializeItems> {
  return zClipboardItems.parse(data)
}

let mockCanvasStore: ReturnType<typeof useCanvasStore>

let mockWorkspaceStore: ReturnType<typeof useWorkspaceStore>
let scope: EffectScope

function usePaste() {
  scope.run(usePasteImpl)
}

afterEach(() => scope.stop())

beforeEach(() => {
  scope = effectScope()
  vi.mocked(insertItems).mockImplementation(() => ({
    created: [],
    nodes: new Map(),
    links: new Map(),
    reroutes: new Map(),
    subgraphs: new Map(),
  }))
  vi.mocked(pasteFromCanvasClipboard).mockImplementation(vi.fn())
  mockWorkspaceStore = useWorkspaceStore()
  mockCanvasStore = useCanvasStore()
  mockCanvasStore.canvas = mockCanvas
  onTestFinished(forgetCanvasCopy)
})

vi.mock(import('@/scripts/app'))

vi.mock(import('@/utils/createNode'), { spy: true })

vi.mock(import('./clipboardTarget'), { spy: true })
vi.mock(import('@/core/graph/clipboard/graphTransfer'), { spy: true })
vi.mock(import('@/core/graph/clipboard/canvasClipboard'), { spy: true })

describe('pasteImageNode', () => {
  beforeEach(() => {
    vi.mocked(createNode).mockImplementation(vi.fn())
  })

  it('should create new LoadImage node when no image node provided', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    const file = createImageFile()
    const dataTransfer = createDataTransfer([file])

    await pasteImageNode(mockCanvas, dataTransfer.items)

    expect(createNode).toHaveBeenCalledWith(mockCanvas, 'LoadImage', undefined)
    expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
  })

  it('should use existing image node when provided', async () => {
    const mockNode = createMockNode()
    const file = createImageFile()
    const dataTransfer = createDataTransfer([file])

    await pasteImageNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
    expect(mockNode.pasteFiles).toHaveBeenCalledWith([file])
  })

  it('should handle multiple image files', async () => {
    const mockNode = createMockNode()
    const file1 = createImageFile('test1.png')
    const file2 = createImageFile('test2.jpg', 'image/jpeg')
    const dataTransfer = createDataTransfer([file1, file2])

    await pasteImageNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).toHaveBeenCalledWith(file1)
    expect(mockNode.pasteFiles).toHaveBeenCalledWith([file1, file2])
  })

  it('should do nothing when no image files present', async () => {
    const mockNode = createMockNode()
    const dataTransfer = createDataTransfer()

    await pasteImageNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).not.toHaveBeenCalled()
    expect(mockNode.pasteFiles).not.toHaveBeenCalled()
  })

  it('should filter non-image items', async () => {
    const mockNode = createMockNode()
    const imageFile = createImageFile()
    const textFile = new File([''], 'test.txt', { type: 'text/plain' })
    const dataTransfer = createDataTransfer([textFile, imageFile])

    await pasteImageNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).toHaveBeenCalledWith(imageFile)
    expect(mockNode.pasteFiles).toHaveBeenCalledWith([imageFile])
  })

  it('should accept image files with empty MIME type when extension is recognized', async () => {
    const mockNode = createMockNode()
    const imageFile = createImageFile('test.jpg', '')
    const dataTransfer = createDataTransfer([imageFile])

    await pasteImageNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).toHaveBeenCalledWith(imageFile)
    expect(mockNode.pasteFiles).toHaveBeenCalledWith([imageFile])
  })
})

describe('pasteImageNodes', () => {
  it('should create multiple nodes for multiple files', async () => {
    const mockNode1 = createMockNode()
    const mockNode2 = createMockNode()
    vi.mocked(createNode)
      .mockResolvedValueOnce(mockNode1)
      .mockResolvedValueOnce(mockNode2)

    const file1 = createImageFile('test1.png')
    const file2 = createImageFile('test2.jpg', 'image/jpeg')

    const result = await pasteImageNodes(mockCanvas, [file1, file2])

    expect(createNode).toHaveBeenCalledTimes(2)
    expect(createNode).toHaveBeenNthCalledWith(
      1,
      mockCanvas,
      'LoadImage',
      undefined,
    )
    expect(createNode).toHaveBeenNthCalledWith(
      2,
      mockCanvas,
      'LoadImage',
      undefined,
    )
    expect(mockNode1.pasteFile).toHaveBeenCalledWith(file1)
    expect(mockNode2.pasteFile).toHaveBeenCalledWith(file2)
    expect(result).toEqual([mockNode1, mockNode2])
  })

  it('passes the node-add source through to createNode', async () => {
    vi.mocked(createNode).mockResolvedValue(createMockNode())

    await pasteImageNodes(
      mockCanvas,
      [createImageFile('dropped.png')],
      'file_drop_alt',
    )

    expect(createNode).toHaveBeenCalledWith(
      mockCanvas,
      'LoadImage',
      'file_drop_alt',
    )
  })

  it('should handle empty file list', async () => {
    const result = await pasteImageNodes(mockCanvas, [])

    expect(createNode).not.toHaveBeenCalled()
    expect(result).toEqual([])
  })
})

describe('pasteAudioNode', () => {
  it('should create new LoadAudio node when no audio node provided', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    const file = createAudioFile()
    const dataTransfer = createDataTransfer([file])

    await pasteAudioNode(mockCanvas, dataTransfer.items)

    expect(createNode).toHaveBeenCalledWith(mockCanvas, 'LoadAudio', undefined)
    expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
  })

  it('should use existing audio node when provided', async () => {
    const mockNode = createMockNode()
    const file = createAudioFile()
    const dataTransfer = createDataTransfer([file])

    await pasteAudioNode(mockCanvas, dataTransfer.items, mockNode)

    expect(createNode).not.toHaveBeenCalled()
    expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
  })

  it('should filter non-audio items', async () => {
    const mockNode = createMockNode()
    const audioFile = createAudioFile()
    const textFile = new File([''], 'test.txt', { type: 'text/plain' })
    const dataTransfer = createDataTransfer([textFile, audioFile])

    await pasteAudioNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).toHaveBeenCalledWith(audioFile)
    expect(mockNode.pasteFiles).toHaveBeenCalledWith([audioFile])
  })

  it('should do nothing when no audio files present', async () => {
    const mockNode = createMockNode()
    const dataTransfer = createDataTransfer()

    await pasteAudioNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).not.toHaveBeenCalled()
    expect(mockNode.pasteFiles).not.toHaveBeenCalled()
  })
})

describe('pasteAudioNodes', () => {
  it('should create multiple nodes for multiple audio files', async () => {
    const mockNode1 = createMockNode()
    const mockNode2 = createMockNode()
    vi.mocked(createNode)
      .mockResolvedValueOnce(mockNode1)
      .mockResolvedValueOnce(mockNode2)

    const file1 = createAudioFile('file1.mp3')
    const file2 = createAudioFile('file2.wav', 'audio/wav')

    const result = await pasteAudioNodes(mockCanvas, [file1, file2])

    expect(createNode).toHaveBeenCalledTimes(2)
    expect(createNode).toHaveBeenNthCalledWith(
      1,
      mockCanvas,
      'LoadAudio',
      undefined,
    )
    expect(createNode).toHaveBeenNthCalledWith(
      2,
      mockCanvas,
      'LoadAudio',
      undefined,
    )
    expect(mockNode1.pasteFile).toHaveBeenCalledWith(file1)
    expect(mockNode2.pasteFile).toHaveBeenCalledWith(file2)
    expect(result).toEqual([mockNode1, mockNode2])
  })

  it('should handle empty file list', async () => {
    const result = await pasteAudioNodes(mockCanvas, [])

    expect(createNode).not.toHaveBeenCalled()
    expect(result).toEqual([])
  })

  it('should handle single audio file', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    const file = createAudioFile()
    const result = await pasteAudioNodes(mockCanvas, [file])

    expect(createNode).toHaveBeenCalledTimes(1)
    expect(result).toEqual([mockNode])
  })
})

describe('pasteVideoNode', () => {
  it('should create new LoadVideo node when no video node provided', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    const file = createVideoFile()
    const dataTransfer = createDataTransfer([file])

    await pasteVideoNode(mockCanvas, dataTransfer.items)

    expect(createNode).toHaveBeenCalledWith(mockCanvas, 'LoadVideo', undefined)
    expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
  })

  it('should use existing video node when provided', async () => {
    const mockNode = createMockNode()
    const file = createVideoFile()
    const dataTransfer = createDataTransfer([file])

    await pasteVideoNode(mockCanvas, dataTransfer.items, mockNode)

    expect(createNode).not.toHaveBeenCalled()
    expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
  })

  it('should filter non-video items', async () => {
    const mockNode = createMockNode()
    const videoFile = createVideoFile()
    const imageFile = createImageFile()
    const dataTransfer = createDataTransfer([imageFile, videoFile])

    await pasteVideoNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).toHaveBeenCalledWith(videoFile)
    expect(mockNode.pasteFiles).toHaveBeenCalledWith([videoFile])
  })

  it('should do nothing when no video files present', async () => {
    const mockNode = createMockNode()
    const dataTransfer = createDataTransfer()

    await pasteVideoNode(mockCanvas, dataTransfer.items, mockNode)

    expect(mockNode.pasteFile).not.toHaveBeenCalled()
    expect(mockNode.pasteFiles).not.toHaveBeenCalled()
  })
})

describe('pasteVideoNodes', () => {
  it('should create multiple nodes for multiple video files', async () => {
    const mockNode1 = createMockNode()
    const mockNode2 = createMockNode()
    vi.mocked(createNode)
      .mockResolvedValueOnce(mockNode1)
      .mockResolvedValueOnce(mockNode2)

    const file1 = createVideoFile('file1.mp4')
    const file2 = createVideoFile('file2.webm', 'video/webm')

    const result = await pasteVideoNodes(mockCanvas, [file1, file2])

    expect(createNode).toHaveBeenCalledTimes(2)
    expect(createNode).toHaveBeenNthCalledWith(
      1,
      mockCanvas,
      'LoadVideo',
      undefined,
    )
    expect(createNode).toHaveBeenNthCalledWith(
      2,
      mockCanvas,
      'LoadVideo',
      undefined,
    )
    expect(mockNode1.pasteFile).toHaveBeenCalledWith(file1)
    expect(mockNode2.pasteFile).toHaveBeenCalledWith(file2)
    expect(result).toEqual([mockNode1, mockNode2])
  })

  it('should handle empty file list', async () => {
    const result = await pasteVideoNodes(mockCanvas, [])

    expect(createNode).not.toHaveBeenCalled()
    expect(result).toEqual([])
  })

  it('should handle single video file', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    const file = createVideoFile()
    const result = await pasteVideoNodes(mockCanvas, [file])

    expect(createNode).toHaveBeenCalledTimes(1)
    expect(result).toEqual([mockNode])
  })
})

describe('usePaste', () => {
  beforeEach(() => {
    mockCanvas.current_node = null
    mockCanvas.selectedItems.clear()
    Object.assign(mockWorkspaceStore, { shiftDown: false })
  })

  it('should ignore paste events without clipboard data', async () => {
    usePaste()

    document.dispatchEvent(new ClipboardEvent('paste'))

    await Promise.resolve()
    expect(createNode).not.toHaveBeenCalled()
    expect(app.loadGraphData).not.toHaveBeenCalled()
    expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
  })

  it('should ignore synthetic BMP placeholders and continue with workflow text paste', async () => {
    usePaste()

    const placeholder = new File([], 'placeholder.bmp', { type: 'image/bmp' })
    const dataTransfer = createDataTransfer([placeholder])
    const workflow = {
      version: 0.4,
      nodes: [],
      links: [],
      groups: [],
      config: {},
      extra: {},
    }
    dataTransfer.setData('text/plain', JSON.stringify(workflow))

    document.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dataTransfer }),
    )

    await vi.waitFor(() => {
      expect(app.loadGraphData).toHaveBeenCalledWith(
        workflow,
        true,
        true,
        null,
        { initiator: 'user' },
      )
    })
    expect(createNode).not.toHaveBeenCalled()
  })

  it('should handle image paste', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    usePaste()

    const file = createImageFile()
    const dataTransfer = createDataTransfer([file])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadImage',
        undefined,
      )
      expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
    })
  })

  it('retains pasted files while node creation is pending', async () => {
    let resolveCreation: (node: LGraphNode | null) => void = () => {
      throw new Error('Node creation has not started')
    }
    const creation = new Promise<LGraphNode | null>((resolve) => {
      resolveCreation = resolve
    })
    const node = createMockNode()
    vi.mocked(createNode).mockReturnValue(creation)
    usePaste()
    const file = createImageFile()
    const clipboardData = createDataTransfer([file])

    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData }))
    clipboardData.items.clear()
    resolveCreation(node)

    await vi.waitFor(() => {
      expect(node.pasteFile).toHaveBeenCalledWith(file)
    })
  })

  it('should handle image paste with empty MIME type by extension', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    usePaste()

    const file = createImageFile('test.jpg', '')
    const dataTransfer = createDataTransfer([file])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadImage',
        undefined,
      )
      expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
    })
  })

  it('should handle audio paste using createNode helper', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    usePaste()

    const file = createAudioFile()
    const dataTransfer = createDataTransfer([file])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadAudio',
        undefined,
      )
      expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
    })
  })

  it('should paste audio onto selected LoadAudio node', async () => {
    const mockNode = createMockLGraphNode({
      is_selected: true,
      pasteFile: vi.fn(),
      pasteFiles: vi.fn(),
    })
    selectOnly(mockNode)
    mockNode.previewMediaType = 'audio'

    usePaste()

    const file = createAudioFile()
    const dataTransfer = createDataTransfer([file])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(createNode).not.toHaveBeenCalled()
      expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
    })
  })

  it('should handle video paste', async () => {
    const mockNode = createMockNode()
    vi.mocked(createNode).mockResolvedValue(mockNode)

    usePaste()

    const file = createVideoFile()
    const dataTransfer = createDataTransfer([file])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(createNode).toHaveBeenCalledWith(
        mockCanvas,
        'LoadVideo',
        undefined,
      )
      expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
    })
  })

  it('should paste video onto selected LoadVideo node', async () => {
    const mockNode = createMockLGraphNode({
      is_selected: true,
      pasteFile: vi.fn(),
      pasteFiles: vi.fn(),
    })
    selectOnly(mockNode)
    mockNode.previewMediaType = 'video'

    usePaste()

    const file = createVideoFile()
    const dataTransfer = createDataTransfer([file])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(createNode).not.toHaveBeenCalled()
      expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
    })
  })

  it.for([
    { clipboard: 'workflow JSON', target: 'editor' },
    { clipboard: 'workflow JSON', target: 'paragraph' },
    { clipboard: 'an image', target: 'paragraph' },
  ] as const)(
    'pasting $clipboard into a contenteditable $target leaves the graph alone',
    ({ clipboard, target }) => {
      const editor = mountRichTextEditor()
      usePaste()

      editor[target].dispatchEvent(
        new ClipboardEvent('paste', {
          bubbles: true,
          clipboardData: pastedClipboard(clipboard),
        }),
      )

      expect(app.loadGraphData).not.toHaveBeenCalled()
      expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
      expect(createNode).not.toHaveBeenCalled()
    },
  )

  it.for(['workflow JSON', 'an image'] as const)(
    'leaves the graph alone when the editor claims %s pasted inside a chip',
    (clipboard) => {
      const editor = mountRichTextEditor()
      editor.editor.addEventListener('paste', (event) => event.preventDefault())
      usePaste()

      editor.chipLabel.dispatchEvent(
        new ClipboardEvent('paste', {
          bubbles: true,
          cancelable: true,
          clipboardData: pastedClipboard(clipboard),
        }),
      )

      expect(app.loadGraphData).not.toHaveBeenCalled()
      expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
      expect(createNode).not.toHaveBeenCalled()
    },
  )

  it('should handle workflow JSON paste', async () => {
    const workflow = { version: '1.0', nodes: [], extra: {} }

    usePaste()

    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/plain', JSON.stringify(workflow))

    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(app.loadGraphData).toHaveBeenCalledWith(
        workflow,
        true,
        true,
        null,
        { initiator: 'user' },
      )
    })
  })

  it.for([
    { version: '1.0', extra: {} },
    { version: '1.0', nodes: [] },
    { version: '1.0', nodes: {}, extra: {} },
  ])('does not load malformed workflow JSON %j', async (workflow) => {
    usePaste()
    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/plain', JSON.stringify(workflow))

    document.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dataTransfer }),
    )

    await vi.waitFor(() => {
      expect(app.loadGraphData).not.toHaveBeenCalled()
      expect(pasteFromCanvasClipboard).toHaveBeenCalled()
    })
  })

  it('preserves text input paste for malformed workflow JSON', async () => {
    vi.mocked(shouldIgnoreCopyPaste).mockReturnValue(false)
    usePaste()
    const input = document.createElement('input')
    input.type = 'text'
    document.body.append(input)
    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/plain', JSON.stringify({ version: '1.0' }))

    input.dispatchEvent(
      new ClipboardEvent('paste', {
        bubbles: true,
        clipboardData: dataTransfer,
      }),
    )

    await vi.waitFor(() => {
      expect(app.loadGraphData).not.toHaveBeenCalled()
      expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
    })
  })

  it.for([
    { clipboard: 'node JSON', collaborator: 'pasteFromClipboard' },
    { clipboard: 'an image', collaborator: 'createNode' },
  ] as const)(
    'pasting $clipboard while the canvas is select-only never reaches $collaborator',
    ({ clipboard, collaborator }) => {
      mockCanvas.selectOnly = true
      onTestFinished(() => {
        mockCanvas.selectOnly = false
      })
      const collaborators = {
        pasteFromClipboard: pasteFromCanvasClipboard,
        createNode,
      }
      usePaste()
      const dataTransfer =
        clipboard === 'an image'
          ? createDataTransfer([createImageFile()])
          : new DataTransfer()
      if (clipboard === 'node JSON') dataTransfer.setData('text/plain', '{}')

      document.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dataTransfer }),
      )

      expect(collaborators[collaborator]).not.toHaveBeenCalled()
    },
  )

  it('should ignore paste when shift is down', () => {
    Object.assign(mockWorkspaceStore, { shiftDown: true })

    usePaste()

    const file = createImageFile()
    const dataTransfer = createDataTransfer([file])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    expect(createNode).not.toHaveBeenCalled()
  })

  it('should use existing image node when selected', () => {
    const mockNode = createMockLGraphNode({
      is_selected: true,
      pasteFile: vi.fn(),
      pasteFiles: vi.fn(),
    })
    selectOnly(mockNode)
    mockNode.previewMediaType = 'image'

    usePaste()

    const file = createImageFile()
    const dataTransfer = createDataTransfer([file])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    expect(mockNode.pasteFile).toHaveBeenCalledWith(file)
  })

  it('should prefer the selected image node when mixed media is pasted', async () => {
    const mockNode = createMockLGraphNode({
      is_selected: true,
      pasteFile: vi.fn(),
      pasteFiles: vi.fn(),
    })
    selectOnly(mockNode)
    mockNode.previewMediaType = 'image'

    usePaste()

    const audioFile = createAudioFile()
    const imageFile = createImageFile()
    const dataTransfer = createDataTransfer([audioFile, imageFile])
    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(mockNode.pasteFile).toHaveBeenCalledWith(imageFile)
    })
    expect(mockNode.pasteFiles).toHaveBeenCalledWith([imageFile])
    expect(createNode).not.toHaveBeenCalled()
  })

  it('should call canvas pasteFromClipboard for non-workflow text', () => {
    usePaste()

    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/plain', 'just some text')

    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    expect(pasteFromCanvasClipboard).toHaveBeenCalledWith(mockCanvas)
  })

  it('installs copy and paste together and removes both on disposal', () => {
    const data = {
      nodes: [],
      groups: [],
      reroutes: [],
      links: [],
      subgraphs: [],
    }
    vi.mocked(serializeItems).mockReturnValue(copiedItems(data))
    scope.run(useGraphClipboard)
    const clipboardData = new DataTransfer()
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData }))

    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData }))

    expect(insertItems).toHaveBeenCalledWith(
      mockCanvas,
      data,
      expect.any(Object),
    )

    scope.stop()
    vi.mocked(insertItems).mockClear()
    vi.mocked(serializeItems).mockClear()
    document.dispatchEvent(new ClipboardEvent('copy', { clipboardData }))
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData }))

    expect(serializeItems).not.toHaveBeenCalled()
    expect(insertItems).not.toHaveBeenCalled()
  })

  it('accepts validated legacy data-metadata clipboard items', async () => {
    const data = { nodes: [] }
    const html = clipboardHtml(data, 'data-metadata')

    usePaste()

    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/html', html)
    dataTransfer.setData('text/plain', 'some text')

    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(insertItems).toHaveBeenCalledWith(
        mockCanvas,
        data,
        expect.any(Object),
      )
    })
  })

  it('pastes metadata clipboard items whose slots carry legacy null slot_index', async () => {
    const node = {
      id: 1,
      type: 'CheckpointLoaderSimple',
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
      outputs: [
        { name: 'MODEL', type: 'MODEL', links: null, slot_index: null },
      ],
    }
    const html = clipboardHtml({ nodes: [node] })

    usePaste()

    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/html', html)
    dataTransfer.setData('text/plain', 'some text')

    document.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dataTransfer }),
    )

    await vi.waitFor(() => {
      expect(insertItems).toHaveBeenCalledOnce()
    })
    const [, items] = vi.mocked(insertItems).mock.calls[0]
    expect(items.nodes?.[0].outputs?.[0]).not.toHaveProperty('slot_index')
  })

  it('does not treat metadata embedded in arbitrary HTML as a Comfy clipboard', async () => {
    const html = `<article>${clipboardHtml({ nodes: [] })}</article>`

    usePaste()
    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/html', html)
    document.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dataTransfer }),
    )

    await vi.waitFor(() => {
      expect(insertItems).not.toHaveBeenCalled()
      expect(pasteFromCanvasClipboard).toHaveBeenCalled()
    })
  })

  it.for([
    { name: 'null payload', data: null },
    { name: 'empty object', data: {} },
    { name: 'malformed node', data: { nodes: [{ type: 'KSampler' }] } },
    { name: 'malformed group', data: { groups: [{ id: 1 }] } },
    { name: 'malformed reroute', data: { reroutes: [{ id: 1 }] } },
    { name: 'malformed link', data: { links: [{ id: 1 }] } },
    { name: 'malformed subgraph', data: { subgraphs: [{ id: 'invalid' }] } },
  ])(
    'rejects malformed Comfy metadata without stale fallback: $name',
    async ({ data }) => {
      const html = clipboardHtml(data)

      usePaste()

      const dataTransfer = new DataTransfer()
      dataTransfer.setData('text/html', html)
      dataTransfer.setData('text/plain', 'some text')

      document.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dataTransfer }),
      )

      await vi.waitFor(() => {
        expect(insertItems).not.toHaveBeenCalled()
        expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
        expect(useToast().toasts).toContainEqual(
          expect.objectContaining({ kind: 'error' }),
        )
      })
    },
  )

  it('rejects invalid Comfy JSON without stale fallback', async () => {
    const html = `<meta charset="utf-8"><div><span data-comfy-metadata="${btoa('{')}"></span></div><span style="white-space:pre-wrap;">Text</span>`

    usePaste()

    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/html', html)
    dataTransfer.setData('text/plain', 'some text')

    document.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: dataTransfer }),
    )

    await vi.waitFor(() => {
      expect(insertItems).not.toHaveBeenCalled()
      expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ kind: 'error' }),
      )
    })
  })

  it('should toast a deserialization error without falling back', async () => {
    const deserializeError = new Error('Paste failed')
    vi.mocked(insertItems).mockImplementation(() => {
      throw deserializeError
    })
    const data = {
      nodes: [],
      groups: [],
      reroutes: [],
      links: [],
      subgraphs: [],
    }
    const html = clipboardHtml(data)

    usePaste()

    const dataTransfer = new DataTransfer()
    dataTransfer.setData('text/html', html)
    dataTransfer.setData('text/plain', 'some text')

    const event = new ClipboardEvent('paste', { clipboardData: dataTransfer })
    document.dispatchEvent(event)

    await vi.waitFor(() => {
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({ kind: 'error' }),
      )
      expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
    })
  })

  describe('media node selected', () => {
    function setupMediaNodeSelected() {
      selectOnly(
        createMockLGraphNode({
          is_selected: true,
          previewMediaType: 'image',
        }),
      )
      scope.run(useCopy)
      usePaste()
    }

    function copyNodes(data: unknown = { nodes: [] }): DataTransfer {
      vi.mocked(serializeItems).mockReturnValue(copiedItems(data))
      const clipboardData = new DataTransfer()
      document.dispatchEvent(new ClipboardEvent('copy', { clipboardData }))
      return clipboardData
    }

    function paste(clipboardData: DataTransfer) {
      document.dispatchEvent(new ClipboardEvent('paste', { clipboardData }))
    }

    it('skips the default paste for node metadata that is not the canvas clipboard', () => {
      setupMediaNodeSelected()
      const clipboardData = new DataTransfer()
      clipboardData.setData('text/html', clipboardHtml({ nodes: [] }))

      paste(clipboardData)

      expect(insertItems).not.toHaveBeenCalled()
      expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
    })

    it('skips the default paste when another app replaced the clipboard', () => {
      setupMediaNodeSelected()
      copyNodes()
      const otherApp = new DataTransfer()
      otherApp.setData('text/plain', 'hello from another app')

      paste(otherApp)

      expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'info',
          title: 'Nothing to paste into this node',
        }),
      ])
    })

    it.for([
      { fault: 'available storage', methods: [] },
      { fault: 'QuotaExceededError', methods: ['setItem'] },
      { fault: 'SecurityError on read', methods: ['getItem'] },
      { fault: 'SecurityError', methods: ['getItem', 'setItem', 'removeItem'] },
    ] satisfies {
      fault: string
      methods: ('getItem' | 'setItem' | 'removeItem')[]
    }[])(
      'inserts only current graph metadata with media selected and $fault',
      ({ fault, methods }) => {
        setupMediaNodeSelected()
        const spies = methods.map((method) =>
          vi.spyOn(localStorage, method).mockImplementation(() => {
            throw new DOMException('Storage unavailable', fault)
          }),
        )
        onTestFinished(() => spies.forEach((spy) => spy.mockRestore()))
        const earlier = copyNodes({ nodes: [], groups: [] })
        const latest = copyNodes({ nodes: [] })

        paste(earlier)
        expect(insertItems).not.toHaveBeenCalled()
        paste(latest)
        expect(insertItems).toHaveBeenCalledExactlyOnceWith(
          mockCanvas,
          { nodes: [] },
          {},
        )
        expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
      },
    )

    it('prefers a file over current graph metadata in the same paste', () => {
      setupMediaNodeSelected()
      const node = mockCanvas.current_node
      assert.exists(node)
      node.pasteFile = vi.fn()
      const file = createImageFile()
      const clipboard = copyNodes()
      clipboard.items.add(file)

      paste(clipboard)

      expect(node.pasteFile).toHaveBeenCalledExactlyOnceWith(file)
      expect(insertItems).not.toHaveBeenCalled()
    })

    it('rejects an uncached copy after another tab replaces the shared cache', () => {
      setupMediaNodeSelected()
      const refused = vi
        .spyOn(localStorage, 'setItem')
        .mockImplementation(() => {
          throw new DOMException('Storage full', 'QuotaExceededError')
        })
      const keyboardCopy = copyNodes()
      refused.mockRestore()
      localStorage.setItem(CANVAS_CLIPBOARD_KEY, '{"groups":[]}')

      paste(keyboardCopy)

      expect(insertItems).not.toHaveBeenCalled()
    })

    it('skips the default paste after a menu copy replaced the canvas clipboard', () => {
      setupMediaNodeSelected()
      const keyboardCopy = copyNodes()
      localStorage.setItem(CANVAS_CLIPBOARD_KEY, '{"groups":[]}')

      paste(keyboardCopy)

      expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
    })

    it('pastes the canvas copy when a media node ends a multi-selection', () => {
      setupMediaNodeSelected()
      mockCanvas.selectedItems.add(createMockLGraphNode({ is_selected: true }))
      copyNodes()
      const clipboardWithoutMetadata = new DataTransfer()
      clipboardWithoutMetadata.setData('text/plain', '')

      paste(clipboardWithoutMetadata)

      expect(pasteFromCanvasClipboard).toHaveBeenCalledExactlyOnceWith(
        mockCanvas,
      )
      expect(useToast().toasts).toEqual([])
    })

    it('creates a new node for a file pasted onto a multi-selection', async () => {
      setupMediaNodeSelected()
      const node = mockCanvas.current_node
      assert.exists(node)
      node.pasteFile = vi.fn()
      mockCanvas.selectedItems.add(createMockLGraphNode({ is_selected: true }))
      const created = createMockNode()
      vi.mocked(createNode).mockResolvedValue(created)

      paste(createDataTransfer([createImageFile()]))

      await vi.waitFor(() => {
        expect(createNode).toHaveBeenCalledWith(
          mockCanvas,
          'LoadImage',
          undefined,
        )
      })
      expect(node.pasteFile).not.toHaveBeenCalled()
    })

    it.for([
      {
        platform: 'Windows',
        wrap: (html: string) =>
          `<html>\r\n<body>\r\n<!--StartFragment-->${html}<!--EndFragment-->\r\n</body>\r\n</html>`,
      },
      {
        platform: 'macOS',
        wrap: (html: string) => `<meta charset='utf-8'>${html}`,
      },
    ])(
      'runs the default paste for the latest copy as $platform returns it',
      ({ wrap }) => {
        setupMediaNodeSelected()
        const written = copyNodes().getData('text/html')
        const clipboardData = new DataTransfer()
        clipboardData.setData('text/html', wrap(written))

        paste(clipboardData)

        expect(insertItems).toHaveBeenCalledExactlyOnceWith(
          mockCanvas,
          { nodes: [] },
          {},
        )
        expect(useToast().toasts).toEqual([])
      },
    )
  })
})

describe('cloneDataTransfer', () => {
  it('should clone string data', () => {
    const original = new DataTransfer()
    original.setData('text/plain', 'test text')
    original.setData('text/html', '<p>test html</p>')

    const cloned = cloneDataTransfer(original)

    expect(cloned.getData('text/plain')).toBe('test text')
    expect(cloned.getData('text/html')).toBe('<p>test html</p>')
  })

  it('should preserve file identities', () => {
    const file1 = createImageFile('test1.png')
    const file2 = createImageFile('test2.jpg', 'image/jpeg')
    const original = createDataTransfer([file1, file2])

    const cloned = cloneDataTransfer(original)

    expect(Array.from(cloned.files)).toContain(file1)
    expect(Array.from(cloned.files)).toContain(file2)
  })

  it('should preserve dropEffect and effectAllowed', () => {
    const original = new DataTransfer()
    original.dropEffect = 'copy'
    original.effectAllowed = 'copyMove'

    const cloned = cloneDataTransfer(original)

    expect(cloned.dropEffect).toBe('copy')
    expect(cloned.effectAllowed).toBe('copyMove')
  })

  it('should handle empty DataTransfer', () => {
    const original = new DataTransfer()

    const cloned = cloneDataTransfer(original)

    expect(cloned.types.length).toBe(0)
    expect(cloned.files.length).toBe(0)
  })

  it('should clone both string data and files', () => {
    const file = createImageFile()
    const original = createDataTransfer([file])
    original.setData('text/plain', 'test')

    const cloned = cloneDataTransfer(original)

    expect(cloned.getData('text/plain')).toBe('test')
    expect(Array.from(cloned.files)).toContain(file)
  })
})

describe('usePaste project-switch isolation', () => {
  it('skips canvas paste while a project switch is in progress', async () => {
    const scope = effectScope()
    const canvas = fromPartial<LGraphCanvas>({
      selectedItems: new Set(),
      pasteFromClipboard: vi.fn(),
    })
    useCanvasStore().canvas = canvas

    scope.run(usePasteImpl)
    onTestFinished(() => {
      setProjectSwitching(false)
      scope.stop()
    })

    setProjectSwitching(true)
    const event = new ClipboardEvent('paste', {
      clipboardData: createDataTransfer(),
      bubbles: true,
      cancelable: true,
    })
    document.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
    expect(pasteFromCanvasClipboard).not.toHaveBeenCalled()
  })
})
