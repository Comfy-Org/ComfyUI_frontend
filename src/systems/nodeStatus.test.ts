import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import {
  NODE_STATUS_TEXT_LIMIT,
  NODE_STATUS_TOOLTIP_LIMIT,
  nodeStatusProgress,
  nodeStatuses,
  setNodeProgress,
  setNodeStatus
} from './nodeStatus'

describe('node statuses', () => {
  it('shows about 24 characters on the badge and up to 200 in the tooltip', () => {
    expect([NODE_STATUS_TEXT_LIMIT, NODE_STATUS_TOOLTIP_LIMIT]).toEqual([
      24, 200
    ])
  })

  it('shows a text that fits whole, with no tooltip', () => {
    const node = new LGraphNode('Node')
    const fits = 'x'.repeat(NODE_STATUS_TEXT_LIMIT)

    setNodeStatus(node, 'pack', { level: 'info', text: fits })

    expect(nodeStatuses(node)).toEqual([
      { owner: 'pack', level: 'info', text: fits, tooltip: undefined }
    ])
  })

  it('cuts a longer text with an ellipsis, and gives it whole in the tooltip up to its limit', () => {
    const node = new LGraphNode('Node')
    const long = 'y'.repeat(NODE_STATUS_TOOLTIP_LIMIT + 50)

    setNodeStatus(node, 'pack', { level: 'warning', text: long })
    const [status] = nodeStatuses(node)

    expect(Array.from(status.text)).toHaveLength(NODE_STATUS_TEXT_LIMIT)
    expect(status.text.endsWith('…')).toBe(true)
    expect(Array.from(status.tooltip ?? '')).toHaveLength(
      NODE_STATUS_TOOLTIP_LIMIT
    )
  })

  it('counts characters, so a cut never splits one', () => {
    const node = new LGraphNode('Node')

    setNodeStatus(node, 'pack', { level: 'info', text: '😀'.repeat(30) })

    expect(nodeStatuses(node)[0].text).toBe(`${'😀'.repeat(23)}…`)
  })

  it('keeps one status per owner, in the order owners first set one, and clears with null', () => {
    const node = new LGraphNode('Node')
    const redraw = vi.spyOn(node, 'setDirtyCanvas')

    setNodeStatus(node, 'a', { level: 'info', text: 'first' })
    setNodeStatus(node, 'b', { level: 'error', text: 'other' })
    setNodeStatus(node, 'a', { level: 'warning', text: 'again' })
    expect(nodeStatuses(node).map(({ owner, text }) => [owner, text])).toEqual([
      ['a', 'again'],
      ['b', 'other']
    ])

    setNodeStatus(node, 'a', null)
    setNodeStatus(node, 'c', null)

    expect(nodeStatuses(node).map(({ owner }) => owner)).toEqual(['b'])
    expect(redraw).toHaveBeenCalledTimes(4)
  })

  it('shows the latest owner’s progress, and the one before when that is cleared', () => {
    const node = new LGraphNode('Node')

    setNodeProgress(node, 'a', 0.25)
    setNodeProgress(node, 'b', 0.5)
    expect(nodeStatusProgress(node)).toBe(0.5)

    setNodeProgress(node, 'b', null)
    expect(nodeStatusProgress(node)).toBe(0.25)

    setNodeProgress(node, 'a', null)
    expect(nodeStatusProgress(node)).toBeUndefined()
  })
})
