import { render, screen, waitFor, within } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { Component } from 'vue'
import { createI18n } from 'vue-i18n'

import {
  createTestSubgraph,
  createTestSubgraphNode
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { ChangeTracker } from '@/scripts/changeTracker'
import { setCanvasSelection } from '@/utils/__tests__/canvasSelectionTestUtils'
import { usePreviewExposureStore } from '@/stores/previewExposureStore'

import { promotedInputWidget } from '@/core/graph/subgraph/promotedInputWidget'
import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import SubgraphEditor from './SubgraphEditor.vue'
import type { ComponentProps } from 'vue-component-type-helpers'
import type DraggableList from '@/components/common/DraggableList.vue'

type DraggableListProps = ComponentProps<typeof DraggableList>
type PromotedRow =
  DraggableListProps['modelValue'] extends Array<infer T> ? T : never

vi.mock(import('@/services/litegraphService'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      subgraphStore: {
        shown: 'Shown',
        notExposed: 'Not exposed',
        exposeAll: 'Expose all',
        removeAll: 'Remove all',
        showAll: 'Show all',
        addRecommended: 'Add recommended'
      },
      rightSidePanel: {
        noneSearchDesc: 'No results',
        hiddenOnThisNode: 'Hidden on this node'
      },
      g: {
        search: 'Search',
        searchPlaceholder: 'Search'
      }
    }
  }
})

describe('SubgraphEditor', () => {
  function renderEditor(
    draggableListStub: Component = {
      template:
        '<div data-testid="draggable-list"><slot drag-class="draggable-item" /></div>'
    }
  ) {
    return render(SubgraphEditor, {
      container: document.body.appendChild(document.createElement('div')),
      global: {
        plugins: [i18n],
        stubs: { DraggableList: draggableListStub }
      }
    })
  }

  it('renders preview exposures after promoted inputs without drag handles', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const firstNode = new LGraphNode('FirstNode')
    const secondNode = new LGraphNode('SecondNode')
    const previewNode = new LGraphNode('PreviewImage', 'PreviewImage')
    subgraph.add(firstNode)
    subgraph.add(secondNode)
    subgraph.add(previewNode)

    const firstInput = firstNode.addInput('first', 'STRING')
    const firstWidget = firstNode.addWidget('text', 'first', '', () => {})
    firstInput.widget = { name: firstWidget.name }
    const secondInput = secondNode.addInput('second', 'STRING')
    const secondWidget = secondNode.addWidget('text', 'second', '', () => {})
    secondInput.widget = { name: secondWidget.name }
    promoteValueWidgetViaSubgraphInput(host, firstNode, firstWidget)
    promoteValueWidgetViaSubgraphInput(host, secondNode, secondWidget)
    usePreviewExposureStore().addExposure(
      subgraph.rootGraph.id,
      String(host.id),
      {
        sourceNodeId: String(previewNode.id),
        sourcePreviewName: '$$canvas-image-preview'
      }
    )
    setCanvasSelection([host])

    renderEditor()

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    expect(
      within(shown)
        .getAllByTestId('subgraph-widget-label')
        .map((el) => el.textContent.trim())
    ).toEqual(['first', 'second', '$$canvas-image-preview'])
    expect(
      within(screen.getByTestId('draggable-list'))
        .getAllByTestId('subgraph-widget-label')
        .map((el) => el.textContent.trim())
    ).toEqual(['first', 'second'])
    expect(
      within(shown).getAllByTestId('subgraph-widget-drag-handle')
    ).toHaveLength(2)
  })

  it('updates rendered order when promoted widgets are reordered', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const firstNode = new LGraphNode('FirstNode')
    const secondNode = new LGraphNode('SecondNode')
    subgraph.add(firstNode)
    subgraph.add(secondNode)

    const firstInput = firstNode.addInput('first', 'STRING')
    const firstWidget = firstNode.addWidget('text', 'first', '', () => {})
    firstInput.widget = { name: firstWidget.name }
    const secondInput = secondNode.addInput('second', 'STRING')
    const secondWidget = secondNode.addWidget('text', 'second', '', () => {})
    secondInput.widget = { name: secondWidget.name }
    promoteValueWidgetViaSubgraphInput(host, firstNode, firstWidget)
    promoteValueWidgetViaSubgraphInput(host, secondNode, secondWidget)
    setCanvasSelection([host])

    let listSetter: ((value: PromotedRow[]) => void) | undefined
    const draggableListStub = {
      props: ['modelValue'],
      emits: ['update:modelValue'],
      setup(
        _: unknown,
        {
          emit,
          slots
        }: {
          emit: (event: string, ...args: unknown[]) => void
          slots: { default?: (props: { dragClass: string }) => unknown }
        }
      ) {
        listSetter = (value) => emit('update:modelValue', value)
        return () => slots.default?.({ dragClass: 'draggable-item' })
      }
    }
    renderEditor(draggableListStub)
    await nextTick()

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    expect(
      within(shown)
        .getAllByTestId('subgraph-widget-label')
        .map((el) => el.textContent.trim())
    ).toEqual(['first', 'second'])

    const rowFor = (sourceNode: LGraphNode) => {
      const input = host.inputs.find((input) => {
        if (!input.widgetId) return false
        const target = resolveSubgraphInputTarget(host, input.name)
        return target?.nodeId === String(sourceNode.id)
      })!
      return {
        kind: 'promoted',
        node: sourceNode,
        input,
        widget: promotedInputWidget(input)!
      }
    }
    const reversed = [rowFor(secondNode), rowFor(firstNode)] as PromotedRow[]
    listSetter?.(reversed)
    await nextTick()

    expect(
      within(shown)
        .getAllByTestId('subgraph-widget-label')
        .map((el) => el.textContent.trim())
    ).toEqual(['second', 'first'])
  })

  it('moves a widget to shown when promoted from the hidden section', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const sourceNode = new LGraphNode('SourceNode')
    subgraph.add(sourceNode)

    const sourceInput = sourceNode.addInput('first', 'STRING')
    const sourceWidget = sourceNode.addWidget('text', 'first', '', () => {})
    sourceInput.widget = { name: sourceWidget.name }
    setCanvasSelection([host])

    renderEditor()

    const hidden = screen.getByTestId('subgraph-editor-not-exposed-section')
    await userEvent.click(within(hidden).getByTestId('subgraph-widget-toggle'))
    await nextTick()

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    expect(
      within(shown)
        .getAllByTestId('subgraph-widget-label')
        .map((el) => el.textContent.trim())
    ).toEqual(['first'])
  })

  it('excludes Vue-node-ineligible candidates except pseudo-widgets', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const sourceNode = new LGraphNode('SourceNode')
    subgraph.add(sourceNode)
    const hiddenWidget = sourceNode.addWidget('text', 'hidden', '', () => {})
    const pseudoWidget = sourceNode.addWidget('text', '$$preview', '', () => {})
    if (!hiddenWidget.visibility || !pseudoWidget.visibility) {
      throw new Error('Missing concrete widget visibility')
    }
    hiddenWidget.visibility.surfaces.vueNode = 'never'
    pseudoWidget.visibility.surfaces.vueNode = 'never'
    useSettingStore().settingValues['Comfy.VueNodes.Enabled'] = true
    setCanvasSelection([host])

    render(SubgraphEditor, {
      container: document.body.appendChild(document.createElement('div')),
      global: { plugins: [i18n] }
    })

    expect(
      within(screen.getByTestId('subgraph-editor-not-exposed-section'))
        .getAllByTestId('subgraph-widget-label')
        .map((element) => element.textContent.trim())
    ).toEqual(['$$preview'])
  })

  it('demotes linked promoted widgets when "Remove all" is clicked', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const firstNode = new LGraphNode('FirstNode')
    const secondNode = new LGraphNode('SecondNode')
    subgraph.add(firstNode)
    subgraph.add(secondNode)

    const firstInput = firstNode.addInput('first', 'STRING')
    const firstWidget = firstNode.addWidget('text', 'first', '', () => {})
    firstInput.widget = { name: firstWidget.name }
    const secondInput = secondNode.addInput('second', 'STRING')
    const secondWidget = secondNode.addWidget('text', 'second', '', () => {})
    secondInput.widget = { name: secondWidget.name }
    promoteValueWidgetViaSubgraphInput(host, firstNode, firstWidget)
    promoteValueWidgetViaSubgraphInput(host, secondNode, secondWidget)
    setCanvasSelection([host])

    renderEditor()

    expect(host.inputs.filter((input) => input.widgetId)).toHaveLength(2)

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    const hideAllLink = within(shown).getByText('Remove all')
    await userEvent.click(hideAllLink)

    expect(host.inputs.filter((input) => input.widgetId)).toHaveLength(0)
  })

  it('"Remove all" demotes hidden inputs too, and their Hide goes with them', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const firstNode = new LGraphNode('FirstNode')
    const secondNode = new LGraphNode('SecondNode')
    subgraph.add(firstNode)
    subgraph.add(secondNode)
    const firstInput = firstNode.addInput('first', 'STRING')
    const firstWidget = firstNode.addWidget('text', 'first', '', () => {})
    firstInput.widget = { name: firstWidget.name }
    const secondInput = secondNode.addInput('second', 'STRING')
    const secondWidget = secondNode.addWidget('text', 'second', '', () => {})
    secondInput.widget = { name: secondWidget.name }
    promoteValueWidgetViaSubgraphInput(host, firstNode, firstWidget)
    promoteValueWidgetViaSubgraphInput(host, secondNode, secondWidget)
    host.hideInput('first')
    setCanvasSelection([host])

    renderEditor()

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    await userEvent.click(within(shown).getByText('Remove all'))

    const remaining = host.inputs.filter((input) => input.widgetId)
    expect(remaining).toEqual([])
    expect(host.isInputHidden('first')).toBe(false)
  })

  it('restores a hidden promotion with Show all without discarding its edit', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    subgraph.rootGraph.add(host)
    const source = new LGraphNode('Source')
    subgraph.add(source)
    const input = source.addInput('first', 'STRING')
    const widget = source.addWidget('text', 'first', 'default', () => {})
    input.widget = { name: widget.name }
    promoteValueWidgetViaSubgraphInput(host, source, widget)
    const promoted = promotedInputWidget(host.inputs[0])
    assert.exists(promoted)
    promoted.value = 'edited'
    host.hideInput('first')
    setCanvasSelection([host])
    renderEditor()

    const hidden = screen.getByTestId('subgraph-editor-node-hidden-section')
    await userEvent.click(within(hidden).getByText('Show all'))

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    expect(within(shown).getByText('first')).toBeInTheDocument()
    expect(promotedInputWidget(host.inputs[0])?.value).toBe('edited')
  })

  it('records Show all over several hidden rows as one undo step', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    subgraph.rootGraph.add(host)
    for (const name of ['first', 'second']) {
      const source = new LGraphNode(name)
      subgraph.add(source)
      const input = source.addInput(name, 'STRING')
      const widget = source.addWidget('text', name, '', () => {})
      input.widget = { name: widget.name }
      promoteValueWidgetViaSubgraphInput(host, source, widget)
      host.hideInput(name)
    }
    const undoSteps: boolean[][] = []
    let depth = 0
    vi.spyOn(useWorkflowStore(), 'activeWorkflow', 'get').mockReturnValue(
      fromPartial({
        changeTracker: fromPartial<ChangeTracker>({
          beforeChange: () => {
            depth++
          },
          afterChange: () => {
            if (--depth === 0)
              undoSteps.push([
                host.isInputHidden('first'),
                host.isInputHidden('second')
              ])
          }
        })
      })
    )
    setCanvasSelection([host])
    renderEditor()

    const hidden = screen.getByTestId('subgraph-editor-node-hidden-section')
    await userEvent.click(within(hidden).getByText('Show all'))

    expect(undoSteps).toEqual([[false, false]])
  })

  it('hides a promoted input by visibility only and shows it again from the Hidden on this node section', async () => {
    i18n.global.mergeLocaleMessage('en', {
      rightSidePanel: { hideInput: 'Hide input', showInput: 'Show input' }
    })
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const sourceNode = new LGraphNode('SourceNode')
    subgraph.add(sourceNode)

    const sourceInput = sourceNode.addInput('first', 'STRING')
    const sourceWidget = sourceNode.addWidget('text', 'first', '', () => {})
    sourceInput.widget = { name: sourceWidget.name }
    promoteValueWidgetViaSubgraphInput(host, sourceNode, sourceWidget)
    setCanvasSelection([host])

    renderEditor()

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    await userEvent.click(
      within(shown).getByRole('button', { name: 'Hide input' })
    )
    await nextTick()

    const hidden = screen.getByTestId('subgraph-editor-node-hidden-section')
    expect(
      within(hidden).getByRole('button', { name: 'Show input' })
    ).toBeEnabled()
    expect(
      within(hidden)
        .getAllByTestId('subgraph-widget-label')
        .map((el) => el.textContent.trim())
    ).toEqual(['first'])
    const hostInput = host.inputs.at(0)
    if (!hostInput?.widgetId) throw new Error('Expected the input to remain')
    expect(host.isInputHidden(hostInput.name)).toBe(true)

    await userEvent.click(
      within(hidden).getByRole('button', { name: 'Show input' })
    )
    await nextTick()

    expect(host.isInputHidden(hostInput.name)).toBe(false)
    expect(
      within(screen.getByTestId('subgraph-editor-shown-section'))
        .getAllByTestId('subgraph-widget-label')
        .map((el) => el.textContent.trim())
    ).toEqual(['first'])
    expect(
      screen.queryByTestId('subgraph-editor-node-hidden-section')
    ).not.toBeInTheDocument()
  })

  function hostWithHiddenAndCandidate() {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    subgraph.rootGraph.add(host)
    const promotedNode = new LGraphNode('PromotedNode')
    const candidateNode = new LGraphNode('CandidateNode')
    subgraph.add(promotedNode)
    subgraph.add(candidateNode)
    const promotedInput = promotedNode.addInput('first', 'STRING')
    const promotedWidget = promotedNode.addWidget('text', 'first', '', () => {})
    promotedInput.widget = { name: promotedWidget.name }
    const candidateInput = candidateNode.addInput('second', 'STRING')
    const candidateWidget = candidateNode.addWidget(
      'text',
      'second',
      '',
      () => {}
    )
    candidateInput.widget = { name: candidateWidget.name }
    promoteValueWidgetViaSubgraphInput(host, promotedNode, promotedWidget)
    host.hideInput('first')
    setCanvasSelection([host])
    return host
  }

  function sectionLabels(testId: string) {
    return within(screen.getByTestId(testId))
      .getAllByTestId('subgraph-widget-label')
      .map((el) => el.textContent.trim())
  }

  it('lists inputs hidden on this node apart from inputs not exposed', () => {
    hostWithHiddenAndCandidate()
    renderEditor()

    expect(sectionLabels('subgraph-editor-node-hidden-section')).toEqual([
      'first'
    ])
    expect(sectionLabels('subgraph-editor-not-exposed-section')).toEqual([
      'second'
    ])
  })

  it('follows a Hide and Show made outside the editor', async () => {
    const host = hostWithHiddenAndCandidate()
    host.showInput('first')
    renderEditor()
    expect(sectionLabels('subgraph-editor-shown-section')).toEqual(['first'])

    host.hideInput('first')

    expect(
      await screen.findByTestId('subgraph-editor-node-hidden-section')
    ).toBeInTheDocument()
    expect(sectionLabels('subgraph-editor-node-hidden-section')).toEqual([
      'first'
    ])

    host.showInput('first')

    await waitFor(() =>
      expect(
        screen.queryByTestId('subgraph-editor-node-hidden-section')
      ).not.toBeInTheDocument()
    )
    expect(sectionLabels('subgraph-editor-shown-section')).toEqual(['first'])
  })

  it('"Show all" under Hidden on this node only shows hidden inputs', async () => {
    const host = hostWithHiddenAndCandidate()
    renderEditor()

    await userEvent.click(
      within(
        screen.getByTestId('subgraph-editor-node-hidden-section')
      ).getByText('Show all')
    )

    expect(host.isInputHidden('first')).toBe(false)
    expect(host.inputs.filter((input) => input.widgetId)).toHaveLength(1)
  })

  it('"Expose all" promotes inputs not exposed and leaves a Hide alone', async () => {
    const host = hostWithHiddenAndCandidate()
    renderEditor()

    await userEvent.click(
      within(
        screen.getByTestId('subgraph-editor-not-exposed-section')
      ).getByText('Expose all')
    )

    expect(host.inputs.filter((input) => input.widgetId)).toHaveLength(2)
    expect(host.isInputHidden('first')).toBe(true)
  })

  it('keeps "Remove all" when every promoted input on this node is hidden', async () => {
    const host = hostWithHiddenAndCandidate()
    renderEditor()

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    expect(
      within(shown).queryAllByTestId('subgraph-widget-label')
    ).toHaveLength(0)
    await userEvent.click(within(shown).getByText('Remove all'))

    expect(host.inputs.filter((input) => input.widgetId)).toHaveLength(0)
  })

  it('disables Hide input on a promoted row with an upstream cable', () => {
    i18n.global.mergeLocaleMessage('en', {
      rightSidePanel: { hideInput: 'Hide input', showInput: 'Show input' }
    })
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    subgraph.rootGraph.add(host)
    const sourceNode = new LGraphNode('SourceNode')
    subgraph.add(sourceNode)
    const sourceInput = sourceNode.addInput('first', 'STRING')
    const sourceWidget = sourceNode.addWidget('text', 'first', '', () => {})
    sourceInput.widget = { name: sourceWidget.name }
    promoteValueWidgetViaSubgraphInput(host, sourceNode, sourceWidget)
    const upstream = new LGraphNode('Upstream')
    upstream.addOutput('text', 'STRING')
    host.rootGraph.add(upstream)
    upstream.connect(0, host, 0)
    setCanvasSelection([host])

    renderEditor()

    expect(
      within(screen.getByTestId('subgraph-editor-shown-section')).getByRole(
        'button',
        { name: 'Hide input' }
      )
    ).toBeDisabled()
  })

  it('does not shrink a user-resized subgraph node merely by mounting the panel (FE-853)', () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph, { size: [640, 480] })
    const sourceNode = new LGraphNode('SourceNode')
    subgraph.add(sourceNode)
    const sourceInput = sourceNode.addInput('first', 'STRING')
    const sourceWidget = sourceNode.addWidget('text', 'first', '', () => {})
    sourceInput.widget = { name: sourceWidget.name }
    promoteValueWidgetViaSubgraphInput(host, sourceNode, sourceWidget)
    setCanvasSelection([host])

    renderEditor()

    expect(Array.from(host.size)).toEqual([640, 480])
  })

  it('does not shrink a user-resized subgraph node when promoting from the hidden section', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph, { size: [640, 480] })
    const sourceNode = new LGraphNode('SourceNode')
    subgraph.add(sourceNode)

    const sourceInput = sourceNode.addInput('first', 'STRING')
    const sourceWidget = sourceNode.addWidget('text', 'first', '', () => {})
    sourceInput.widget = { name: sourceWidget.name }
    setCanvasSelection([host])

    renderEditor()

    const hidden = screen.getByTestId('subgraph-editor-not-exposed-section')
    await userEvent.click(within(hidden).getByTestId('subgraph-widget-toggle'))
    await nextTick()

    expect(Array.from(host.size)).toEqual([640, 480])
  })

  it('removes the exposure when a preview row without a real source widget is demoted', async () => {
    const subgraph = createTestSubgraph()
    const host = createTestSubgraphNode(subgraph)
    const orphanedSourceNode = new LGraphNode('OrphanedNode', 'OrphanedNode')
    subgraph.add(orphanedSourceNode)

    const previewStore = usePreviewExposureStore()
    previewStore.addExposure(subgraph.rootGraph.id, String(host.id), {
      sourceNodeId: String(orphanedSourceNode.id),
      sourcePreviewName: '$$canvas-image-preview'
    })

    setCanvasSelection([host])

    renderEditor()

    expect(
      previewStore.getExposures(subgraph.rootGraph.id, String(host.id))
    ).toHaveLength(1)

    const shown = screen.getByTestId('subgraph-editor-shown-section')
    const toggleButton = within(shown).getByTestId('subgraph-widget-toggle')
    await userEvent.click(toggleButton)

    expect(
      previewStore.getExposures(subgraph.rootGraph.id, String(host.id))
    ).toHaveLength(0)
  })
})
