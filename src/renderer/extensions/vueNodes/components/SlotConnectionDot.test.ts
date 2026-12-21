import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { slotId } from '@comfyorg/graph-model/slotId'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import type { INodeSlot } from '@/lib/litegraph/src/litegraph'

import SlotConnectionDot from './SlotConnectionDot.vue'

const defaultSlot: INodeSlot = {
  name: 'output',
  type: 'IMAGE',
  boundingRect: [0, 0, 0, 0],
}

function renderDot(slotData?: INodeSlot) {
  return render(SlotConnectionDot, {
    props: { slotData },
  })
}

describe('SlotConnectionDot', () => {
  it('renders circle shape by default', () => {
    renderDot(defaultSlot)

    const dot = screen.getByTestId('slot-dot')
    expect(dot).toHaveClass('rounded-full')
    expect(dot.tagName).toBe('DIV')
  })

  it('renders rounded square for GRID shape', () => {
    renderDot({
      ...defaultSlot,
      shape: RenderShape.GRID,
    })

    const dot = screen.getByTestId('slot-dot')
    expect(dot).toHaveClass('rounded-[1px]')
    expect(dot).not.toHaveClass('rounded-full')
    expect(dot.tagName).toBe('DIV')
  })

  it('identifies the visual dot as the measured slot element', () => {
    const slotKey = slotId(toNodeId('node-with-hyphen'), 'input', 2)
    render(SlotConnectionDot, {
      props: { slotData: defaultSlot, slotKey },
    })

    expect(screen.getByTestId('slot-dot')).toHaveAttribute(
      'data-slot-key',
      slotKey,
    )
  })

  it('draws a CIRCLE as the plain dot, as the canvas does', () => {
    renderDot({ ...defaultSlot, type: '*', shape: RenderShape.CIRCLE })

    expect(screen.getByTestId('slot-dot').tagName).toBe('DIV')
  })

  it('draws an ARROW as a right-pointing triangle, in the ink color when its type has none', () => {
    renderDot({ ...defaultSlot, type: '*', shape: RenderShape.ARROW })

    const arrow = screen.getByTestId('slot-arrow')
    expect(arrow).toHaveAttribute('points', '0,0 100,50 0,100')
    expect(arrow).toHaveAttribute('fill', 'var(--color-ink-100)')
  })

  function paintedFills() {
    const dot = screen.getByTestId('slot-dot')
    if (dot instanceof HTMLElement) return [dot.style.backgroundColor]
    return screen
      .getAllByTestId(/^slot-(fill|slice|arrow)$/)
      .map((part) => part.getAttribute('fill'))
  }

  const typeColor = (type: string) =>
    expect.stringContaining(`--color-datatype-${type}`)

  it.for<{
    case: string
    slotData: Partial<INodeSlot>
    connected?: boolean
    hasError?: boolean
    fills: unknown[]
  }>([
    {
      case: 'a connected slot paints its color_on',
      slotData: { color_on: '#f00' },
      connected: true,
      fills: ['#f00'],
    },
    {
      case: 'a disconnected slot paints its color_off',
      slotData: { color_off: '#0f0' },
      fills: ['#0f0'],
    },
    {
      case: 'a slot with no color for its state keeps the type color',
      slotData: { color_off: '#0f0' },
      connected: true,
      fills: [typeColor('IMAGE')],
    },
    {
      case: 'an error paints over the slot color',
      slotData: { color_on: '#f00' },
      connected: true,
      hasError: true,
      fills: ['var(--destructive)'],
    },
    {
      case: 'a multi-type circle keeps one slice per type',
      slotData: { type: 'IMAGE,MASK', color_on: '#f00' },
      connected: true,
      fills: [typeColor('IMAGE'), typeColor('MASK')],
    },
    {
      case: 'a multi-type BOX paints its color_on',
      slotData: {
        type: 'IMAGE,MASK',
        shape: RenderShape.BOX,
        color_on: '#f00',
      },
      connected: true,
      fills: ['#f00'],
    },
    {
      case: 'a multi-type ARROW paints its color_on',
      slotData: {
        type: 'IMAGE,MASK',
        shape: RenderShape.ARROW,
        color_on: '#f00',
      },
      connected: true,
      fills: ['#f00'],
    },
    {
      case: 'a multi-type GRID paints its color_on',
      slotData: {
        type: 'IMAGE,MASK',
        shape: RenderShape.GRID,
        color_on: '#f00',
      },
      connected: true,
      fills: ['#f00'],
    },
  ])(
    '$case, as the canvas does',
    ({ slotData, connected, hasError, fills }) => {
      render(SlotConnectionDot, {
        props: {
          slotData: { ...defaultSlot, ...slotData },
          connected,
          hasError,
        },
      })

      expect(paintedFills()).toEqual(fills)
    },
  )
})
