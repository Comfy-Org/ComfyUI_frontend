import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { setBackendNodeText } from '@/i18n'
import {
  LGraph,
  LGraphCanvas,
  LGraphEventMode,
  LGraphGroup,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import en from '@/locales/en/main.json'
import fr from '@/locales/fr/main.json'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  showGraphMenuItems,
  showNodeOptions,
  toggleNodeOptions,
} from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import { useDialogService } from '@/services/dialogService'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { createTestCanvasElement } from '@/utils/__tests__/canvasTestUtils'
import { createTestLink } from '@/utils/__tests__/litegraphTestUtils'

import NodeContextMenu from './NodeContextMenu.vue'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/services/dialogService'))

const i18n = createI18n({ legacy: false, locale: 'en' })

describe('NodeContextMenu', () => {
  beforeEach(() => {
    useCanvasStore().canvas = fromPartial({
      canvas: document.createElement('canvas'),
      ds: { scale: 1, offset: [0, 0] },
    })
  })

  it('renders French core actions in order under the node display name without losing a same-label extension or protected Delete', async () => {
    const graph = new LGraph()
    const canvas = new LGraphCanvas(createTestCanvasElement(), graph, {
      skip_events: true,
      skip_render: true,
    })
    const node = new LGraphNode('Protected node')
    node.type = 'ProtectedNodeType'
    setBackendNodeText([
      { name: 'ProtectedNodeType', display_name: 'Protected Display Name' },
    ])
    node.removable = false
    node.getExtraMenuOptions = () => [
      {
        content: 'Copier',
        callback: () => {
          node.title = 'Extension executed'
        },
      },
    ]
    graph.add(node)
    const canvasStore = useCanvasStore()
    canvasStore.canvas = canvas
    canvasStore.currentGraph = graph
    canvas.selectNode(node)
    await nextTick()
    const french = createI18n({
      legacy: false,
      locale: 'fr',
      fallbackLocale: 'en',
      messages: { en, fr },
    })
    render(NodeContextMenu, { global: { plugins: [french] } })

    showNodeOptions(
      new MouseEvent('contextmenu', { clientX: 100, clientY: 120 }),
    )
    await screen.findByRole('menu')

    expect(screen.getByRole('menu')).toHaveTextContent(
      /^Protected Display Name/,
    )
    expect(
      screen
        .getAllByRole('menuitem')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual([
      'Copier',
      'Convertir en sous-graphe',
      'Panneau des Propriétés',
      'Renommer',
      'Ajuster à la hauteur',
      'Réduire le nœud',
      'Épingler',
      'Couleur',
      'Forme',
      'Contourner',
      'Copier (Clipspace)',
      'Copier',
      'Dupliquer',
      'Supprimer',
    ])
    expect(screen.getByRole('menuitem', { name: 'Supprimer' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await userEvent.click(
      screen.getAllByRole('menuitem', { name: 'Copier' })[0],
    )
    expect(node.title).toBe('Extension executed')
  })

  async function openClassicNodeMenu(nodes: LGraphNode[]) {
    const graph = new LGraph()
    const canvas = new LGraphCanvas(createTestCanvasElement(), graph, {
      skip_events: true,
      skip_render: true,
    })
    for (const node of nodes) graph.add(node)
    const canvasStore = useCanvasStore()
    canvasStore.canvas = canvas
    canvasStore.currentGraph = graph
    canvas.selectItems(nodes)
    useSettingStore().settingValues['Comfy.NodeMenu.Style'] = 'classic'
    await nextTick()
    render(NodeContextMenu, {
      global: {
        plugins: [
          createI18n({ legacy: false, locale: 'en', messages: { en } }),
        ],
      },
    })
    showNodeOptions(
      new MouseEvent('contextmenu', { clientX: 100, clientY: 120 }),
    )
    await screen.findByRole('menu')
  }

  it('renders the original litegraph menu below extension items under the classic style', async () => {
    const node = new LGraphNode('Classic node')
    node.getExtraMenuOptions = () => [{ content: 'Extension action' }]
    node.addProperty('label', 'start', 'string')

    await openClassicNodeMenu([node])

    expect(
      screen
        .getAllByRole('menuitem')
        .map((item) => item.getAttribute('aria-label')),
    ).toEqual([
      'Extension action',
      'Convert to Subgraph',
      'Properties',
      'Properties Panel',
      'Title',
      'Mode',
      'Resize',
      'Collapse',
      'Pin',
      'Colors',
      'Shapes',
      'Bypass',
      'Copy (Clipspace)',
      'Clone',
      'Remove',
    ])
  })

  it('sets every selected node to the mode chosen from the classic Mode submenu', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const first = new LGraphNode('First')
    const second = new LGraphNode('Second')

    await openClassicNodeMenu([first, second])
    await user.hover(screen.getByRole('menuitem', { name: 'Mode' }))
    await user.keyboard('{ArrowRight}')
    await screen.findByRole('menuitem', { name: 'Never' })
    await user.keyboard('n{Enter}')

    expect([first.mode, second.mode]).toEqual([
      LGraphEventMode.NEVER,
      LGraphEventMode.NEVER,
    ])
  })

  it('shows property values in the classic Properties submenu and sets a chosen enum value', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const node = new LGraphNode('Properties node')
    node.addProperty('quality', 'low', 'enum', { values: ['low', 'high'] })
    node.addProperty('enabled', false, 'boolean')

    await openClassicNodeMenu([node])
    await user.hover(screen.getByRole('menuitem', { name: 'Properties' }))
    await user.keyboard('{ArrowRight}')
    expect(
      await screen.findByRole('menuitem', { name: /enabled/ }),
    ).toHaveTextContent('false')
    await user.keyboard('q{ArrowRight}')
    await screen.findByRole('menuitem', { name: 'high' })
    await user.keyboard('h{Enter}')

    expect(node.properties.quality).toBe('high')
  })

  it.for([
    { entry: '2.5', expected: 2.5 },
    { entry: '  ', expected: 7 },
    { entry: 'not a number', expected: 7 },
    { entry: '1e999', expected: 7 },
  ])(
    'sets a numeric property from the classic Properties prompt only when "$entry" is a finite number',
    async ({ entry, expected }) => {
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      vi.mocked(useDialogService().prompt).mockResolvedValue(entry)
      const node = new LGraphNode('Numeric node')
      node.addProperty('strength', 7, 'number')

      await openClassicNodeMenu([node])
      await user.hover(screen.getByRole('menuitem', { name: 'Properties' }))
      await user.keyboard('{ArrowRight}')
      await screen.findByRole('menuitem', { name: /strength/ })
      await user.keyboard('s{Enter}')

      await waitFor(() => expect(useDialogService().prompt).toHaveBeenCalled())
      await waitFor(() => expect(node.properties.strength).toBe(expected))
    },
  )

  it('opens the litegraph properties panel for the right-clicked node', async () => {
    const canvasElement = createTestCanvasElement()
    document.body.append(canvasElement)
    const graph = new LGraph()
    const canvas = new LGraphCanvas(canvasElement, graph, {
      skip_events: true,
      skip_render: true,
    })
    const node = new LGraphNode('Panel node')
    graph.add(node)
    const canvasStore = useCanvasStore()
    canvasStore.canvas = canvas
    canvasStore.currentGraph = graph
    canvas.selectNode(node)
    await nextTick()
    render(NodeContextMenu, {
      global: {
        plugins: [
          createI18n({ legacy: false, locale: 'en', messages: { en } }),
        ],
      },
    })

    showNodeOptions(
      new MouseEvent('contextmenu', { clientX: 100, clientY: 120 }),
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Properties Panel' }),
    )

    expect(
      screen.getByText('Panel node', { selector: '.dialog-title' }),
    ).toBeVisible()
    canvas.closePanels()
    canvasElement.remove()
  })

  it('hides every link leaving the right-clicked output slot', async () => {
    const graph = new LGraph()
    const canvas = new LGraphCanvas(createTestCanvasElement(), graph, {
      skip_events: true,
      skip_render: true,
    })
    const source = new LGraphNode('Source')
    source.addOutput('out', 'MODEL')
    graph.add(source)
    const links = ['First', 'Second'].map((title) => {
      const target = new LGraphNode(title)
      target.addInput('in', 'MODEL')
      graph.add(target)
      return createTestLink(graph, source, 0, target, 0)
    })
    const canvasStore = useCanvasStore()
    canvasStore.canvas = canvas
    canvasStore.currentGraph = graph
    canvas.selectNode(source)
    render(NodeContextMenu, { global: { plugins: [i18n] } })

    showNodeOptions(
      new MouseEvent('contextmenu', { clientX: 100, clientY: 120 }),
      {
        nodeId: source.id,
        slot: { graphId: graph.id, direction: 'output', index: 0 },
      },
    )
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Hide Links' }),
    )

    const store = useLinkPresentationStore()
    expect(
      links.map(
        (link) => store.getPresentation(graphScopeOf(graph), link.id)?.hidden,
      ),
    ).toEqual([true, true])
  })

  it('offers no slot action when the graph changed since the slot was right-clicked', async () => {
    const graph = new LGraph()
    const canvas = new LGraphCanvas(createTestCanvasElement(), graph, {
      skip_events: true,
      skip_render: true,
    })
    const source = new LGraphNode('Source')
    source.addOutput('out', 'MODEL')
    graph.add(source)
    const target = new LGraphNode('Target')
    target.addInput('in', 'MODEL')
    graph.add(target)
    createTestLink(graph, source, 0, target, 0)
    const canvasStore = useCanvasStore()
    canvasStore.canvas = canvas
    canvasStore.currentGraph = graph
    canvas.selectNode(source)
    render(NodeContextMenu, { global: { plugins: [i18n] } })

    showNodeOptions(
      new MouseEvent('contextmenu', { clientX: 100, clientY: 120 }),
      {
        nodeId: source.id,
        slot: {
          graphId: '00000000-0000-4000-8000-000000000000',
          direction: 'output',
          index: 0,
        },
      },
    )
    await screen.findByRole('menu')

    expect(
      screen.queryByRole('menuitem', { name: 'Hide Links' }),
    ).not.toBeInTheDocument()
  })

  it('opens through the registered instance', async () => {
    render(NodeContextMenu, { global: { plugins: [i18n] } })
    const event = new PointerEvent('contextmenu', {
      bubbles: true,
      button: 2,
      clientX: 100,
      clientY: 120,
    })

    showNodeOptions(event)

    expect(await screen.findByRole('menu')).toBeVisible()
  })

  it('refreshes options when toggled open', async () => {
    render(NodeContextMenu, { global: { plugins: [i18n] } })
    const event = new MouseEvent('click', {
      bubbles: true,
      clientX: 100,
      clientY: 120,
    })

    toggleNodeOptions(event)

    expect(await screen.findByRole('menu')).toBeVisible()
    expect(
      screen.getByRole('menuitem', { name: 'contextMenu.Rename' }),
    ).toBeVisible()
  })

  it('dismisses when an outside press is stopped before reaching the document', async () => {
    renderWithControls()
    const user = userEvent.setup({ pointerEventsCheck: 0 })

    await user.click(screen.getByRole('button', { name: 'More options' }))
    await screen.findByRole('menu')
    await user.pointer({
      keys: '[MouseLeft>]',
      target: screen.getByRole('button', { name: 'Graph canvas' }),
    })

    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('shows a litegraph menu under its title', async () => {
    render(NodeContextMenu, { global: { plugins: [i18n] } })

    showGraphMenuItems(
      [{ label: 'Delete' }],
      new MouseEvent('contextmenu', { clientX: 100, clientY: 120 }),
      'LinkType',
    )

    expect(await screen.findByRole('menu')).toHaveTextContent(/^LinkType/)
  })

  it('stays closed when the control that opened it is clicked again', async () => {
    renderWithControls()
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const moreOptions = screen.getByRole('button', { name: 'More options' })

    await user.click(moreOptions)
    await screen.findByRole('menu')
    await user.click(moreOptions)

    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    )
  })

  it('opens on the next click after a press on its control that did not click', async () => {
    renderWithControls()
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const moreOptions = screen.getByRole('button', { name: 'More options' })

    await user.click(moreOptions)
    await screen.findByRole('menu')
    await user.pointer({ keys: '[MouseRight]', target: moreOptions })
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    )
    await user.click(moreOptions)

    expect(await screen.findByRole('menu')).toBeVisible()
  })

  it('reopens at another control when its press dismisses the menu', async () => {
    renderWithControls()
    const user = userEvent.setup({ pointerEventsCheck: 0 })

    await user.pointer({
      keys: '[MouseRight]',
      target: screen.getByRole('region', { name: 'Canvas' }),
    })
    await screen.findByRole('menu')
    await user.click(screen.getByRole('button', { name: 'More options' }))

    expect(await screen.findByRole('menu')).toBeVisible()
  })

  describe('legacy extension actions', () => {
    beforeEach(async () => {
      const graph = new LGraph()
      const canvas = new LGraphCanvas(createTestCanvasElement(), graph, {
        skip_events: true,
        skip_render: true,
      })
      const node = new LGraphNode('Extension node')
      node.getExtraMenuOptions = () => [
        {
          content: 'Native action',
          callback(_value, _options, _event, _menu, extra) {
            if (extra instanceof LGraphNode) extra.title = 'Legacy executed'
          },
        },
      ]
      graph.add(node)
      const store = useCanvasStore()
      store.canvas = canvas
      store.currentGraph = graph
      canvas.selectNode(node)
      await nextTick()
    })

    it('stays closed after a second click and reopens on the next click', async () => {
      renderWithControls()
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      const button = screen.getByRole('button', { name: 'More options' })
      await user.click(button)
      expect(
        await screen.findByRole('menuitem', { name: 'Native action' }),
      ).toBeVisible()
      await user.click(button)
      await waitFor(() =>
        expect(
          screen.queryByRole('menuitem', { name: 'Native action' }),
        ).not.toBeInTheDocument(),
      )
      await user.click(button)
      expect(
        await screen.findByRole('menuitem', { name: 'Native action' }),
      ).toBeVisible()
    })

    it('runs an undeclared callback with its node when chosen in the Vue menu', async () => {
      renderWithControls()
      await userEvent.click(
        screen.getByRole('button', { name: 'More options' }),
      )
      await userEvent.click(
        await screen.findByRole('menuitem', { name: 'Native action' }),
      )
      expect(useCanvasStore().currentGraph?.nodes[0]?.title).toBe(
        'Legacy executed',
      )
    })

    it('keeps selection actions and extension items for a node selected with a group', async () => {
      const store = useCanvasStore()
      const canvas = store.getCanvas()
      const group = new LGraphGroup()
      store.currentGraph?.add(group)
      canvas.selectedItems.add(group)
      await nextTick()
      renderWithControls()
      await userEvent.click(
        screen.getByRole('button', { name: 'More options' }),
      )
      expect(
        await screen.findByRole('menuitem', { name: 'contextMenu.Copy' }),
      ).toBeVisible()
      expect(
        screen.getByRole('menuitem', { name: 'Native action' }),
      ).toBeVisible()
    })

    it('keeps extension items when two nodes are selected', async () => {
      const store = useCanvasStore()
      const canvas = store.getCanvas()
      const other = new LGraphNode('Other node')
      store.currentGraph?.add(other)
      canvas.selectedItems.add(other)
      await nextTick()
      renderWithControls()
      await userEvent.click(
        screen.getByRole('button', { name: 'More options' }),
      )
      expect(
        await screen.findByRole('menuitem', { name: 'Native action' }),
      ).toBeVisible()
    })

    it('keeps a node-owned menu replacement authoritative', async () => {
      const node = useCanvasStore().currentGraph?.nodes[0]
      assert(node)
      node.getMenuOptions = () => [{ content: 'Node-owned replacement' }]
      renderWithControls()
      await userEvent.click(
        screen.getByRole('button', { name: 'More options' }),
      )
      expect(
        await screen.findByRole('menuitem', { name: 'Node-owned replacement' }),
      ).toBeVisible()
      expect(
        screen.queryByRole('menuitem', { name: 'contextMenu.Copy' }),
      ).not.toBeInTheDocument()
    })

    it('opens pristine core actions when an extension mutates its menu then throws', async () => {
      const canvas = useCanvasStore().getCanvas()
      const previous = canvas.getNodeMenuOptions
      const error = new Error('Extension menu failed')
      canvas.getNodeMenuOptions = function (node) {
        const items = previous.call(this, node)
        items.length = 0
        throw error
      }
      renderWithControls()
      await userEvent.click(
        screen.getByRole('button', { name: 'More options' }),
      )
      expect(
        await screen.findByRole('menuitem', { name: 'contextMenu.Copy' }),
      ).toBeVisible()
      expect(
        screen.queryByRole('menuitem', { name: 'Native action' }),
      ).not.toBeInTheDocument()
      expect(reportError).toHaveBeenCalledExactlyOnceWith(error, {
        surface: 'graph',
        errorType: 'error_collecting_node_menu',
      })
    })
  })
})

function renderWithControls() {
  return render(
    defineComponent({
      components: { NodeContextMenu },
      setup: () => ({ showNodeOptions, toggleNodeOptions }),
      template:
        '<div role="region" aria-label="Canvas" @contextmenu="showNodeOptions($event)">Canvas</div><button @click="toggleNodeOptions($event)">More options</button><button @pointerdown.stop>Graph canvas</button><NodeContextMenu />',
    }),
    { global: { plugins: [i18n] } },
  )
}
