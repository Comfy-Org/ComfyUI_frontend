import type { CanvasEventDetail } from '@comfyorg/graph-model/events'
import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toGroupId } from '@comfyorg/graph-model/groupId'
import { useSelectionStore } from '@comfyorg/graph-state/selection/selectionStore'
import {
  createMockCanvasRenderingContext2D,
  createTestCanvas,
} from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import type { Positionable } from '@comfyorg/litegraph/litegraph'
import {
  LGraph,
  LGraphCanvas,
  LGraphGroup,
} from '@comfyorg/litegraph/litegraph'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import ColorPickerButton from '@/components/graph/selectionToolbox/ColorPickerButton.vue'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { setCanvasSelection } from '@/utils/__tests__/canvasSelectionTestUtils'

function createMockPositionable(): Positionable {
  return fromPartial<Positionable>({ id: toGroupId(1), pos: [0, 0] })
}

vi.mock(import('@/scripts/app'))

describe('ColorPickerButton', () => {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: {
      en: {
        g: { color: 'Color' },
        color: {
          noColor: 'No Color',
          red: 'Red',
          green: 'Green',
          blue: 'Blue',
        },
      },
    },
  })

  function renderComponent() {
    const user = userEvent.setup()

    render(ColorPickerButton, {
      global: {
        plugins: [i18n],
      },
    })

    return { user }
  }

  it('should render when nodes are selected', () => {
    setCanvasSelection([createMockPositionable()])
    renderComponent()
    expect(screen.getByRole('button', { name: 'Color' })).toBeInTheDocument()
  })

  it('should toggle color picker visibility on button click', async () => {
    setCanvasSelection([createMockPositionable()])
    const { user } = renderComponent()
    const button = screen.getByRole('button', { name: 'Color' })

    expect(screen.queryByTestId('noColor')).not.toBeInTheDocument()

    await user.click(button)
    expect(screen.getByTestId('noColor')).toBeInTheDocument()
    expect(screen.getByTestId('red')).toBeInTheDocument()
    expect(screen.getByTestId('green')).toBeInTheDocument()
    expect(screen.getByTestId('blue')).toBeInTheDocument()

    await user.click(button)
    expect(screen.queryByTestId('noColor')).not.toBeInTheDocument()
  })

  it('shows a swatch name when the swatch gets keyboard focus', async () => {
    setCanvasSelection([createMockPositionable()])
    const { user } = renderComponent()
    const pickerButton = screen.getByRole('button', { name: 'Color' })

    await user.click(pickerButton)
    await user.unhover(pickerButton)
    await user.tab()

    expect(screen.getByRole('button', { name: 'No Color' })).toHaveFocus()
    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      'No Color',
    )
  })

  it('names the selected group color in the picker tooltip', async () => {
    const group = new LGraphGroup()
    group.color = LGraphCanvas.node_colors.red.groupcolor
    setCanvasSelection([group])
    const { user } = renderComponent()

    await user.hover(screen.getByRole('button', { name: 'Color' }))

    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      'Red',
    )
  })

  it('clears the color when the active swatch is selected again', async () => {
    const group = new LGraphGroup()
    setCanvasSelection([group])
    const { user } = renderComponent()
    const pickerButton = screen.getByRole('button', { name: 'Color' })

    await user.click(pickerButton)
    await user.click(screen.getByRole('button', { name: 'Red' }))
    expect(group.color).toBe(LGraphCanvas.node_colors.red.groupcolor)

    await user.click(pickerButton)
    const redSwatch = screen.getByRole('button', { name: 'Red' })
    expect(redSwatch).toHaveAttribute('aria-pressed', 'true')
    await user.click(redSwatch)

    expect(group.color).toBeUndefined()
  })

  it.for([
    { subType: 'after-change', color: '#533' },
    { subType: 'before-change', color: '#335' },
  ] as const)(
    'shows $color after $subType without reselection',
    async ({ subType, color }) => {
      const graph = new LGraph()
      const group = new LGraphGroup()
      group.color = LGraphCanvas.node_colors.blue.groupcolor
      graph.add(group)
      const canvas = createTestCanvas(
        graph,
        createMockCanvasRenderingContext2D(),
      )
      document.body.append(canvas.canvas)
      onTestFinished(() => {
        canvas.unbindEvents()
        canvas.canvas.remove()
      })
      const store = useCanvasStore()
      store.canvas = canvas
      await nextTick()
      canvas.select(group)
      canvas.onSelectionChange = vi.fn()
      renderComponent()

      group.color = LGraphCanvas.node_colors.red.groupcolor
      document.dispatchEvent(
        new CustomEvent<CanvasEventDetail>('litegraph:canvas', {
          detail: { subType },
        }),
      )
      await nextTick()

      expect(screen.getByTestId('color-picker-current-color')).toHaveStyle({
        color,
      })
      expect({
        keys: useSelectionStore().selectedKeys(graphScopeOf(graph)),
        legacyItems: [...canvas.selectedItems],
        vueItems: store.selectedItems,
        selected: group.selected,
      }).toEqual({
        keys: [`group:${group.id}`],
        legacyItems: [group],
        vueItems: [group],
        selected: true,
      })
      expect(canvas.onSelectionChange).not.toHaveBeenCalled()
    },
  )
})
