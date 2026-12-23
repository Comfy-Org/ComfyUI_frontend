import { LGraph, LGraphNode } from '@comfyorg/litegraph/litegraph'
import type { ComponentWidget } from '@comfyorg/litegraph/types/domWidget'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { useElementSize } from '@vueuse/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import type { ComfyApp } from '@/scripts/app'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      cameraAngle: {
        cameraView: 'Camera',
        objectView: 'Object',
        cameraViewTooltip: 'Move the camera',
        objectViewTooltip: 'Turn the subject',
        horizontalLabel: 'Horizontal angle',
        verticalLabel: 'Vertical angle',
        zoomLabel: 'Shot size',
        preview: 'Preview',
        showPreview: 'Show shot preview',
        hidePreview: 'Hide shot preview',
        horizontal: { front: 'Front', back: 'Back' },
        vertical: { eyeLevel: 'Eye level', highAngle: 'High angle' },
        zoom: { medium: 'Medium shot', closeUp: 'Close-up' },
        faces: {
          back: 'BACK',
          left: 'LEFT',
          right: 'RIGHT',
          top: 'TOP',
          bottom: 'BOTTOM',
        },
      },
    },
  },
})

type ApiMocks = Record<string, ReturnType<typeof vi.fn>>

const holder = vi.hoisted(() => ({
  state: null as { value: Record<string, number> } | null,
  viewMode: null as { value: string } | null,
  prompt: null as { value: string } | null,
  previewVisible: null as { value: boolean } | null,
  api: null as ApiMocks | null,
}))

const toolbarWidth = ref(600)

vi.mock(import('@vueuse/core'), { spy: true })

vi.mock<unknown>(
  import('@/extensions/core/load3d/composables/useCameraAngle'),
  async () => {
    const { ref } = await import('vue')
    const state = ref({ horizontal: 0, vertical: 0, zoom: 5 })
    const viewMode = ref('camera')
    const prompt = ref('front view eye-level shot medium shot')
    const previewVisible = ref(false)
    const api = {
      initialize: vi.fn(),
      cleanup: vi.fn(),
      handleMouseEnter: vi.fn(),
      handleMouseLeave: vi.fn(),
      setViewMode: vi.fn(),
      setPreviewVisible: vi.fn(),
      setField: vi.fn(),
    }
    holder.state = state
    holder.viewMode = viewMode
    holder.prompt = prompt
    holder.previewVisible = previewVisible
    holder.api = api
    return {
      useCameraAngle: () => ({
        ...api,
        state,
        viewMode,
        prompt,
        previewVisible,
      }),
    }
  },
)

const { appGraph } = vi.hoisted(() => ({
  appGraph: { current: undefined as LGraph | undefined },
}))

vi.mock(import('@/scripts/app'), () => ({
  app: fromAny<ComfyApp, object>({
    isGraphReady: true,
    get rootGraph() {
      return appGraph.current
    },
    get rootGraphOrUndefined() {
      return appGraph.current
    },
  }),
}))
vi.mock(import('@comfyorg/litegraph/utils/graphTraversalUtil'), { spy: true })

import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import { getNodeByLocatorId } from '@comfyorg/litegraph/utils/graphTraversalUtil'

import CameraAngle from './CameraAngle.vue'

const SelectStub = defineComponent({
  name: 'Select',
  props: {
    modelValue: { type: String, default: '' },
    open: { type: Boolean, default: false },
  },
  emits: ['update:modelValue', 'update:open'],
  template: `
    <div data-testid="preset-select" :data-value="modelValue" :data-open="open">
      <button data-testid="open" @click="$emit('update:open', true)">open</button>
      <button data-testid="close" @click="$emit('update:open', false)">close</button>
      <button data-testid="pick-back" @click="$emit('update:modelValue', 'back')">back</button>
      <button data-testid="pick-close-up" @click="$emit('update:modelValue', 'closeUp')">close-up</button>
      <slot />
    </div>
  `,
})
const Passthrough = defineComponent({
  name: 'SelectPassthrough',
  template: '<slot />',
})

function registerCameraAngleNode() {
  const graph = new LGraph()
  const node = new LGraphNode('CameraAngle')
  node.id = toNodeId(7)
  node.addWidget('text', 'view', 'camera', () => {})
  graph.add(node)
  appGraph.current = graph
  return widgetId(graph.id, node.id, 'view')
}

function dispatchGraphConfigured() {
  appGraph.current!.events.dispatch('configured')
}

function renderComponent(
  props: {
    widget?: ComponentWidget<string | object>
    widgetId?: ReturnType<typeof widgetId>
  } = { widgetId: registerCameraAngleNode() },
) {
  return render(CameraAngle, {
    props,
    global: {
      plugins: [i18n],
      stubs: {
        Select: SelectStub,
        SelectContent: Passthrough,
        SelectTrigger: Passthrough,
        SelectValue: Passthrough,
        SelectItem: Passthrough,
      },
    },
  })
}

function api(): ApiMocks {
  return holder.api!
}

describe('CameraAngle', () => {
  beforeEach(() => {
    appGraph.current = undefined
    holder.state!.value = { horizontal: 0, vertical: 0, zoom: 5 }
    holder.viewMode!.value = 'camera'
    holder.previewVisible!.value = false
    toolbarWidth.value = 600
    vi.mocked(useElementSize).mockImplementation(() =>
      fromPartial({ width: toolbarWidth, height: ref(400) }),
    )
    Object.values(api()).forEach((fn) => fn.mockClear())
  })

  it('initializes the viewport on mount and cleans up on unmount', () => {
    const { unmount } = renderComponent()
    expect(getNodeByLocatorId).toHaveBeenCalledWith(
      expect.anything(),
      createNodeLocatorId(null, toNodeId(7)),
    )
    expect(api().initialize).toHaveBeenCalledOnce()

    unmount()
    expect(api().cleanup).toHaveBeenCalledOnce()
  })

  it('releases the viewport while its container is still in the document', () => {
    const { unmount } = renderComponent()
    const container = api().initialize.mock.lastCall?.[0]
    const connectedAtCleanup: boolean[] = []
    api().cleanup.mockImplementationOnce(() =>
      connectedAtCleanup.push(
        container instanceof HTMLElement && container.isConnected,
      ),
    )

    unmount()

    expect(connectedAtCleanup).toEqual([true])
  })

  it('initializes the viewport for the node of a canvas DOM widget', () => {
    const node = new LGraphNode('CameraAngle')
    renderComponent({
      widget: fromPartial<ComponentWidget<string | object>>({ node }),
    })

    expect(getNodeByLocatorId).not.toHaveBeenCalled()
    expect(api().initialize).toHaveBeenCalledOnce()
  })

  it('initializes the viewport again for the node a reloaded graph holds', async () => {
    renderComponent()
    vi.mocked(getNodeByLocatorId).mockReturnValueOnce(
      new LGraphNode('CameraAngle'),
    )

    dispatchGraphConfigured()
    await nextTick()

    expect(api().initialize).toHaveBeenCalledTimes(2)
  })

  it('cleans up the viewport when a reload leaves no node behind', async () => {
    renderComponent()
    vi.mocked(getNodeByLocatorId).mockReturnValueOnce(null)

    dispatchGraphConfigured()
    await nextTick()

    expect(api().cleanup).toHaveBeenCalledOnce()
  })

  it('switches to object view from the toolbar', async () => {
    renderComponent()
    const user = userEvent.setup()

    expect(screen.getByRole('button', { name: 'Camera' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await user.click(screen.getByRole('button', { name: 'Object' }))

    expect(api().setViewMode).toHaveBeenCalledWith('object')
  })

  it('toggles the shot preview from the toolbar and disables it in object view', async () => {
    renderComponent()
    const user = userEvent.setup()

    const button = screen.getByRole('button', { name: 'Show shot preview' })
    expect(button).toHaveAttribute('aria-pressed', 'false')
    await user.click(button)
    expect(api().setPreviewVisible).toHaveBeenCalledWith(true)

    holder.viewMode!.value = 'object'
    await nextTick()
    expect(
      screen.getByRole('button', { name: 'Show shot preview' }),
    ).toBeDisabled()
  })

  it('collapses the toolbar to icons when it gets narrow', async () => {
    renderComponent()
    expect(screen.getByRole('button', { name: 'Object' })).toHaveTextContent(
      'Object',
    )

    toolbarWidth.value = 300
    await nextTick()

    const button = screen.getByRole('button', { name: 'Object' })
    expect(button).not.toHaveTextContent('Object')
    expect(
      screen.getByRole('button', { name: 'Show shot preview' }),
    ).not.toHaveTextContent('Preview')
  })

  it('shows the prompt that will be output', () => {
    renderComponent()
    expect(screen.getByTestId('camera-angle-prompt')).toHaveTextContent(
      'front view eye-level shot medium shot',
    )
  })

  it('reflects the current buckets in the preset selects', () => {
    holder.state!.value = { horizontal: 180, vertical: 50, zoom: 9 }
    renderComponent()

    const values = screen
      .getAllByTestId('preset-select')
      .map((el) => el.dataset.value)
    expect(values).toEqual(['back', 'highAngle', 'closeUp'])
  })

  it('applies a preset value when a bucket is chosen', async () => {
    renderComponent()
    const user = userEvent.setup()

    const [horizontal, , zoom] = screen.getAllByTestId('preset-select')
    await user.click(within(horizontal).getByTestId('pick-back'))
    await user.click(within(zoom).getByTestId('pick-close-up'))

    expect(api().setField).toHaveBeenCalledWith('horizontal', 180)
    expect(api().setField).toHaveBeenCalledWith('zoom', 8)
  })

  it('keeps only one preset select open at a time', async () => {
    renderComponent()
    const user = userEvent.setup()
    const [horizontal, vertical, zoom] = screen.getAllByTestId('preset-select')
    const openStates = () =>
      [horizontal, vertical, zoom].map((el) => el.dataset.open)

    await user.click(within(horizontal).getByTestId('open'))
    expect(openStates()).toEqual(['true', 'false', 'false'])

    await user.click(within(zoom).getByTestId('open'))
    expect(openStates()).toEqual(['false', 'false', 'true'])

    within(horizontal).getByTestId('close').focus()
    await user.keyboard('{Enter}')
    expect(openStates()).toEqual(['false', 'false', 'true'])

    within(zoom).getByTestId('close').focus()
    await user.keyboard('{Enter}')
    expect(openStates()).toEqual(['false', 'false', 'false'])
  })

  it('closes the open preset select when the viewport is pressed', async () => {
    renderComponent()
    const user = userEvent.setup()
    const [, vertical] = screen.getAllByTestId('preset-select')
    const [container] = api().initialize.mock.calls[0]

    await user.click(within(vertical).getByTestId('open'))
    expect(vertical.dataset.open).toBe('true')

    await user.pointer({ keys: '[MouseLeft>]', target: container })
    expect(vertical.dataset.open).toBe('false')
  })

  it('closes the open preset select when a toolbar control is pressed', async () => {
    renderComponent()
    const user = userEvent.setup()
    const [horizontal] = screen.getAllByTestId('preset-select')

    await user.click(within(horizontal).getByTestId('open'))
    expect(horizontal.dataset.open).toBe('true')

    await user.click(screen.getByRole('button', { name: 'Object' }))
    expect(horizontal.dataset.open).toBe('false')
  })
})
