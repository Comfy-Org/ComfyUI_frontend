import { LinkRenderType } from '@comfyorg/graph-model/globalEnums'
import {
  createMockCanvas,
  createTestDragAndScale,
} from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { createTestNode } from '@comfyorg/litegraph/__fixtures__/nodeHelpers'
import { setLinkPolyline } from '@comfyorg/litegraph/canvas/linkPolylines'
import {
  getSelectedLinkIds,
  selectLinksInMarquee,
  selectSlotLinks,
} from '@comfyorg/litegraph/canvas/linkSelection'
import type { DragAndScale } from '@comfyorg/litegraph/DragAndScale'
import { LGraph } from '@comfyorg/litegraph/LGraph'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import log from 'loglevel'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import LinkDestinationButton from '@/components/graph/selectionToolbox/LinkDestinationButton.vue'
import enMain from '@/locales/en/main.json' with { type: 'json' }
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMain },
})

function createWorkflow(
  ds: Pick<DragAndScale, 'getViewportSize' | 'fitToBounds' | 'scale'> = {
    getViewportSize: () => [800, 600],
    fitToBounds: vi.fn(),
    scale: 1,
  },
) {
  const graph = new LGraph()
  const source = createTestNode(graph, [], ['number'], 'Load Checkpoint')
  const targets = ['Positive', 'Negative'].map((title, index) => {
    const target = createTestNode(graph, ['number'], [], title)
    target.pos = [400, index * 200]
    target.updateArea()
    return target
  })
  for (const target of targets) source.connect(0, target, 0)
  const canvas = createMockCanvas({ graph, ds, animateToBounds: vi.fn() })
  useCanvasStore().canvas = canvas
  return { graph, source, targets, canvas }
}

function clickSocket(
  graph: LGraph,
  node: LGraphNode,
  type: 'input' | 'output',
) {
  selectSlotLinks(
    { graph, links_render_mode: LinkRenderType.SPLINE_LINK, deselectAll() {} },
    node,
    type,
    0,
    { x: 0, y: 0 },
  )
}

function renderButton() {
  const user = userEvent.setup()
  render(LinkDestinationButton, { global: { plugins: [i18n] } })
  return { user }
}

describe('LinkDestinationButton', () => {
  it.for([
    { name: 'type', type: 'Example', expected: 'Go to Example' },
    { name: 'id', type: '', expected: undefined },
  ])('names a node without a title by its $name', ({ type, expected }) => {
    const { graph, source, targets } = createWorkflow()
    source.title = ''
    source.type = type
    clickSocket(graph, targets[0], 'input')

    renderButton()

    expect(
      screen.getByRole('button', {
        name: expected ?? `Go to #${source.id}`,
      }),
    ).toBeInTheDocument()
  })

  it('moves the view to the source, then offers every node its output leads to', async () => {
    const { graph, source, targets, canvas } = createWorkflow()
    clickSocket(graph, targets[0], 'input')
    const { user } = renderButton()

    await user.click(
      screen.getByRole('button', { name: 'Go to Load Checkpoint' }),
    )

    expect(canvas.animateToBounds).toHaveBeenCalledWith(source.boundingRect, {
      zoom: 0,
      viewport: [0, 0, 800, 600],
    })
    expect(canvas.ds.fitToBounds).not.toHaveBeenCalled()
    const menuButton = await screen.findByRole('button', {
      name: 'Go to a linked node',
    })
    await waitFor(() => expect(menuButton).toHaveFocus())
  })

  it('leaves a debug trace when the destination goes away as it is clicked', () => {
    const debug = vi.spyOn(log.getLogger('LinkDestinationNavigation'), 'debug')
    const { graph, source, targets, canvas } = createWorkflow()
    clickSocket(graph, targets[0], 'input')
    renderButton()
    const goTo = screen.getByRole('button', { name: 'Go to Load Checkpoint' })

    graph.removeLink(getSelectedLinkIds(graph)[0])
    goTo.click()

    expect(debug).toHaveBeenCalledWith(expect.any(String), source.id)
    expect(canvas.animateToBounds).not.toHaveBeenCalled()
  })

  it('lets the user choose a destination after linked nodes move', async () => {
    const { graph, source, targets, canvas } = createWorkflow()
    clickSocket(graph, source, 'output')
    const { user } = renderButton()
    targets[1].pos = [400, -200]

    await user.click(
      screen.getByRole('button', { name: 'Go to a linked node' }),
    )
    const items = await screen.findAllByRole('menuitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveAccessibleName(`Negative #${targets[1].id}`)
    expect(items[1]).toHaveAccessibleName(`Positive #${targets[0].id}`)
    await user.click(items[0])

    expect(canvas.animateToBounds).toHaveBeenCalledWith(
      targets[1].boundingRect,
      expect.anything(),
    )
    const backButton = await screen.findByRole('button', {
      name: 'Go to Load Checkpoint',
    })
    await waitFor(() => expect(backButton).toHaveFocus())
  })

  it.for([
    {
      name: 'too tall to leave room for the menu',
      width: 300,
      height: 520,
      scale: 1,
    },
    {
      name: 'too tall at the current zoom',
      width: 300,
      height: 300,
      scale: 1.7,
    },
    {
      name: 'too wide at the current zoom',
      width: 900,
      height: 100,
      scale: 1.2,
    },
  ])(
    'centres the landing socket when the node is $name',
    async ({ width, height, scale }) => {
      const ds = createTestDragAndScale()
      ds.scale = scale
      const { graph, source, targets, canvas } = createWorkflow(ds)
      source.size = [width, height]
      source.updateArea()
      clickSocket(graph, targets[0], 'input')
      const { user } = renderButton()

      await user.click(
        screen.getByRole('button', { name: 'Go to Load Checkpoint' }),
      )

      const [x, y] = source.getOutputPos(0)
      expect(canvas.animateToBounds).toHaveBeenCalledWith(
        [x, y, 0, 0],
        expect.anything(),
      )
    },
  )

  it('centres the source in the uncovered canvas at the current zoom in one step when animations are turned off', async () => {
    const sidePanel = document.createElement('div')
    sidePanel.id = 'last-side-panel'
    sidePanel.getBoundingClientRect = () => new DOMRect(500, 0, 500, 600)
    document.body.append(sidePanel)
    onTestFinished(() => sidePanel.remove())
    const ds = createTestDragAndScale(1000, 600)
    ds.scale = 1.7
    ds.offset = [13, 29]
    const { graph, source, targets, canvas } = createWorkflow(ds)
    useSettingStore().settingValues['Comfy.Appearance.DisableAnimations'] = true
    clickSocket(graph, targets[0], 'input')
    const { user } = renderButton()

    await user.click(
      screen.getByRole('button', { name: 'Go to Load Checkpoint' }),
    )

    const [x, y, width, height] = source.boundingRect
    const [centerX, centerY] = ds.convertOffsetToCanvas([
      x + width / 2,
      y + height / 2,
    ])
    expect(ds.scale).toBe(1.7)
    expect(centerX).toBeCloseTo(250)
    expect(centerY).toBeCloseTo(300)
    expect(canvas.animateToBounds).not.toHaveBeenCalled()
    expect(canvas.setDirty).toHaveBeenCalledWith(true, true)
  })

  it('centres the source immediately when the OS asks for reduced motion', async () => {
    const matchMedia = window.matchMedia.bind(window)
    vi.stubGlobal(
      'matchMedia',
      vi.fn<typeof window.matchMedia>((query) => {
        const result = matchMedia(query)
        vi.spyOn(result, 'matches', 'get').mockReturnValue(
          query === '(prefers-reduced-motion: reduce)',
        )
        return result
      }),
    )
    const ds = createTestDragAndScale()
    ds.offset = [13, 29]
    const { graph, source, targets, canvas } = createWorkflow(ds)
    useSettingStore().settingValues['Comfy.Appearance.DisableAnimations'] =
      false
    clickSocket(graph, targets[0], 'input')
    const { user } = renderButton()

    await user.click(
      screen.getByRole('button', { name: 'Go to Load Checkpoint' }),
    )

    const [x, y, width, height] = source.boundingRect
    const [centerX, centerY] = ds.convertOffsetToCanvas([
      x + width / 2,
      y + height / 2,
    ])
    expect(centerX).toBeCloseTo(400)
    expect(centerY).toBeCloseTo(300)
    expect(canvas.animateToBounds).not.toHaveBeenCalled()
  })

  it('offers no go-to action for a marquee selection', () => {
    const { graph } = createWorkflow()
    const [link] = [...graph.links.values()]
    setLinkPolyline(link, () => [
      { x: 0, y: 10 },
      { x: 100, y: 10 },
    ])
    selectLinksInMarquee({ graph, renderedPaths: [link] }, [40, 0, 20, 40], 50)

    renderButton()

    expect(getSelectedLinkIds(graph)).toEqual([link.id])
    expect(screen.queryByRole('button')).toBeNull()
  })
})
