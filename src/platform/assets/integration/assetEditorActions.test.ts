import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import { reportError } from '@comfyorg/telemetry/reportError'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { resolveOutputAssetItems } from '@/platform/assets/adapters/outputAssetResolver'
import { useAssetEditorActions } from '@/platform/assets/integration/assetEditorActions'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { app } from '@/scripts/app'
import {
  createMockChangeTracker,
  createMockLoadedWorkflow
} from '@/utils/__tests__/litegraphTestUtils'

vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'))

function createAsset(name: string): AssetItem {
  return fromPartial({
    id: 'asset-1',
    name,
    size: 1024,
    created_at: '2025-01-01T00:00:00Z',
    tags: ['output']
  })
}

function createNodeWithFileWidget(type: string, widgetName: string) {
  const node = new LGraphNode(type, type)
  const callback = vi.fn()
  const widget = node.addWidget('text', widgetName, 'previous.png', callback)
  node.addInput(widgetName, 'STRING', { widget: { name: widgetName } })
  node.onWidgetChanged = vi.fn()
  return { node, widget, callback }
}

function linkFileInput(node: LGraphNode) {
  const graph = new LGraph()
  const source = new LGraphNode('Source', 'Source')
  source.addOutput('value', 'STRING')
  graph.add(source)
  graph.add(node)
  source.connect(0, node, 0)
}

function undoCapture() {
  return useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState
}

function expectFileUnchanged({
  node,
  widget,
  callback
}: ReturnType<typeof createNodeWithFileWidget>) {
  expect(widget.value).toBe('previous.png')
  expect(callback).not.toHaveBeenCalled()
  expect(node.onWidgetChanged).not.toHaveBeenCalled()
  expect(undoCapture()).not.toHaveBeenCalled()
}

beforeEach(() => {
  useWorkflowStore().activeWorkflow = createMockLoadedWorkflow()
})

describe('loadAssetIntoSelectedNode', () => {
  it('loads a generated asset from its stored input root', async () => {
    const { node, widget } = createNodeWithFileWidget('LoadImage', 'image')
    app.canvas.selectedItems.add(node)
    const [asset] = await resolveOutputAssetItems({
      jobId: 'job',
      nodeId: '1',
      subfolder: '',
      allOutputs: [
        {
          filename: 'photo.png',
          nodeId: '1',
          subfolder: '',
          type: 'input',
          mediaType: 'images',
          url: '/view?filename=photo.png'
        }
      ]
    })

    useAssetEditorActions().loadAssetIntoSelectedNode(asset)

    expect(widget.value).toBe('photo.png')
  })

  it('sets the file on the single selected loader, then records an undo step', () => {
    const { node, widget, callback } = createNodeWithFileWidget(
      'LoadImage',
      'image'
    )
    const fileAtUndoCapture = vi.fn()
    useWorkflowStore().activeWorkflow = createMockLoadedWorkflow({
      changeTracker: createMockChangeTracker({
        captureCanvasState: () => fileAtUndoCapture(widget.value)
      })
    })
    app.canvas.selectedItems.add(node)

    const result = useAssetEditorActions().loadAssetIntoSelectedNode(
      createAsset('photo.png')
    )

    expect(result).toEqual({ kind: 'success', nodeType: 'LoadImage' })
    expect(widget.value).toBe('photo.png [output]')
    expect(callback).toHaveBeenCalledExactlyOnceWith('photo.png [output]')
    expect(node.onWidgetChanged).toHaveBeenCalledExactlyOnceWith(
      'image',
      'photo.png [output]',
      'previous.png',
      widget
    )
    expect(fileAtUndoCapture).toHaveBeenCalledExactlyOnceWith(
      'photo.png [output]'
    )
  })

  it.for([
    {
      filename: 'clip.mp4',
      nodeType: 'LoadVideo',
      widgetName: 'file',
      expected: 'clip.mp4 [output]'
    },
    {
      filename: 'song.mp3',
      nodeType: 'LoadAudio',
      widgetName: 'audio',
      expected: 'song.mp3 [output]'
    }
  ])(
    'sets $filename on the $widgetName widget of a selected $nodeType node',
    ({ filename, nodeType, widgetName, expected }) => {
      const { node, widget } = createNodeWithFileWidget(nodeType, widgetName)
      app.canvas.selectedItems.add(node)

      const result = useAssetEditorActions().loadAssetIntoSelectedNode(
        createAsset(filename)
      )

      expect(result).toEqual({ kind: 'success', nodeType })
      expect(widget.value).toBe(expected)
    }
  )

  it.for([
    {
      listener: 'widget callback',
      failWith: (
        { callback }: ReturnType<typeof createNodeWithFileWidget>,
        failure: Error
      ) => {
        callback.mockImplementation(() => {
          throw failure
        })
      }
    },
    {
      listener: 'onWidgetChanged handler',
      failWith: (
        { node }: ReturnType<typeof createNodeWithFileWidget>,
        failure: Error
      ) => {
        node.onWidgetChanged = () => {
          throw failure
        }
      }
    }
  ])(
    'keeps the file, the undo step and the success result when the $listener throws',
    ({ failWith }) => {
      const loader = createNodeWithFileWidget('LoadImage', 'image')
      const failure = new Error('extension failed')
      failWith(loader, failure)
      app.canvas.selectedItems.add(loader.node)

      const result = useAssetEditorActions().loadAssetIntoSelectedNode(
        createAsset('photo.png')
      )

      expect(result).toEqual({ kind: 'success', nodeType: 'LoadImage' })
      expect(loader.widget.value).toBe('photo.png [output]')
      expect(undoCapture()).toHaveBeenCalledOnce()
      expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
        surface: 'assets',
        errorType: 'error_notifying_loader_file_change'
      })
    }
  )

  it('reports an unsupported asset when no loader handles the file type', () => {
    const loader = createNodeWithFileWidget('LoadImage', 'image')
    app.canvas.selectedItems.add(loader.node)

    const result = useAssetEditorActions().loadAssetIntoSelectedNode(
      createAsset('notes.xyz')
    )

    expect(result).toEqual({ kind: 'unsupported' })
    expectFileUnchanged(loader)
  })

  it('finds no target when nothing is selected', () => {
    const loader = createNodeWithFileWidget('LoadImage', 'image')

    const result = useAssetEditorActions().loadAssetIntoSelectedNode(
      createAsset('photo.png')
    )

    expect(result).toEqual({ kind: 'noTarget', nodeType: 'LoadImage' })
    expectFileUnchanged(loader)
  })

  it('finds no target when the selected node loads another file type', () => {
    const sampler = createNodeWithFileWidget('KSampler', 'image')
    app.canvas.selectedItems.add(sampler.node)

    const result = useAssetEditorActions().loadAssetIntoSelectedNode(
      createAsset('photo.png')
    )

    expect(result).toEqual({ kind: 'noTarget', nodeType: 'LoadImage' })
    expectFileUnchanged(sampler)
  })

  it('finds no target when a loader is selected together with an unrelated node', () => {
    const loader = createNodeWithFileWidget('LoadImage', 'image')
    app.canvas.selectedItems.add(loader.node)
    app.canvas.selectedItems.add(new LGraphNode('KSampler', 'KSampler'))

    const result = useAssetEditorActions().loadAssetIntoSelectedNode(
      createAsset('photo.png')
    )

    expect(result).toEqual({ kind: 'noTarget', nodeType: 'LoadImage' })
    expectFileUnchanged(loader)
  })

  it('finds no target when two loaders are selected and one has its file input linked', () => {
    const loader = createNodeWithFileWidget('LoadImage', 'image')
    const linkedLoader = createNodeWithFileWidget('LoadImage', 'image')
    linkFileInput(linkedLoader.node)
    app.canvas.selectedItems.add(loader.node)
    app.canvas.selectedItems.add(linkedLoader.node)

    const result = useAssetEditorActions().loadAssetIntoSelectedNode(
      createAsset('photo.png')
    )

    expect(result).toEqual({ kind: 'noTarget', nodeType: 'LoadImage' })
    expectFileUnchanged(loader)
    expectFileUnchanged(linkedLoader)
  })

  it('finds no target when the selected loader gets its file from a link', () => {
    const loader = createNodeWithFileWidget('LoadImage', 'image')
    linkFileInput(loader.node)
    app.canvas.selectedItems.add(loader.node)

    const result = useAssetEditorActions().loadAssetIntoSelectedNode(
      createAsset('photo.png')
    )

    expect(result).toEqual({ kind: 'noTarget', nodeType: 'LoadImage' })
    expectFileUnchanged(loader)
  })

  it('finds no target when the selected loader has no widget for the file', () => {
    const loader = createNodeWithFileWidget('LoadImage', 'upload')
    app.canvas.selectedItems.add(loader.node)

    const result = useAssetEditorActions().loadAssetIntoSelectedNode(
      createAsset('photo.png')
    )

    expect(result).toEqual({ kind: 'noTarget', nodeType: 'LoadImage' })
    expectFileUnchanged(loader)
  })

  it.for([
    { mode: 'read-only', read_only: true, selectOnly: false },
    { mode: 'select-only', read_only: false, selectOnly: true }
  ])(
    'finds no target when the canvas is $mode',
    ({ read_only, selectOnly }) => {
      const loader = createNodeWithFileWidget('LoadImage', 'image')
      app.canvas.selectedItems.add(loader.node)
      app.canvas.read_only = read_only
      app.canvas.selectOnly = selectOnly

      const result = useAssetEditorActions().loadAssetIntoSelectedNode(
        createAsset('photo.png')
      )

      expect(result).toEqual({ kind: 'noTarget', nodeType: 'LoadImage' })
      expectFileUnchanged(loader)
    }
  )
})

describe('findSelectedLoader', () => {
  it('returns nothing when two eligible loaders are selected', () => {
    app.canvas.selectedItems.add(
      createNodeWithFileWidget('LoadImage', 'image').node
    )
    app.canvas.selectedItems.add(
      createNodeWithFileWidget('LoadImage', 'image').node
    )

    expect(
      useAssetEditorActions().findSelectedLoader(createAsset('photo.png'))
    ).toBeUndefined()
  })
})
