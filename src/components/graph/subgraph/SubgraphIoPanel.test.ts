import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { getActivePinia } from 'pinia'
import { assert, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import {
  connectGetter,
  getOutputLabels,
  setOutputName,
} from '@/core/graph/namedOutputs/namedOutputs'
import type { Subgraph, SubgraphNode } from '@/lib/litegraph/src/litegraph'
import {
  LGraphCanvas,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import {
  createTestRootGraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { reorderSubgraphInputs } from '@/lib/litegraph/src/subgraph/subgraphUtils'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'
import { useDialogService } from '@/services/dialogService'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { stubCanvasGetContext } from '@/utils/__tests__/canvasTestUtils'
import { testI18n } from '@/utils/__tests__/testI18n'
import { isSubgraph } from '@/utils/typeGuardUtil'

import SubgraphIoPanel from './SubgraphIoPanel.vue'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/services/dialogService'))

const edits: {
  name: string
  apply: (host: SubgraphNode) => void
  expected: string[]
}[] = [
  {
    name: 'addition',
    apply: (host) => {
      host.subgraph.addInput('third', 'STRING')
    },
    expected: ['first', 'second', 'third'],
  },
  {
    name: 'removal',
    apply: (host) => {
      host.subgraph.removeInput(host.subgraph.inputs[0])
    },
    expected: ['second'],
  },
  {
    name: 'rename',
    apply: (host) => {
      host.subgraph.renameInput(host.subgraph.inputs[0], 'Renamed')
    },
    expected: ['Renamed', 'second'],
  },
  {
    name: 'reorder',
    apply: (host) => {
      reorderSubgraphInputs(host.subgraph, [1, 0])
    },
    expected: ['second', 'first'],
  },
]

async function renderInputNode(
  side: 'inputNode' | 'outputNode' = 'inputNode',
  inputs = ['first', 'second'],
  widgetInputs: string[] = [],
) {
  stubCanvasGetContext()
  const graph = createTestSubgraph({
    inputs: inputs.map((name) => ({ name, type: 'STRING' })),
    outputs: [
      { name: 'image', type: 'IMAGE' },
      { name: 'mask', type: 'MASK' },
    ],
  })
  for (const name of widgetInputs) {
    const interior = new WidgetNode()
    interior.title = `Interior ${name}`
    graph.add(interior)
    graph.inputs
      .find((input) => input.name === name)
      ?.connect(interior.inputs[0], interior)
  }
  return mountPanel(graph, side)
}

class WidgetNode extends LGraphNode {
  constructor() {
    super('WidgetNode')
    const slot = this.addInput('text', 'STRING')
    slot.widget = { name: this.addWidget('text', 'text', '', () => {}).name }
  }
}

async function mountPanel(
  graph: Subgraph,
  side: 'inputNode' | 'outputNode' = 'inputNode',
) {
  const host = createTestSubgraphNode(graph)
  graph.rootGraph.add(host)
  vi.spyOn(app, 'rootGraph', 'get').mockReturnValue(graph.rootGraph)
  const store = useCanvasStore()
  store.canvas = new LGraphCanvas(document.createElement('canvas'), graph, {
    skip_render: true,
    skip_events: true,
  })
  store.currentGraph = graph
  const Probe = defineComponent({
    setup() {
      const canvasStore = useCanvasStore()
      return () => {
        const current = canvasStore.currentGraph
        return h(TooltipProvider, null, {
          default: () =>
            isSubgraph(current) &&
            h(SubgraphIoPanel, { key: current.id, ioNode: current[side] }),
        })
      }
    },
  })
  const pinia = getActivePinia()
  assert.exists(pinia)
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/', component: defineComponent(() => () => null) }],
  })
  await router.push('/')
  await router.isReady()
  render(Probe, { global: { plugins: [pinia, router, testI18n] } })
  return { graph, host }
}

describe('subgraph input node ports', () => {
  it('does not start resizing a pinned input node', async () => {
    const { graph } = await renderInputNode()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    graph.inputNode.pinned = true
    const before = graph.inputNode.asSerialisable()
    const handle = screen.getByRole('button', {
      name: 'Resize from bottom-right corner',
    })
    vi.advanceTimersByTime(1)

    await user.pointer({
      keys: '[MouseLeft>]',
      target: handle,
      coords: { x: 500, y: 500 },
    })
    await user.pointer({
      target: handle,
      coords: { x: 620, y: 600 },
    })
    await user.pointer({ keys: '[/MouseLeft]', target: handle })

    expect(graph.inputNode.asSerialisable()).toEqual(before)
  })

  it('does not resize either definition when navigation interrupts an active gesture', async () => {
    const { graph } = await renderInputNode()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const target = createTestSubgraph({ rootGraph: graph.rootGraph })
    const before = graph.inputNode.asSerialisable()
    const targetBefore = target.inputNode.asSerialisable()
    const handle = screen.getByRole('button', {
      name: 'Resize from bottom-right corner',
    })
    vi.advanceTimersByTime(1)
    await user.pointer({
      keys: '[MouseLeft>]',
      target: handle,
      coords: { x: 500, y: 500 },
    })
    await user.pointer({
      target: handle,
      coords: { x: 760, y: 700 },
    })
    const resized = graph.inputNode.asSerialisable()
    expect(resized.bounding).not.toEqual(before.bounding)

    useCanvasStore().currentGraph = target
    await nextTick()
    await user.pointer({
      target: handle,
      coords: { x: 900, y: 800 },
    })
    await user.pointer({ keys: '[/MouseLeft]', target: handle })

    expect(target.inputNode.asSerialisable()).toEqual(targetBefore)
    expect(graph.inputNode.asSerialisable()).toEqual(resized)
  })

  it.for(edits)(
    'refreshes displayed ports after an interface $name',
    async ({ apply, expected }) => {
      const { host } = await renderInputNode()
      assert.lengthOf(screen.getAllByTestId('subgraph-input-port'), 2)

      apply(host)
      await nextTick()

      expect(
        screen
          .getAllByTestId('subgraph-input-port')
          .map((port) => port.getAttribute('aria-label')),
      ).toEqual(expected)
      expect(screen.getByTestId('subgraph-add-input')).toBeVisible()
    },
  )

  it.for([
    {
      side: 'inputNode',
      portTestId: 'subgraph-input-port',
      hostNames: (host: SubgraphNode) => host.inputs.map(({ name }) => name),
      expected: ['second', 'first'],
    },
    {
      side: 'outputNode',
      portTestId: 'subgraph-output-port',
      hostNames: (host: SubgraphNode) => host.outputs.map(({ name }) => name),
      expected: ['mask', 'image'],
    },
  ] as const)(
    'moves a port and its instance slot with Alt+ArrowDown on the $side handle',
    async ({ side, portTestId, hostNames, expected }) => {
      const { host } = await renderInputNode(side)
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const [firstHandle] = screen.getAllByRole('button', { name: /^Reorder / })

      firstHandle.focus()
      await user.keyboard('{Alt>}{ArrowDown}{/Alt}')

      expect(
        screen
          .getAllByTestId(portTestId)
          .map((port) => port.getAttribute('aria-label')),
      ).toEqual(expected)
      expect(hostNames(host)).toEqual(expected)
      expect(firstHandle).toHaveFocus()
    },
  )

  it.for([
    {
      side: 'inputNode',
      portTestId: 'subgraph-input-port',
      connect(subgraph: Subgraph) {
        const interior = new LGraphNode('Interior')
        subgraph.add(interior)
        const input = interior.addInput('value', 'STRING')
        subgraph.inputNode.slots[1].connect(input, interior)
      },
    },
    {
      side: 'outputNode',
      portTestId: 'subgraph-output-port',
      connect(subgraph: Subgraph) {
        const interior = new LGraphNode('Interior')
        subgraph.add(interior)
        const output = interior.addOutput('mask', 'MASK')
        subgraph.outputNode.slots[1].connect(output, interior)
      },
    },
  ] as const)(
    'paints the $side port dot with its connected and disconnected colors',
    async ({ side, portTestId, connect }) => {
      const { graph } = await renderInputNode(side)
      const port = graph[side].slots[1]
      Object.assign(port, { color_on: '#f00', color_off: '#0f0' })
      const portRow = within(screen.getAllByTestId(portTestId)[1])

      connect(graph)
      await nextTick()
      expect(portRow.getByTestId('slot-dot')).toHaveStyle({
        backgroundColor: '#f00',
      })

      port.disconnect()
      await nextTick()
      expect(portRow.getByTestId('slot-dot')).toHaveStyle({
        backgroundColor: '#0f0',
      })
    },
  )

  it('paints each port dot by its own slot when a pasted definition lists a widget input first', async () => {
    stubCanvasGetContext()
    LiteGraph.registerNodeType('test/WidgetNode', WidgetNode)
    const source = createTestSubgraph({
      inputs: [
        { name: 'image', type: 'STRING' },
        { name: 'seed', type: 'STRING' },
      ],
    })
    const interior = LiteGraph.createNode('test/WidgetNode')
    assert.exists(interior)
    source.add(interior)
    source.inputs[1].connect(interior.inputs[0], interior)
    const exported = structuredClone(source.asSerialisable())
    exported.id = crypto.randomUUID()
    exported.inputs = [...(exported.inputs ?? [])].reverse()
    const link = exported.links?.[0]
    assert.exists(link)
    assert('origin_slot' in link)
    link.origin_slot = 0

    const pasted = createTestRootGraph().createSubgraph(exported)
    Object.assign(pasted.inputs[0], { color_on: '#f00', color_off: '#0f0' })
    Object.assign(pasted.inputs[1], { color_on: '#f00', color_off: '#0f0' })
    await mountPanel(pasted)

    expect(pasted.inputs.map(({ name }) => name)).toEqual(['seed', 'image'])
    const rows = screen.getAllByTestId('subgraph-input-port')
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'image',
      'seed',
    ])
    expect(within(rows[0]).getByTestId('slot-dot')).toHaveStyle({
      backgroundColor: '#0f0',
    })
    expect(within(rows[1]).getByTestId('slot-dot')).toHaveStyle({
      backgroundColor: '#f00',
    })
  })

  it('draws an ARROW boundary port as a circle, as the canvas IO node does', async () => {
    const { graph } = await renderInputNode()
    const input = graph.addInput('arrow', 'STRING')
    input.shape = RenderShape.ARROW
    await nextTick()

    const portRow = within(screen.getByLabelText('arrow'))
    expect(portRow.queryByTestId('slot-arrow')).not.toBeInTheDocument()
    expect(portRow.getByTestId('slot-dot')).toHaveClass('rounded-full')
  })

  it('removes the port whose label is right-clicked', async () => {
    const { host } = await renderInputNode()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByText('second'),
    })
    await user.click(screen.getByRole('menuitem', { name: 'Remove Slot' }))

    expect(host.inputs.map(({ name }) => name)).toEqual(['first'])
  })

  it('removes a name a port holds, with its getters, from its menu, as on a node output', async () => {
    const { graph } = await renderInputNode('inputNode', ['first'])
    const reader = new LGraphNode('Reader')
    reader.addInput('text', 'STRING')
    graph.add(reader)
    const input = { node: graph.inputNode, slot: 0 }
    connectGetter(graph, input, { node: reader, slot: 0 }, 'prompt')
    const user = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime,
      pointerEventsCheck: 0,
    })

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByText('first'),
    })
    await user.click(screen.getByRole('menuitem', { name: 'Remove Name' }))

    expect([graph.inputs[0].linkIds, getOutputLabels(graph, input)]).toEqual([
      [],
      [],
    ])
  })

  it('connects an output port to a named output from its menu, as a node input connects one', async () => {
    const { graph } = await renderInputNode('outputNode')
    const render = new LGraphNode('Render')
    render.addOutput('IMAGE', 'IMAGE')
    graph.add(render)
    const { canvas } = useCanvasStore()
    assert.exists(canvas)
    setOutputName(canvas, graph, { node: render, slot: 0 }, 'picture')
    const user = userEvent.setup({
      advanceTimers: vi.advanceTimersByTime,
      pointerEventsCheck: 0,
    })

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByText('image'),
    })
    await user.hover(
      screen.getByRole('menuitem', { name: 'Connect to Named Output' }),
    )
    await user.click(
      await screen.findByRole('menuitem', {
        name: `picture (Render #${render.id})`,
      }),
    )

    const [linkId] = graph.outputs[0].linkIds
    expect([
      graph.getLink(linkId)?.origin_id,
      useLinkPresentationStore().getPresentation(graphScopeOf(graph), linkId),
    ]).toEqual([render.id, { hidden: true, label: 'picture' }])
  })

  it('keeps the original port entries above the link entries', async () => {
    await renderInputNode('inputNode', ['first'], ['first'])
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByTestId('node-widget'),
    })

    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent.trim()),
    ).toEqual([
      'Disconnect Links',
      'Rename Slot',
      'Remove Slot',
      'Go to Interior first #1',
      'Hide Links',
      'Name Output',
      'Connect to Input',
      'Make Setter',
      'Remove Name',
    ])
  })

  it('hides the links of the port whose widget is right-clicked', async () => {
    const { graph } = await renderInputNode('inputNode', ['first'], ['first'])
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByTestId('node-widget'),
    })
    await user.click(screen.getByRole('menuitem', { name: 'Hide Links' }))

    const store = useLinkPresentationStore()
    expect(
      graph.inputs[0].linkIds.map(
        (linkId) => store.getPresentation(graphScopeOf(graph), linkId)?.hidden,
      ),
    ).toEqual([true])
  })

  it.for([
    {
      pressed: 'label',
      widgetInputs: [],
      target: () => screen.getByText('first'),
      prompts: 1,
      expected: ['renamed'],
    },
    {
      pressed: 'widget',
      widgetInputs: ['first'],
      target: () => screen.getByTestId('node-widget'),
      prompts: 0,
      expected: ['first'],
    },
  ])(
    'prompts $prompts time(s) to rename when the port $pressed is double-pressed',
    async ({ widgetInputs, target, prompts, expected }) => {
      vi.mocked(useDialogService().prompt).mockResolvedValue('renamed')
      const { graph } = await renderInputNode(
        'inputNode',
        ['first'],
        widgetInputs,
      )
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

      vi.advanceTimersByTime(1)
      await user.dblClick(target())

      expect(useDialogService().prompt).toHaveBeenCalledTimes(prompts)
      await vi.waitFor(() =>
        expect(graph.inputs.map((input) => input.displayName)).toEqual(
          expected,
        ),
      )
    },
  )

  it('leaves a Ctrl+Alt press after a click to break links instead of renaming', async () => {
    await renderInputNode('inputNode', ['first'])
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const label = screen.getByText('first')
    vi.advanceTimersByTime(1)

    await user.click(label)
    await user.keyboard('{Control>}{Alt>}')
    await user.click(label)
    await user.keyboard('{/Alt}{/Control}')

    expect(useDialogService().prompt).not.toHaveBeenCalled()
  })

  it('does not count a drag as the first click of a rename', async () => {
    await renderInputNode('inputNode', ['first'])
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const label = screen.getByText('first')
    vi.advanceTimersByTime(1)

    await user.pointer([
      { keys: '[MouseLeft>]', target: label, coords: { x: 0, y: 0 } },
      { target: label, coords: { x: 40, y: 0 } },
      { target: label, coords: { x: 0, y: 0 } },
      { keys: '[/MouseLeft]', target: label },
      { keys: '[MouseLeft]', target: label, coords: { x: 0, y: 0 } },
    ])

    expect(useDialogService().prompt).not.toHaveBeenCalled()
  })

  it('ignores Alt+ArrowDown while a handle drag is in progress', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
    const { host } = await renderInputNode()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const [firstHandle] = screen.getAllByRole('button', { name: /^Reorder / })
    vi.advanceTimersByTime(1)

    await user.pointer([
      { keys: '[MouseLeft>]', target: firstHandle, coords: { y: 0 } },
      { target: firstHandle, coords: { y: 30 } },
    ])
    firstHandle.focus()
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await user.pointer({ keys: '[/MouseLeft]', target: firstHandle })

    expect(host.inputs.map(({ name }) => name)).toEqual(['second', 'first'])
  })

  it('drops a handle drag that is released after the input order changes', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
    const { host } = await renderInputNode()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const [firstHandle] = screen.getAllByRole('button', { name: /^Reorder / })
    vi.advanceTimersByTime(1)

    await user.pointer([
      { keys: '[MouseLeft>]', target: firstHandle, coords: { y: 0 } },
      { target: firstHandle, coords: { y: 30 } },
    ])
    reorderSubgraphInputs(host.subgraph, [1, 0])
    await nextTick()
    await user.pointer({ keys: '[/MouseLeft]', target: firstHandle })

    expect(host.inputs.map(({ name }) => name)).toEqual(['second', 'first'])
  })

  it('drops a handle drag that is released after the canvas turns read-only', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
    const { host } = await renderInputNode()
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const [firstHandle] = screen.getAllByRole('button', { name: /^Reorder / })
    vi.advanceTimersByTime(1)

    await user.pointer([
      { keys: '[MouseLeft>]', target: firstHandle, coords: { y: 0 } },
      { target: firstHandle, coords: { y: 30 } },
    ])
    useCanvasStore().isReadOnly = true
    await nextTick()
    await user.pointer({ keys: '[/MouseLeft]', target: document.body })

    expect(host.inputs.map(({ name }) => name)).toEqual(['first', 'second'])
  })

  it('lists widgetless inputs above widget inputs', async () => {
    await renderInputNode(
      'inputNode',
      ['image', 'seed', 'mask', 'steps'],
      ['seed', 'steps'],
    )

    expect(
      screen
        .getAllByTestId('subgraph-input-port')
        .map((port) => port.getAttribute('aria-label')),
    ).toEqual(['image', 'mask', 'seed', 'steps'])
  })

  it.for([
    {
      name: 'a widgetless input down into the widget inputs',
      handle: 'mask',
      key: 'ArrowDown',
    },
    {
      name: 'a widget input up into the widgetless inputs',
      handle: 'seed',
      key: 'ArrowUp',
    },
  ])('does not move $name with Alt+arrow', async ({ handle, key }) => {
    const { graph } = await renderInputNode(
      'inputNode',
      ['image', 'seed', 'mask', 'steps'],
      ['seed', 'steps'],
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    screen.getByRole('button', { name: `Reorder ${handle}` }).focus()
    await user.keyboard(`{Alt>}{${key}}{/Alt}`)

    expect(graph.inputs.map(({ name }) => name)).toEqual([
      'image',
      'mask',
      'seed',
      'steps',
    ])
  })

  it('stores the displayed order when a widget input moves within its section', async () => {
    const { graph } = await renderInputNode(
      'inputNode',
      ['image', 'seed', 'mask', 'steps'],
      ['seed', 'steps'],
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })

    screen.getByRole('button', { name: 'Reorder steps' }).focus()
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}')

    expect(graph.inputs.map(({ name }) => name)).toEqual([
      'image',
      'mask',
      'steps',
      'seed',
    ])
  })

  it('drops a widgetless input dragged past the widget inputs at the end of its section', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20)
    const { graph } = await renderInputNode(
      'inputNode',
      ['first', 'second', 'seed'],
      ['seed'],
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const handle = screen.getByRole('button', { name: 'Reorder first' })
    vi.advanceTimersByTime(1)

    await user.pointer([
      { keys: '[MouseLeft>]', target: handle, coords: { y: 0 } },
      { target: handle, coords: { y: 100 } },
      { keys: '[/MouseLeft]', target: handle, coords: { y: 100 } },
    ])

    expect(graph.inputs.map(({ name }) => name)).toEqual([
      'second',
      'first',
      'seed',
    ])
  })
})
