import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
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
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  showGraphMenuItems,
  showNodeOptions,
  toggleNodeOptions,
} from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import { useDialogService } from '@/services/dialogService'
import { useLinkPresentationStore } from '@/stores/linkPresentationStore'
import { createTestCanvasElement } from '@/utils/__tests__/canvasTestUtils'
import {
  createMockLoadedWorkflow,
  createTestLink,
} from '@/utils/__tests__/litegraphTestUtils'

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

  type NodeMenuStyle = 'auto' | 'standard' | 'classic'

  async function openNodeMenu(
    items: (LGraphNode | LGraphGroup)[],
    {
      style = 'classic',
      vueNodes = false,
      opener = 'contextmenu',
    }: {
      style?: NodeMenuStyle
      vueNodes?: boolean
      opener?: 'contextmenu' | 'pointerdown'
    } = {},
  ) {
    const graph = new LGraph()
    const canvas = new LGraphCanvas(createTestCanvasElement(), graph, {
      skip_events: true,
      skip_render: true,
    })
    for (const item of items) graph.add(item)
    const canvasStore = useCanvasStore()
    canvasStore.canvas = canvas
    canvasStore.currentGraph = graph
    canvas.selectItems(items)
    const { settingValues } = useSettingStore()
    settingValues['Comfy.NodeMenu.Style'] = style
    settingValues['Comfy.VueNodes.Enabled'] = vueNodes
    await nextTick()
    render(NodeContextMenu, {
      global: {
        plugins: [
          createI18n({ legacy: false, locale: 'en', messages: { en } }),
        ],
      },
    })
    showNodeOptions(new MouseEvent(opener, { clientX: 100, clientY: 120 }))
    return screen.findByRole('menu')
  }

  function menuItemLabels() {
    return screen
      .getAllByRole('menuitem')
      .map((item) => item.getAttribute('aria-label'))
  }

  async function chooseProperty(keys: string[]) {
    const user = userEvent.setup()
    await user.hover(screen.getByRole('menuitem', { name: 'Properties' }))
    await user.keyboard('{ArrowRight}')
    await screen.findAllByRole('menuitem', { name: /./ })
    for (const key of keys) await user.keyboard(key)
  }

  it('renders the original litegraph menu below extension items under the classic style', async () => {
    const node = new LGraphNode('Classic node')
    node.getExtraMenuOptions = () => [{ content: 'Extension action' }]
    node.addProperty('label', 'start', 'string')
    node.flags.collapsed = true

    await openNodeMenu([node])

    expect(menuItemLabels()).toEqual([
      'Extension action',
      'Convert to Subgraph',
      'Properties',
      'Properties Panel',
      'Title',
      'Mode',
      'Expand',
      'Pin',
      'Colors',
      'Shapes',
      'Bypass',
      'Copy (Clipspace)',
      'Clone',
      'Remove',
    ])
  })

  it.for([
    {
      name: 'standard on the litegraph canvas',
      style: 'standard',
      vueNodes: false,
      items: () => [new LGraphNode('Styled node')],
      look: null,
      leading: ['Rename', 'Copy', 'Duplicate'],
    },
    {
      name: 'auto with Vue nodes',
      style: 'auto',
      vueNodes: true,
      items: () => [new LGraphNode('Styled node')],
      look: null,
      leading: ['Rename', 'Copy', 'Duplicate'],
    },
    {
      name: 'classic with Vue nodes',
      style: 'classic',
      vueNodes: true,
      items: () => [new LGraphNode('Styled node')],
      look: 'classic',
      leading: ['Convert to Subgraph', 'Properties', 'Title'],
    },
    {
      name: 'classic with only groups selected',
      style: 'classic',
      vueNodes: false,
      items: () => [new LGraphGroup('First'), new LGraphGroup('Second')],
      look: 'classic',
      leading: ['Convert to Subgraph', 'Rename'],
    },
  ] as const)(
    'orders and styles the menu for $name',
    async ({ style, vueNodes, items, look, leading }) => {
      const menu = await openNodeMenu(items(), { style, vueNodes })

      expect({
        look: menu.getAttribute('data-menu-look'),
        leading: menuItemLabels().slice(0, leading.length),
      }).toEqual({ look, leading })
    },
  )

  it.for([
    {
      name: 'the classic menu',
      opener: 'pointerdown',
      target: (menu: HTMLElement) => menu,
      opens: false,
    },
    {
      name: 'a text field in the classic menu',
      opener: 'pointerdown',
      target: (menu: HTMLElement) =>
        menu.appendChild(document.createElement('input')),
      opens: true,
    },
    {
      name: 'a menu placed at the cursor',
      opener: 'contextmenu',
      target: (menu: HTMLElement) => menu,
      opens: true,
    },
  ] as const)(
    'leaves the browser context menu open over $name: $opens',
    async ({ opener, target, opens }) => {
      const menu = await openNodeMenu([new LGraphNode('Node')], { opener })

      expect(
        target(menu).dispatchEvent(
          new MouseEvent('contextmenu', { bubbles: true, cancelable: true }),
        ),
      ).toBe(opens)
    },
  )

  it('sets every selected node to the mode chosen from the classic Mode submenu', async () => {
    const user = userEvent.setup()
    const first = new LGraphNode('First')
    const second = new LGraphNode('Second')

    await openNodeMenu([first, second])
    expect(
      screen.getByRole('menuitem', { name: 'Properties' }),
    ).toHaveAttribute('aria-disabled', 'true')
    await user.hover(screen.getByRole('menuitem', { name: 'Mode' }))
    await user.keyboard('{ArrowRight}')
    await screen.findByRole('menuitem', { name: 'Never' })
    await user.keyboard('n{Enter}')

    expect([first.mode, second.mode]).toEqual([
      LGraphEventMode.NEVER,
      LGraphEventMode.NEVER,
    ])
  })

  it.for([
    {
      name: 'a listed enum value',
      keys: ['q{ArrowRight}', 'h{Enter}'],
      expected: { quality: 'high', rank: 1, level: 1, enabled: false },
    },
    {
      name: 'the value mapped to an enum label',
      keys: ['r{ArrowRight}', 'h{Enter}'],
      expected: { quality: 'low', rank: 2, level: 1, enabled: false },
    },
    {
      name: 'a numeric value listed as text',
      keys: ['l{ArrowRight}', '2{Enter}'],
      expected: { quality: 'low', rank: 1, level: 2, enabled: false },
    },
    {
      name: 'the opposite boolean',
      keys: ['e{Enter}'],
      expected: { quality: 'low', rank: 1, level: 1, enabled: true },
    },
  ])(
    'sets $name from the classic Properties submenu',
    async ({ keys, expected }) => {
      const node = new LGraphNode('Properties node')
      node.addProperty('quality', 'low', 'enum', { values: ['low', 'high'] })
      node.addProperty('rank', 1, 'enum', { values: { Low: 1, High: 2 } })
      node.addProperty('level', 1, 'enum', { values: ['1', '2'] })
      node.addProperty('enabled', false, 'boolean')

      await openNodeMenu([node])
      await chooseProperty([])
      expect(
        screen.getByRole('menuitem', { name: /enabled/ }),
      ).toHaveTextContent('false')
      await chooseProperty(keys)

      await waitFor(() => expect(node.properties).toEqual(expected))
    },
  )

  const invalidNumber = 'Enter a finite number for this property'
  const invalidJson = "Enter valid JSON of this property's type"
  it.for([
    { type: 'number', initial: 7, entry: '2.5', value: 2.5, errors: [] },
    {
      type: 'number',
      initial: 7,
      entry: '  ',
      value: 7,
      errors: [invalidNumber],
    },
    {
      type: 'number',
      initial: 7,
      entry: 'not a number',
      value: 7,
      errors: [invalidNumber],
    },
    {
      type: 'number',
      initial: 7,
      entry: '1e999',
      value: 7,
      errors: [invalidNumber],
    },
    {
      type: 'string',
      initial: 'start',
      entry: 'a b',
      value: 'a b',
      errors: [],
    },
    { type: 'array', initial: [1], entry: '[2,3]', value: [2, 3], errors: [] },
    {
      type: 'array',
      initial: [1],
      entry: '[2,',
      value: [1],
      errors: [invalidJson],
    },
    {
      type: 'array',
      initial: [1],
      entry: '{"a":2}',
      value: [1],
      errors: [invalidJson],
    },
    {
      type: 'object',
      initial: { a: 1 },
      entry: '{"a":2}',
      value: { a: 2 },
      errors: [],
    },
    {
      type: undefined,
      initial: ['a.safetensors'],
      entry: '["b.safetensors"]',
      value: ['b.safetensors'],
      errors: [],
    },
    {
      type: undefined,
      initial: ['a.safetensors'],
      entry: '{}',
      value: ['a.safetensors'],
      errors: [invalidJson],
    },
    {
      type: 'object',
      initial: { a: 1 },
      entry: '[2]',
      value: { a: 1 },
      errors: [invalidJson],
    },
  ])(
    'stores "$entry" from the classic Properties prompt for a $type property as $value',
    async ({ type, initial, entry, value, errors }) => {
      vi.mocked(useDialogService().prompt).mockResolvedValue(entry)
      const node = new LGraphNode('Prompted node')
      node.addProperty('field', initial, type)

      await openNodeMenu([node])
      await chooseProperty(['f{Enter}'])

      await waitFor(() =>
        expect({
          value: node.properties.field,
          errors: useToast().toasts.map((toast) => toast.description),
        }).toEqual({ value, errors }),
      )
    },
  )

  it('captures an undo checkpoint after a prompted property edit resolves', async () => {
    const workflow = createMockLoadedWorkflow()
    useWorkflowStore().activeWorkflow = workflow
    const captured: unknown[] = []
    vi.mocked(workflow.changeTracker.captureCanvasState).mockImplementation(
      () => {
        captured.push(node.properties.strength)
        return true
      },
    )
    vi.mocked(useDialogService().prompt).mockResolvedValue('2.5')
    const node = new LGraphNode('Numeric node')
    node.addProperty('strength', 7, 'number')

    await openNodeMenu([node])
    await chooseProperty(['s{Enter}'])

    await waitFor(() => expect(captured.at(-1)).toBe(2.5))
  })

  it('drops a prompted property edit confirmed after another workflow became active', async () => {
    useWorkflowStore().activeWorkflow = createMockLoadedWorkflow()
    const prompt = vi.mocked(useDialogService().prompt)
    prompt.mockImplementation(async () => {
      useWorkflowStore().activeWorkflow = createMockLoadedWorkflow()
      return '2.5'
    })
    const node = new LGraphNode('Numeric node')
    node.addProperty('strength', 7, 'number')

    await openNodeMenu([node])
    await chooseProperty(['s{Enter}'])
    await waitFor(() => expect(prompt).toHaveBeenCalled())
    await prompt.mock.results[0]?.value

    expect(node.properties.strength).toBe(7)
  })

  it('tells the user when a prompted property edit fails and keeps what it applied undoable', async () => {
    const workflow = createMockLoadedWorkflow()
    useWorkflowStore().activeWorkflow = workflow
    const captured: unknown[] = []
    vi.mocked(workflow.changeTracker.captureCanvasState).mockImplementation(
      () => {
        captured.push(node.properties.strength)
        return true
      },
    )
    vi.mocked(useDialogService().prompt).mockResolvedValue('2.5')
    const node = new LGraphNode('Numeric node')
    node.addProperty('strength', 7, 'number')
    node.onPropertyChanged = () => {
      throw new Error('extension failed')
    }

    await openNodeMenu([node])
    const afterChange = vi.spyOn(node.graph!, 'afterChange')
    await chooseProperty(['s{Enter}'])

    await waitFor(() =>
      expect(useToast().toasts.map((toast) => toast.description)).toEqual([
        en.contextMenu.propertyEditFailed,
      ]),
    )
    expect({
      reported: vi.mocked(reportError).mock.calls.length > 0,
      graphChangeClosed: afterChange.mock.calls.length > 0,
      lastCheckpoint: captured.at(-1),
    }).toEqual({ reported: true, graphChangeClosed: true, lastCheckpoint: 2.5 })
  })

  it('lists the other properties and actions when one property cannot be shown', async () => {
    const node = new LGraphNode('Circular node')
    const circular: Record<string, unknown> = {}
    circular.self = circular
    node.addProperty('broken', circular, 'object')
    node.addProperty('label', 'kept', 'string')

    await openNodeMenu([node])
    await chooseProperty([])

    expect({
      broken: screen
        .getByRole('menuitem', { name: /broken/ })
        .getAttribute('aria-disabled'),
      label: screen.getByRole('menuitem', { name: /label/ }).textContent,
      mode: screen.queryByRole('menuitem', { name: 'Mode' }) !== null,
    }).toEqual({
      broken: 'true',
      label: expect.stringContaining('kept'),
      mode: true,
    })
  })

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
