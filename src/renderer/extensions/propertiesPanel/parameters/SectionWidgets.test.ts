import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { LGraphNode } from '@comfyorg/litegraph/litegraph'
import type { LGraph } from '@comfyorg/litegraph/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import type { SubgraphNode } from '@comfyorg/litegraph/subgraph/SubgraphNode'
import { getExecutionIdByNode } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import { useErrorsTabRequestStore } from '@/platform/workflowErrors/panel/errorsTabRequestStore'
import '@/scripts/changeTracker'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { usePropertiesPanelStore } from '@/renderer/extensions/propertiesPanel/propertiesPanelStore'
import { app } from '@/scripts/app'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { nodeError, validationError } from '@/utils/__tests__/nodeErrorHelpers'

import SectionWidgets from './SectionWidgets.vue'

const setDirty = vi.fn()
const getNodeById = vi.fn()
const animateToBounds = vi.fn()

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@/scripts/app'))

const WidgetItemStub = defineComponent({
  inheritAttrs: false,
  emits: ['update:widget-value', 'reset-to-default'],
  template: `
    <button
      data-testid="widget-edit"
      @click="$emit('update:widget-value', 'real_model.safetensors')"
    />
  `,
})

const PropertiesAccordionItemStub = defineComponent({
  inheritAttrs: false,
  emits: ['update:collapse'],
  template: '<section><slot name="label" /><slot /></section>',
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      rightSidePanel: {
        inputs: 'Inputs',
        resetAllParameters: 'Reset all',
        locateNode: 'Locate',
        seeError: 'See error',
      },
    },
  },
})

function createHostWithPromotedModel(): {
  host: SubgraphNode
  promotedWidget: IBaseWidget
  sourceWidget: IBaseWidget
  sourceExecutionId: NodeExecutionId
  hostExecutionId: NodeExecutionId
} {
  const subgraph = createTestSubgraph()
  const host = createTestSubgraphNode(subgraph, { id: 65 })
  const graph = host.graph as LGraph
  graph.add(host)

  const sourceNode = new LGraphNode('CheckpointLoaderSimple')
  sourceNode.id = toNodeId(42)
  const sourceInput = sourceNode.addInput('ckpt_name', 'COMBO')
  const sourceWidget = sourceNode.addWidget(
    'combo',
    'ckpt_name',
    'missing_model.safetensors',
    () => {},
    { values: ['real_model.safetensors'] },
  )
  sourceInput.widget = { name: sourceWidget.name }
  subgraph.add(sourceNode)

  expect(
    promoteValueWidgetViaSubgraphInput(host, sourceNode, sourceWidget).ok,
  ).toBe(true)

  const promotedWidget = host.widgets.find(
    (widget) => widget.name === sourceWidget.name,
  )
  if (!promotedWidget) throw new Error('Expected promoted widget')

  const rootGraph = host.rootGraph
  const sourceExecutionId = getExecutionIdByNode(rootGraph, sourceNode)
  const hostExecutionId = getExecutionIdByNode(rootGraph, host)
  if (!sourceExecutionId || !hostExecutionId) {
    throw new Error('Expected execution ids')
  }

  return {
    host,
    promotedWidget,
    sourceWidget,
    sourceExecutionId,
    hostExecutionId,
  }
}

describe('SectionWidgets', () => {
  beforeEach(() => {
    useCanvasStore().canvas = fromPartial({
      setDirty,
      graph: fromPartial({
        id: 'root',
        rootGraph: { id: 'root' },
        getNodeById,
      }),
      animateToBounds,
    })
  })

  it('clears promoted widget validation by source and missing model by host', async () => {
    const {
      host,
      promotedWidget,
      sourceWidget,
      sourceExecutionId,
      hostExecutionId,
    } = createHostWithPromotedModel()
    const rootGraphId = toRootGraphId(host.rootGraph.id)
    useExecutionErrorStore().recordNodeErrors(rootGraphId, {
      [sourceExecutionId]: nodeError(
        [validationError('value_not_in_list', sourceWidget.name)],
        'CheckpointLoaderSimple',
      ),
    })
    useMissingModelStore().setMissingModels(rootGraphId, [
      {
        nodeId: hostExecutionId,
        nodeType: host.type,
        widgetName: promotedWidget.name,
        name: 'missing_model.safetensors',
        isMissing: true,
        isAssetSupported: false,
      },
    ])
    const user = userEvent.setup()

    render(SectionWidgets, {
      props: {
        widgets: [{ widget: promotedWidget, node: host }],
      },
      global: {
        plugins: [i18n],
        stubs: {
          WidgetItem: WidgetItemStub,
          PropertiesAccordionItem: PropertiesAccordionItemStub,
        },
      },
    })

    await user.click(screen.getByTestId('widget-edit'))

    expect({
      nodeErrors: useExecutionErrorStore().nodeErrorsFor(rootGraphId),
      missingModels:
        useMissingModelStore().missingModelCandidatesFor(rootGraphId) ?? [],
    }).toEqual({ nodeErrors: null, missingModels: [] })
  })

  function createSimpleNodeWithWidget(): {
    node: LGraphNode
    widget: IBaseWidget
  } {
    const node = new LGraphNode('CheckpointLoaderSimple')
    node.id = toNodeId(7)
    const widget = node.addWidget(
      'combo',
      'ckpt_name',
      'model.safetensors',
      () => {},
      { values: ['model.safetensors'] },
    )
    return { node, widget }
  }

  it('initializes dragging after mounting', async () => {
    const { node, widget } = createSimpleNodeWithWidget()

    render(SectionWidgets, {
      props: {
        widgets: [{ widget, node }],
        isDraggable: true,
      },
      global: {
        plugins: [i18n],
        stubs: {
          WidgetItem: WidgetItemStub,
          PropertiesAccordionItem: PropertiesAccordionItemStub,
        },
      },
    })

    await waitFor(() =>
      expect(
        screen
          .getByTestId('section-widgets-list')
          .getAttribute('data-draggable-ready'),
      ).toBe('true'),
    )
  })

  it('tracks and locates the node when the Locate button is clicked', async () => {
    const { node, widget } = createSimpleNodeWithWidget()
    const boundingRect = [0, 0, 100, 100]
    getNodeById.mockReturnValue({ boundingRect })
    const user = userEvent.setup()

    render(SectionWidgets, {
      props: {
        widgets: [{ widget, node }],
        showLocateButton: true,
      },
      global: {
        plugins: [i18n],
        stubs: {
          WidgetItem: WidgetItemStub,
          PropertiesAccordionItem: PropertiesAccordionItemStub,
        },
      },
    })

    await user.click(screen.getByRole('button', { name: 'Locate' }))

    expect(
      useTelemetry()?.trackUiButtonClicked,
    ).toHaveBeenCalledExactlyOnceWith({
      button_id: 'right_side_panel_locate_node_clicked',
      element_group: 'right_side_panel_nodes',
    })
    expect(getNodeById).toHaveBeenCalledWith(node.id)
    expect(animateToBounds).toHaveBeenCalledWith(boundingRect)
  })

  it.for([
    { menu: 'Top', isOpen: true, activeTab: 'errors', focusedNodeId: '7' },
    {
      menu: 'Disabled',
      isOpen: false,
      activeTab: 'parameters',
      focusedNodeId: null,
    },
  ] as const)(
    'See error with the $menu menu sets panel open=$isOpen and focused node $focusedNodeId',
    async ({ menu, isOpen, activeTab, focusedNodeId }) => {
      const { node, widget } = createSimpleNodeWithWidget()
      app.rootGraph.add(node)
      useCanvasStore().currentGraph = app.rootGraph
      useSettingStore().$patch({
        settingValues: {
          'Comfy.UseNewMenu': menu,
          'Comfy.RightSidePanel.IsOpen': false,
          'Comfy.RightSidePanel.ShowErrorsTab': true,
        },
      })
      useExecutionErrorStore().recordNodeErrors(
        toRootGraphId(app.rootGraph.id),
        {
          '7': nodeError(
            [validationError('value_not_in_list', 'ckpt_name')],
            'CheckpointLoaderSimple',
          ),
        },
      )
      const user = userEvent.setup()

      render(SectionWidgets, {
        props: {
          widgets: [{ widget, node }],
        },
        global: {
          plugins: [i18n],
          stubs: {
            WidgetItem: WidgetItemStub,
            PropertiesAccordionItem: PropertiesAccordionItemStub,
          },
        },
      })

      await user.click(screen.getByRole('button', { name: 'See error' }))

      const propertiesPanelStore = usePropertiesPanelStore()
      expect(propertiesPanelStore.isOpen).toBe(isOpen)
      expect(propertiesPanelStore.activeTab).toBe(activeTab)
      expect(useErrorsTabRequestStore().focusedNodeId).toBe(focusedNodeId)
    },
  )

  it('tracks and resets all widgets when the Reset all button is clicked', async () => {
    const { node, widget } = createSimpleNodeWithWidget()
    vi.mocked(useNodeDefStore().getInputSpecForWidget).mockReturnValue({
      name: widget.name,
      type: 'COMBO',
      default: 'default_model.safetensors',
    })
    const user = userEvent.setup()

    render(SectionWidgets, {
      props: {
        widgets: [{ widget, node }],
      },
      global: {
        plugins: [i18n],
        stubs: {
          WidgetItem: WidgetItemStub,
          PropertiesAccordionItem: PropertiesAccordionItemStub,
        },
      },
    })

    await user.click(screen.getByRole('button', { name: 'Reset all' }))

    expect(
      useTelemetry()?.trackUiButtonClicked,
    ).toHaveBeenCalledExactlyOnceWith({
      button_id: 'right_side_panel_reset_all_parameters_clicked',
      element_group: 'right_side_panel_nodes',
    })
    expect(widget.value).toBe('default_model.safetensors')
  })
})
