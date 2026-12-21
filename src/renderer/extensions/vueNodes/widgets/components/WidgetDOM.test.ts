import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { app } from '@/scripts/app'

vi.mock(import('@/scripts/app'))

const resolveMock = vi.hoisted(() => vi.fn())
vi.mock(
  import('@/renderer/extensions/vueNodes/widgets/utils/resolvePromotedWidget'),
  () => ({
    resolveWidgetFromHostNode: resolveMock,
  }),
)

const isDOMWidgetMock = vi.hoisted(() => vi.fn(() => true))
vi.mock<unknown>(import('@/scripts/domWidget'), () => ({
  isDOMWidget: isDOMWidgetMock,
}))

import { toNodeId } from '@comfyorg/graph-model/nodeId'

import WidgetDOM from './WidgetDOM.vue'
import { registerTestWidget } from './widgetTestUtils'

beforeEach(() => {
  useCanvasStore().currentGraph = app.rootGraph
})

function addRootNode(): LGraphNode {
  const node = new LGraphNode('test')
  app.rootGraph.add(node)
  return node
}

function resolveDomWidgetOn(host: LGraphNode, element: HTMLElement) {
  resolveMock.mockImplementation((node) =>
    node === host ? { node, widget: { element, name: 'dom' } } : undefined,
  )
}

const POINTER_TYPES = ['pointerdown', 'pointermove', 'pointerup']

function typesLeavingWidget(hosted: HTMLElement) {
  const reachedDocument: string[] = []
  const listening = new AbortController()
  onTestFinished(() => listening.abort())
  for (const type of POINTER_TYPES)
    document.addEventListener(type, () => reachedDocument.push(type), listening)
  for (const type of POINTER_TYPES)
    hosted.dispatchEvent(new PointerEvent(type, { bubbles: true }))
  return reachedDocument
}

describe('WidgetDOM', () => {
  beforeEach(() => {
    isDOMWidgetMock.mockReturnValue(true)
  })

  function mountWithWidget(domElement: HTMLElement) {
    const host = addRootNode()
    resolveDomWidgetOn(host, domElement)
    return render(WidgetDOM, {
      props: {
        widgetId: registerTestWidget({
          value: undefined,
          name: 'dom',
          type: 'dom',
        }),
        nodeId: host.id,
      },
    })
  }

  it('mounts the resolved DOM widget element inside the container', () => {
    const hosted = document.createElement('div')
    hosted.setAttribute('data-testid', 'hosted-dom')
    hosted.textContent = 'hosted content'

    const { container } = mountWithWidget(hosted)

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('[data-testid="hosted-dom"]')).toBe(hosted)
  })

  it('renders an empty container when no host node is found', () => {
    resolveDomWidgetOn(addRootNode(), document.createElement('div'))

    const { container } = render(WidgetDOM, {
      props: {
        widgetId: registerTestWidget({
          value: undefined,
          name: 'dom',
          type: 'dom',
        }),
        nodeId: toNodeId('missing'),
      },
    })

    // oxlint-disable-next-line testing-library/no-node-access
    const root = container.firstElementChild as HTMLElement
    expect(root).toBeInTheDocument()
    // oxlint-disable-next-line testing-library/no-node-access
    expect(root.children).toHaveLength(0)
  })

  it('skips mounting when the resolved widget is not a DOM widget', () => {
    const hosted = document.createElement('div')
    hosted.setAttribute('data-testid', 'hosted-dom')

    const host = addRootNode()
    resolveDomWidgetOn(host, hosted)
    isDOMWidgetMock.mockReturnValue(false)

    const { container } = render(WidgetDOM, {
      props: {
        widgetId: registerTestWidget({
          value: undefined,
          name: 'dom',
          type: 'dom',
        }),
        nodeId: host.id,
      },
    })

    // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
    expect(container.querySelector('[data-testid="hosted-dom"]')).toBeNull()
  })

  it('mounts the DOM widget of a root graph owner while the canvas shows a subgraph', () => {
    const owner = addRootNode()
    useCanvasStore().currentGraph = createTestSubgraph({
      rootGraph: app.rootGraph,
    })
    const owned = document.createElement('div')
    owned.setAttribute('data-testid', 'owned-dom')
    resolveDomWidgetOn(owner, owned)

    render(WidgetDOM, {
      props: {
        widgetId: registerTestWidget({
          value: undefined,
          name: 'dom',
          type: 'dom',
        }),
        nodeId: owner.id,
      },
    })

    expect(screen.getByTestId('owned-dom')).toBe(owned)
  })

  it('renders a visible root element for pointer-event capture', () => {
    const { container } = mountWithWidget(document.createElement('span'))
    // oxlint-disable-next-line testing-library/no-node-access
    const root = container.firstElementChild as HTMLElement
    expect(root).toBeVisible()
  })

  it.for([
    { widget: 'with', onPointerDown: () => true, escaped: POINTER_TYPES },
    { widget: 'without', onPointerDown: undefined, escaped: [] },
  ])(
    'pointer events out of a widget $widget onPointerDown: $escaped',
    ({ onPointerDown, escaped }) => {
      const hosted = document.createElement('div')
      mountWithWidget(hosted)
      resolveMock.mockImplementation((node) => ({
        node,
        widget: { element: hosted, name: 'dom', onPointerDown },
      }))

      expect(typesLeavingWidget(hosted)).toEqual(escaped)
    },
  )
})
