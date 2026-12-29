import Tooltip from '@comfyorg/design-system/tooltip/Tooltip'
import TooltipContent from '@comfyorg/design-system/tooltip/TooltipContent'
import TooltipTrigger from '@comfyorg/design-system/tooltip/TooltipTrigger'
import type { Settings } from '@comfyorg/settings-core/types'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, markRaw, nextTick } from 'vue'

import { runCanvasFramePhase } from '@/lib/litegraph/src/canvas/canvasFrame'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'

import TransformPane from './TransformPane.vue'

const NodeTooltip = defineComponent({
  components: { Tooltip, TooltipContent, TooltipTrigger },
  props: { label: { type: String, required: true } },
  template: `
    <Tooltip>
      <TooltipTrigger as-child><button>{{ label }}</button></TooltipTrigger>
      <TooltipContent>{{ label }} tooltip</TooltipContent>
    </Tooltip>
  `,
})

describe('TransformPane', () => {
  it('has ph-no-capture class to exclude from PostHog session recording', () => {
    render(TransformPane)
    expect(screen.getByTestId('transform-pane').classList).toContain(
      'ph-no-capture',
    )
  })

  it.for<{ gesture: string; pan: number; moving: boolean }>([
    { gesture: 'moves the camera', pan: 40, moving: true },
    { gesture: 'leaves the camera still', pan: 0, moving: false },
  ])(
    'hints a transform until a drag that $gesture settles: $moving',
    async ({ pan, moving }) => {
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      const element = document.createElement('canvas')
      document.body.append(element)
      const canvas = markRaw(
        fromPartial<LGraphCanvas>({
          canvas: element,
          ds: { offset: [0, 0], scale: 1 },
        }),
      )
      render(TransformPane, { props: { canvas } })
      await nextTick()
      const pane = screen.getByTestId('transform-pane')

      await user.pointer([
        { keys: '[MouseLeft>]', target: element },
        { target: element, coords: { x: 9, y: 9 } },
      ])
      canvas.ds.offset[0] += pan
      runCanvasFramePhase(canvas, 'present')
      await nextTick()
      expect(pane.classList.contains('will-change-transform')).toBe(moving)

      await vi.advanceTimersByTimeAsync(256)
      expect(pane).not.toHaveClass('will-change-transform')
    },
  )

  it('waits the node tooltip delay before every node tooltip', async () => {
    vi.useFakeTimers()
    vi.spyOn(useSettingStore(), 'get').mockImplementation(
      <K extends keyof Settings>(key: K): Settings[K] =>
        (key === 'LiteGraph.Node.TooltipDelay'
          ? 1000
          : undefined) as Settings[K],
    )
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    render(TransformPane, {
      slots: {
        default: () => [
          h(NodeTooltip, { label: 'Title' }),
          h(NodeTooltip, { label: 'Slot' }),
        ],
      },
    })

    await user.hover(screen.getByRole('button', { name: 'Title' }))
    await vi.advanceTimersByTimeAsync(900)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(100)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Title tooltip')

    await user.keyboard('{Escape}')
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    await user.hover(screen.getByRole('button', { name: 'Slot' }))
    await vi.advanceTimersByTimeAsync(900)
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument()
    await vi.advanceTimersByTimeAsync(100)
    expect(screen.getByRole('tooltip')).toHaveTextContent('Slot tooltip')
  })
})
