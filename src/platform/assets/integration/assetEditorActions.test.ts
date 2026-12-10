import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { AssetItem } from '@comfyorg/assets-core/schema'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useAssetEditorActions } from '@/platform/assets/integration/assetEditorActions'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { app } from '@/scripts/app'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'

vi.mock(import('@/scripts/app'))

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
  const workflow = useWorkflowStore().activeWorkflow
  expect(workflow).not.toBeNull()
  return workflow?.changeTracker.captureCanvasState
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
  it('sets the file on the single selected loader and records an undo step', () => {
    const { node, widget, callback } = createNodeWithFileWidget(
      'LoadImage',
      'image'
    )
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
    expect(undoCapture()).toHaveBeenCalledOnce()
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
  it('returns the single selected loader that can take the file', () => {
    const { node } = createNodeWithFileWidget('LoadImage', 'image')
    app.canvas.selectedItems.add(node)

    expect(
      useAssetEditorActions().findSelectedLoader(createAsset('photo.png'))
    ).toBe(node)
  })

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

describe('canEditCanvas', () => {
  it.for([
    { mode: 'editable', read_only: false, selectOnly: false, expected: true },
    { mode: 'read-only', read_only: true, selectOnly: false, expected: false },
    {
      mode: 'select-only',
      read_only: false,
      selectOnly: true,
      expected: false
    }
  ])(
    'is $expected when the canvas is $mode',
    ({ read_only, selectOnly, expected }) => {
      app.canvas.read_only = read_only
      app.canvas.selectOnly = selectOnly

      expect(useAssetEditorActions().canEditCanvas()).toBe(expected)
    }
  )
})
