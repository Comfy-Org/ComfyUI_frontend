import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial, fromAny } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useTelemetry } from '@comfyorg/telemetry'

import { promotedInputWidgets } from '@/core/graph/subgraph/promotedInputWidget'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { useFavoritedWidgetsStore } from '@/renderer/extensions/propertiesPanel/favoritedWidgetsStore'
import { widgetId } from '@comfyorg/graph-model/widgetId'

import WidgetActions from './WidgetActions.vue'

vi.mock(import('@comfyorg/telemetry'))

vi.mock(import('@/services/dialogService'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        rename: 'Rename',
        enterNewName: 'Enter new name'
      },
      rightSidePanel: {
        showInput: 'Show input',
        hideInput: 'Hide input',
        addFavorite: 'Favorite',
        removeFavorite: 'Unfavorite',
        resetToDefault: 'Reset to default'
      }
    }
  }
})

describe('WidgetActions', () => {
  beforeEach(() => {
    useCanvasStore().canvas = fromPartial({ setDirty: vi.fn() })
    vi.mocked(useFavoritedWidgetsStore().toggleFavorite).mockImplementation(
      () => {}
    )
    vi.mocked(useFavoritedWidgetsStore().isFavorited).mockReturnValue(false)
    vi.mocked(useNodeDefStore().getInputSpecForWidget).mockReturnValue({
      name: 'test_widget',
      type: 'INT',
      default: 42
    })
  })

  function createMockWidget(
    value: number = 100,
    callback?: () => void
  ): IBaseWidget {
    return {
      name: 'test_widget',
      type: 'number',
      value,
      label: 'Test Widget',
      options: {},
      y: 0,
      callback
    }
  }

  function createMockNode(): LGraphNode {
    return fromAny<LGraphNode, unknown>({
      id: 1,
      type: 'TestNode',
      rootGraph: { id: 'graph-test' },
      computeSize: vi.fn(),
      size: [200, 100],
      isSubgraphNode: () => false
    })
  }

  async function renderWidgetActions(
    widget: IBaseWidget,
    node: LGraphNode,
    extraProps: Record<string, unknown> = {},
    { openMenu = true }: { openMenu?: boolean } = {}
  ) {
    const user = userEvent.setup()
    const onResetToDefault = vi.fn()
    render(WidgetActions, {
      props: {
        widget,
        node,
        label: 'Test Widget',
        onResetToDefault,
        ...extraProps
      },
      global: {
        plugins: [i18n]
      }
    })
    if (openMenu) {
      await user.click(screen.getByTestId('widget-actions-menu-button'))
      await screen.findByRole('menu')
    }
    return { user, onResetToDefault }
  }

  it('shows reset button when widget has default value', async () => {
    const widget = createMockWidget()
    const node = createMockNode()

    await renderWidgetActions(widget, node)

    expect(screen.getByRole('menuitem', { name: /Reset/ })).toBeInTheDocument()
  })

  it('emits resetToDefault with default value when reset button clicked', async () => {
    const widget = createMockWidget(100)
    const node = createMockNode()

    const { user, onResetToDefault } = await renderWidgetActions(widget, node)

    await user.click(screen.getByRole('menuitem', { name: /Reset/ }))

    expect(onResetToDefault).toHaveBeenCalledTimes(1)
    expect(onResetToDefault).toHaveBeenCalledWith(42)
  })

  it('disables reset button when value equals default', async () => {
    const widget = createMockWidget(42)
    const node = createMockNode()

    await renderWidgetActions(widget, node)

    expect(screen.getByRole('menuitem', { name: /Reset/ })).toHaveAttribute(
      'aria-disabled',
      'true'
    )
  })

  it('keeps reset enabled when the store value is null and differs from the default', async () => {
    const node = createMockNode()
    const id = widgetId('graph-test', node.id, 'test_widget')
    useWidgetValueStore().registerWidget(id, {
      type: 'number',
      value: null,
      options: {}
    })
    const widget = { ...createMockWidget(42), widgetId: id } as IBaseWidget

    await renderWidgetActions(widget, node)

    expect(screen.getByRole('menuitem', { name: /Reset/ })).not.toHaveAttribute(
      'aria-disabled',
      'true'
    )
  })

  it('does not show reset button when no default value exists', async () => {
    vi.mocked(useNodeDefStore().getInputSpecForWidget).mockReturnValue({
      name: 'test_widget',
      type: 'CUSTOM'
    })

    const widget = createMockWidget(100)
    const node = createMockNode()

    await renderWidgetActions(widget, node)

    expect(
      screen.queryByRole('menuitem', { name: /Reset/ })
    ).not.toBeInTheDocument()
  })

  it('uses fallback default for INT type without explicit default', async () => {
    vi.mocked(useNodeDefStore().getInputSpecForWidget).mockReturnValue({
      name: 'test_widget',
      type: 'INT'
    })

    const widget = createMockWidget(100)
    const node = createMockNode()

    const { user, onResetToDefault } = await renderWidgetActions(widget, node)

    await user.click(screen.getByRole('menuitem', { name: /Reset/ }))

    expect(onResetToDefault).toHaveBeenCalledWith(0)
  })

  it('uses first option as default for combo without explicit default', async () => {
    vi.mocked(useNodeDefStore().getInputSpecForWidget).mockReturnValue({
      name: 'test_widget',
      type: 'COMBO',
      options: ['option1', 'option2', 'option3']
    })

    const widget = createMockWidget(100)
    const node = createMockNode()

    const { user, onResetToDefault } = await renderWidgetActions(widget, node)

    await user.click(screen.getByRole('menuitem', { name: /Reset/ }))

    expect(onResetToDefault).toHaveBeenCalledWith('option1')
  })

  it('tracks widget favorite toggled with is_favorited true when favoriting', async () => {
    vi.mocked(useFavoritedWidgetsStore().isFavorited).mockReturnValue(false)

    const widget = createMockWidget()
    const node = createMockNode()

    const { user } = await renderWidgetActions(widget, node)

    await user.click(screen.getByRole('menuitem', { name: /Favorite/ }))

    expect(
      useTelemetry()?.trackWidgetFavoriteToggled
    ).toHaveBeenCalledExactlyOnceWith({
      node_type: 'TestNode',
      widget_name: 'test_widget',
      widget_type: 'number',
      is_favorited: true,
      source: 'right_side_panel'
    })
    expect(
      useFavoritedWidgetsStore().toggleFavorite
    ).toHaveBeenCalledExactlyOnceWith(node, 'test_widget')
  })

  it('tracks widget favorite toggled with is_favorited false when unfavoriting', async () => {
    vi.mocked(useFavoritedWidgetsStore().isFavorited).mockReturnValue(true)

    const widget = createMockWidget()
    const node = createMockNode()

    const { user } = await renderWidgetActions(widget, node)

    await user.click(screen.getByRole('menuitem', { name: /Unfavorite/ }))

    expect(
      useTelemetry()?.trackWidgetFavoriteToggled
    ).toHaveBeenCalledExactlyOnceWith({
      node_type: 'TestNode',
      widget_name: 'test_widget',
      widget_type: 'number',
      is_favorited: false,
      source: 'right_side_panel'
    })
  })

  it('does not offer "Show input" without a host', async () => {
    await renderWidgetActions(createMockWidget(), createMockNode())

    expect(
      screen.queryByRole('menuitem', { name: /Show input/ })
    ).not.toBeInTheDocument()
  })

  it('does not offer "Show input" on the host\'s own row', async () => {
    const { host, promotedWidget } = setupLinkedPromotedWidget()

    await renderWidgetActions(promotedWidget, host, { host })

    expect(
      screen.queryByRole('menuitem', { name: /Show input/ })
    ).not.toBeInTheDocument()
  })

  function setupLinkedPromotedWidget() {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const interiorNode = new LGraphNode('TestNode')
    host.subgraph.add(interiorNode)
    const interiorInput = interiorNode.addInput('value', 'STRING')
    const interiorWidget = interiorNode.addWidget(
      'text',
      'value',
      'initial',
      () => {}
    )
    interiorInput.widget = { name: interiorWidget.name }

    const result = promoteValueWidgetViaSubgraphInput(
      host,
      interiorNode,
      interiorWidget
    )
    expect(result.ok).toBe(true)

    const promotedWidget = promotedInputWidgets(host).at(0)
    if (!promotedWidget) throw new Error('Expected a promoted widget on host')

    return { host, interiorNode, interiorWidget, promotedWidget }
  }

  it('hides a linked promoted widget by visibility only when "Hide input" is clicked', async () => {
    const { host, promotedWidget } = setupLinkedPromotedWidget()
    const hostInput = host.inputs.at(0)
    if (!hostInput?.widgetId) throw new Error('Expected a promoted host input')

    const { user } = await renderWidgetActions(
      promotedWidget,
      host,
      { host },
      { openMenu: false }
    )

    await user.click(screen.getByRole('button', { name: /Hide input/ }))

    expect(host.isInputHidden(hostInput.name)).toBe(true)
    expect(host.subgraph.inputs).toHaveLength(1)
    expect(host.inputs).toHaveLength(1)
    expect(promotedInputWidgets(host)).toHaveLength(1)
    expect(
      useWidgetValueStore().getWidgetVisibility(hostInput.widgetId)?.surfaces
    ).toEqual({ canvas: 'shown', vueNode: 'shown', panel: 'shown' })
    expect(host.isWidgetVisible(promotedWidget)).toBe(false)
  })

  it('offers "Show input" on a hidden host row and shows it again', async () => {
    const { host, promotedWidget } = setupLinkedPromotedWidget()
    const hostInput = host.inputs.at(0)
    if (!hostInput) throw new Error('Expected a promoted host input')
    host.hideInput(hostInput.name)

    const { user } = await renderWidgetActions(promotedWidget, host, { host })

    expect(
      screen.queryByRole('button', { name: /Hide input/ })
    ).not.toBeInTheDocument()
    await user.click(screen.getByRole('menuitem', { name: /Show input/ }))

    expect(host.isInputHidden(hostInput.name)).toBe(false)
    expect(host.subgraph.inputs).toHaveLength(1)
    expect(host.inputs).toHaveLength(1)
    expect(promotedInputWidgets(host)).toHaveLength(1)
    expect(host.isWidgetVisible(promotedWidget)).toBe(true)
  })

  it('promotes an unpromoted interior row when "Show input" is clicked', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const interiorNode = new LGraphNode('TestNode')
    host.subgraph.add(interiorNode)
    const interiorInput = interiorNode.addInput('value', 'STRING')
    const interiorWidget = interiorNode.addWidget(
      'text',
      'value',
      'initial',
      () => {}
    )
    interiorInput.widget = { name: interiorWidget.name }
    expect(promotedInputWidgets(host)).toHaveLength(0)

    const { user } = await renderWidgetActions(interiorWidget, interiorNode, {
      host
    })
    await user.click(screen.getByRole('menuitem', { name: /Show input/ }))

    expect(host.inputs).toHaveLength(1)
    expect(host.subgraph.inputs).toHaveLength(1)
    const promoted = promotedInputWidgets(host)
    expect(promoted).toHaveLength(1)
    expect(host.isWidgetVisible(promoted[0])).toBe(true)
  })

  function setupNestedLinkedPromotedWidget() {
    const {
      host: innerHost,
      interiorNode,
      interiorWidget
    } = setupLinkedPromotedWidget()

    const outerSubgraph = createTestSubgraph()
    outerSubgraph.add(innerHost)
    const outerHost = createTestSubgraphNode(outerSubgraph)

    const innerHostInput = innerHost.inputs.at(0)
    if (!innerHostInput)
      throw new Error('Expected a promoted input on inner host')
    const nestedPromotedWidget = promotedInputWidgets(innerHost).find(
      (widget) => widget.name === innerHostInput.name
    )
    if (!nestedPromotedWidget)
      throw new Error('Expected a promoted widget on inner host')

    const result = promoteValueWidgetViaSubgraphInput(
      outerHost,
      innerHost,
      nestedPromotedWidget
    )
    expect(result.ok).toBe(true)

    const outerPromotedWidget = promotedInputWidgets(outerHost).at(0)
    if (!outerPromotedWidget)
      throw new Error('Expected a promoted widget on outer host')

    return {
      outerHost,
      innerHost,
      interiorNode,
      interiorWidget,
      outerPromotedWidget
    }
  }

  it('hides only the outer host input when "Hide input" is clicked on a promotion nested two levels deep', async () => {
    const { outerHost, innerHost, outerPromotedWidget } =
      setupNestedLinkedPromotedWidget()

    const { user } = await renderWidgetActions(
      outerPromotedWidget,
      outerHost,
      { host: outerHost },
      { openMenu: false }
    )

    await user.click(screen.getByRole('button', { name: /Hide input/ }))

    const outerInput = outerHost.inputs.at(0)
    const innerInput = innerHost.inputs.at(0)
    if (!outerInput || !innerInput) throw new Error('Expected promoted inputs')
    expect(outerHost.isInputHidden(outerInput.name)).toBe(true)
    expect(innerHost.isInputHidden(innerInput.name)).toBe(false)
    expect(promotedInputWidgets(outerHost)).toHaveLength(1)
    expect(promotedInputWidgets(innerHost)).toHaveLength(1)
  })

  it('does not offer "Hide input" on an interior row whose node is not the host', async () => {
    const { outerHost, innerHost } = setupNestedLinkedPromotedWidget()
    const innerPromotedWidget = promotedInputWidgets(innerHost).at(0)
    if (!innerPromotedWidget)
      throw new Error('Expected a promoted widget on inner host')

    await renderWidgetActions(
      innerPromotedWidget,
      innerHost,
      { host: outerHost },
      { openMenu: false }
    )

    expect(
      screen.queryByRole('button', { name: /Hide input/ })
    ).not.toBeInTheDocument()
  })

  it('does not offer "Hide input" without a host', async () => {
    const { host, promotedWidget } = setupLinkedPromotedWidget()

    await renderWidgetActions(promotedWidget, host, {}, { openMenu: false })

    expect(
      screen.queryByRole('button', { name: /Hide input/ })
    ).not.toBeInTheDocument()
  })

  it("toggles the favorite for the row's node", async () => {
    const widget = createMockWidget()
    const node = createMockNode()
    const host = fromAny<SubgraphNode, unknown>({ id: 2 })

    const { user } = await renderWidgetActions(widget, node, { host })

    await user.click(screen.getByRole('menuitem', { name: /Favorite/ }))

    expect(useFavoritedWidgetsStore().toggleFavorite).toHaveBeenCalledWith(
      node,
      'test_widget'
    )
  })
})
