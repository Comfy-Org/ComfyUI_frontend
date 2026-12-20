import { effectScope, nextTick, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { fromPartial } from '@total-typescript/shoehorn'

import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { useToast } from '@/components/ui/toast/toastStore'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

interface ViewportInstance {
  ctorArgs: unknown[]
  applyState: ReturnType<typeof vi.fn>
  setViewMode: ReturnType<typeof vi.fn>
  setPreviewVisible: ReturnType<typeof vi.fn>
  setImage: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  viewport: {
    updateStatusMouseOnScene: ReturnType<typeof vi.fn>
    updateStatusMouseOnNode: ReturnType<typeof vi.fn>
    refreshViewport: ReturnType<typeof vi.fn>
  }
}

const { ViewportMock, instances } = vi.hoisted(() => {
  const instances: ViewportInstance[] = []
  const ViewportMock = vi.fn(function (...ctorArgs: unknown[]) {
    const instance: ViewportInstance = {
      ctorArgs,
      applyState: vi.fn(),
      setViewMode: vi.fn(),
      setPreviewVisible: vi.fn(),
      setImage: vi.fn(() => Promise.resolve()),
      remove: vi.fn(),
      viewport: {
        updateStatusMouseOnScene: vi.fn(),
        updateStatusMouseOnNode: vi.fn(),
        refreshViewport: vi.fn(),
      },
    }
    instances.push(instance)
    return instance
  })
  return { ViewportMock, instances }
})

vi.mock(import('@/scripts/app'))

vi.mock<unknown>(
  import('@comfyorg/viewport3d/cameraAngle/CameraAngleViewport'),
  () => ({
    CameraAngleViewport: ViewportMock,
  }),
)

import { useCameraAngle } from './useCameraAngle'

function makeNode(values: Record<string, number | string>): LGraphNode {
  const node = new LGraphNode('CameraAngle')
  for (const [name, value] of Object.entries(values))
    node.addWidget(
      typeof value === 'number' ? 'number' : 'text',
      name,
      value,
      null,
      {},
    )
  return node
}

function widget(node: LGraphNode, name: string): IBaseWidget {
  const found = node.widgets?.find((w) => w.name === name)
  if (!found) throw new Error(`missing widget ${name}`)
  return found
}

let scope = effectScope()

function cameraAngle(node: LGraphNode | undefined) {
  const camera = scope.run(() => useCameraAngle(shallowRef(node)))
  if (!camera) throw new Error('Expected the camera angle composable')
  return camera
}

function ctorState(instance: ViewportInstance) {
  return instance.ctorArgs[1] as {
    horizontal: number
    vertical: number
    zoom: number
  }
}

function ctorOptions(instance: ViewportInstance) {
  return instance.ctorArgs[2] as {
    onStateChange: (state: {
      horizontal: number
      vertical: number
      zoom: number
    }) => void
  }
}

const DEFAULT_WIDGETS = {
  horizontal_angle: 30,
  vertical_angle: 10,
  zoom: 2,
  view: 'object',
}

beforeEach(() => {
  instances.length = 0
  ViewportMock.mockClear()
  scope = effectScope()
  return () => scope.stop()
})

describe('useCameraAngle', () => {
  it('constructs the viewport from widget values and restores the stored view mode', () => {
    const node = makeNode(DEFAULT_WIDGETS)
    const container = document.createElement('div')
    const camera = cameraAngle(node)

    camera.initialize(container)

    expect(ViewportMock).toHaveBeenCalledOnce()
    expect(instances[0].ctorArgs[0]).toBe(container)
    expect(ctorState(instances[0])).toEqual({
      horizontal: 30,
      vertical: 10,
      zoom: 2,
    })
    expect(instances[0].setViewMode).toHaveBeenCalledWith('object')
    expect(instances[0].setPreviewVisible).toHaveBeenCalledWith(false)
    expect(camera.viewMode.value).toBe('object')
    expect(camera.prompt.value).toBe(
      'front-right quarter view eye-level shot medium shot',
    )
  })

  it('does nothing when the node is null', () => {
    const camera = cameraAngle(undefined)
    camera.initialize(document.createElement('div'))

    expect(ViewportMock).not.toHaveBeenCalled()
  })

  it('alerts and does not throw when the viewport fails to construct', () => {
    ViewportMock.mockImplementationOnce(() => {
      throw new Error('webgl unavailable')
    })
    const camera = cameraAngle(makeNode(DEFAULT_WIDGETS))

    expect(() => camera.initialize(document.createElement('div'))).not.toThrow()
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'warning',
        title:
          'Failed to initialize Camera Angle viewer. Try reloading the page.',
      }),
    )
  })

  it('writes viewport interaction results back into the widgets', () => {
    const node = makeNode(DEFAULT_WIDGETS)
    const camera = cameraAngle(node)
    camera.initialize(document.createElement('div'))

    ctorOptions(instances[0]).onStateChange({
      horizontal: 180,
      vertical: 50,
      zoom: 9,
    })

    expect(widget(node, 'horizontal_angle').value).toBe(180)
    expect(widget(node, 'vertical_angle').value).toBe(50)
    expect(widget(node, 'zoom').value).toBe(9)
    expect(camera.prompt.value).toBe('back view high-angle shot close-up')
  })

  it('re-applies state to the viewport when a widget changes, keeping the original callback', () => {
    const node = makeNode(DEFAULT_WIDGETS)
    const original = vi.fn()
    widget(node, 'zoom').callback = original
    const camera = cameraAngle(node)
    camera.initialize(document.createElement('div'))

    const zoom = widget(node, 'zoom')
    zoom.value = 8
    zoom.callback!(8)

    expect(original).toHaveBeenCalledWith(8)
    expect(instances[0].applyState).toHaveBeenLastCalledWith({
      horizontal: 30,
      vertical: 10,
      zoom: 8,
    })
    expect(camera.state.value.zoom).toBe(8)
  })

  it('applies a preset field with clamping and mirrors it to the widgets', () => {
    const node = makeNode(DEFAULT_WIDGETS)
    const camera = cameraAngle(node)
    camera.initialize(document.createElement('div'))

    camera.setField('vertical', 99)

    expect(widget(node, 'vertical_angle').value).toBe(60)
    expect(instances[0].applyState).toHaveBeenLastCalledWith({
      horizontal: 30,
      vertical: 60,
      zoom: 2,
    })
  })

  it('toggles the shot preview inset', () => {
    const camera = cameraAngle(makeNode(DEFAULT_WIDGETS))
    camera.initialize(document.createElement('div'))

    camera.setPreviewVisible(true)

    expect(camera.previewVisible.value).toBe(true)
    expect(instances[0].setPreviewVisible).toHaveBeenLastCalledWith(true)
  })

  it('persists the view mode into the view widget and forwards it', () => {
    const node = makeNode(DEFAULT_WIDGETS)
    const camera = cameraAngle(node)
    camera.initialize(document.createElement('div'))

    camera.setViewMode('camera')

    expect(widget(node, 'view').value).toBe('camera')
    expect(instances[0].setViewMode).toHaveBeenLastCalledWith('camera')
  })

  it('shows the upstream image and clears it when the link is removed', async () => {
    const graph = createTestRootGraph()
    const source = new LGraphNode('LoadImage')
    source.addOutput('IMAGE', 'IMAGE')
    graph.add(source)
    const target = new LGraphNode('CameraAngle')
    target.addInput('image', 'IMAGE')
    graph.add(target)
    source.connect(0, target, 0)
    vi.spyOn(useNodeOutputStore(), 'getNodeImageUrls').mockImplementation(
      (node) => (node === source ? ['http://example/upstream.png'] : undefined),
    )
    const camera = cameraAngle(target)
    camera.initialize(document.createElement('div'))

    expect(instances[0].setImage).toHaveBeenCalledWith(
      'http://example/upstream.png',
    )

    target.disconnectInput(0)
    await nextTick()

    expect(instances[0].setImage).toHaveBeenLastCalledWith(null)
  })

  it('shows the image behind a bypassed node', () => {
    const graph = createTestRootGraph()
    const source = new LGraphNode('LoadImage')
    source.addOutput('IMAGE', 'IMAGE')
    graph.add(source)
    const bypassed = new LGraphNode('ImageScale')
    bypassed.addInput('image', 'IMAGE')
    bypassed.addOutput('IMAGE', 'IMAGE')
    bypassed.mode = LGraphEventMode.BYPASS
    graph.add(bypassed)
    const target = new LGraphNode('CameraAngle')
    target.addInput('image', 'IMAGE')
    graph.add(target)
    source.connect(0, bypassed, 0)
    bypassed.connect(0, target, 0)
    vi.spyOn(useNodeOutputStore(), 'getNodeImageUrls').mockImplementation(
      (node) => (node === source ? ['http://example/upstream.png'] : undefined),
    )
    const camera = cameraAngle(target)

    camera.initialize(document.createElement('div'))

    expect(instances[0].setImage).toHaveBeenCalledWith(
      'http://example/upstream.png',
    )
  })

  it('routes node hover into the viewport status flags', () => {
    const node = makeNode(DEFAULT_WIDGETS)
    const camera = cameraAngle(node)
    camera.initialize(document.createElement('div'))

    camera.handleMouseEnter()
    camera.handleMouseLeave()
    node.onMouseEnter?.(fromPartial<CanvasPointerEvent>({}))

    expect(instances[0].viewport.updateStatusMouseOnScene).toHaveBeenCalledWith(
      true,
    )
    expect(instances[0].viewport.updateStatusMouseOnScene).toHaveBeenCalledWith(
      false,
    )
    expect(instances[0].viewport.updateStatusMouseOnNode).toHaveBeenCalledWith(
      true,
    )
  })

  it('removes the viewport and restores callbacks on cleanup', () => {
    const node = makeNode(DEFAULT_WIDGETS)
    const original = vi.fn()
    const originalEnter = vi.fn()
    const originalConnections = vi.fn()
    widget(node, 'zoom').callback = original
    node.onMouseEnter = originalEnter
    node.onConnectionsChange = originalConnections
    const camera = cameraAngle(node)
    camera.initialize(document.createElement('div'))
    expect(node.onMouseEnter).not.toBe(originalEnter)

    camera.cleanup()

    expect(instances[0].remove).toHaveBeenCalledOnce()
    expect(widget(node, 'zoom').callback).toBe(original)
    expect(node.onMouseEnter).toBe(originalEnter)
    expect(node.onConnectionsChange).toBe(originalConnections)
  })
})
