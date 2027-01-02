import { describe, expect, it } from 'vitest'

import { isOverflowingMatch } from './chatHistoryRowOverflow'

function mockRect(left: number, right: number): DOMRect {
  return {
    x: left,
    y: 0,
    left,
    right,
    top: 0,
    bottom: 16,
    width: right - left,
    height: 16,
    toJSON: () => ({}),
  }
}

function truncatedSpan({
  scrollWidth,
  clientWidth,
  containerRight,
  markRights,
  fontSize = '12px',
}: {
  scrollWidth: number
  clientWidth: number
  containerRight: number
  markRights: number[]
  fontSize?: string
}): HTMLElement {
  const span = document.createElement('span')
  span.style.fontSize = fontSize
  Object.defineProperty(span, 'scrollWidth', { value: scrollWidth })
  Object.defineProperty(span, 'clientWidth', { value: clientWidth })
  span.getBoundingClientRect = () => mockRect(0, containerRight)

  for (const right of markRights) {
    const mark = document.createElement('mark')
    mark.getBoundingClientRect = () => mockRect(Math.max(0, right - 24), right)
    span.appendChild(mark)
  }
  return span
}

describe('isOverflowingMatch', () => {
  it('returns false when the element does not overflow', () => {
    const span = truncatedSpan({
      scrollWidth: 100,
      clientWidth: 100,
      containerRight: 100,
      markRights: [96],
    })
    expect(isOverflowingMatch(span)).toBe(false)
  })

  it('returns false when a match is visibly left of the trailing ellipsis zone', () => {
    const span = truncatedSpan({
      scrollWidth: 240,
      clientWidth: 160,
      containerRight: 160,
      markRights: [48],
    })
    expect(isOverflowingMatch(span)).toBe(false)
  })

  it('returns true when every match extends past the container right edge', () => {
    const span = truncatedSpan({
      scrollWidth: 240,
      clientWidth: 160,
      containerRight: 160,
      markRights: [210],
    })
    expect(isOverflowingMatch(span)).toBe(true)
  })

  it('returns true when every match falls inside the trailing ellipsis zone', () => {
    const span = truncatedSpan({
      scrollWidth: 106,
      clientWidth: 104,
      containerRight: 104,
      markRights: [96],
      fontSize: '12px',
    })
    expect(isOverflowingMatch(span)).toBe(true)
  })

  it('falls back to scrollWidth > clientWidth when layout boxes have zero width', () => {
    const span = truncatedSpan({
      scrollWidth: 160,
      clientWidth: 48,
      containerRight: 0,
      markRights: [0],
    })
    expect(isOverflowingMatch(span)).toBe(true)
  })
})
