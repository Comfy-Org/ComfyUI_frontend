import { describe, expect, it } from 'vitest'

import { render, screen } from '@testing-library/vue'

import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { slotId } from '@comfyorg/graph-model/slotId'

import SlotConnectionDot from './SlotConnectionDot.vue'

const defaultSlot: INodeSlot = {
  name: 'output',
  type: 'IMAGE',
  boundingRect: [0, 0, 0, 0]
}

function renderDot({
  slotData,
  connected = false
}: {
  slotData?: INodeSlot
  connected?: boolean
}) {
  return render(SlotConnectionDot, {
    props: { slotData, connected }
  })
}

describe('SlotConnectionDot', () => {
  it('renders circle shape by default', () => {
    renderDot({ slotData: defaultSlot })

    const dot = screen.getByTestId('slot-dot')
    expect(dot).toHaveClass('rounded-full')
    expect(dot.tagName).toBe('DIV')
  })

  it('renders rounded square for GRID shape', () => {
    renderDot({ slotData: { ...defaultSlot, shape: RenderShape.GRID } })

    const dot = screen.getByTestId('slot-dot')
    expect(dot).toHaveClass('rounded-[1px]')
    expect(dot).not.toHaveClass('rounded-full')
    expect(dot.tagName).toBe('DIV')
  })

  it('identifies the visual dot as the measured slot element', () => {
    const slotKey = slotId(toNodeId('node-with-hyphen'), 'input', 2)
    render(SlotConnectionDot, {
      props: { slotData: defaultSlot, slotKey }
    })

    expect(screen.getByTestId('slot-dot')).toHaveAttribute(
      'data-slot-key',
      slotKey
    )
  })

  it('draws a right-pointing triangle in the slot color for ARROW, as the canvas does', () => {
    renderDot({
      slotData: { ...defaultSlot, shape: RenderShape.ARROW, color_on: '#f00' },
      connected: true
    })

    const arrow = screen.getByTestId('slot-arrow')
    expect(arrow).toHaveAttribute('points', '0,0 100,50 0,100')
    expect(arrow).toHaveAttribute('fill', '#f00')
  })

  it('keeps the type color when the slot sets no color for its state', () => {
    renderDot({ slotData: { ...defaultSlot, color_on: '#f00' } })

    expect(screen.getByTestId('slot-dot')).toHaveAttribute(
      'style',
      expect.stringContaining('--color-datatype-IMAGE')
    )
  })

  it('gives hasError precedence over the slot color', () => {
    render(SlotConnectionDot, {
      props: {
        slotData: { ...defaultSlot, color_on: '#f00' },
        connected: true,
        hasError: true
      }
    })

    expect(screen.getByTestId('slot-dot')).toHaveAttribute(
      'style',
      'background-color: var(--destructive);'
    )
  })

  it('keeps one slice per type for a multi-type dot, as the canvas does', () => {
    renderDot({
      slotData: { ...defaultSlot, type: 'IMAGE,MASK', color_on: '#f00' },
      connected: true
    })

    expect(
      screen
        .getAllByTestId('slot-slice')
        .map((slice) => slice.getAttribute('fill'))
    ).toEqual([
      expect.stringContaining('--color-datatype-IMAGE'),
      expect.stringContaining('--color-datatype-MASK')
    ])
  })
})
