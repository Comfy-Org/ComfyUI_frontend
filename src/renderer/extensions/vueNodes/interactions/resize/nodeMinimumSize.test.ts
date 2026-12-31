import { describe, expect, it } from 'vitest'

import { MIN_NODE_WIDTH } from '@/renderer/core/layout/transform/graphRenderTransform'

import { measureNodeMinimum } from './nodeMinimumSize'

function nodeElement(contentHeightAt: (width: number) => number) {
  const element = document.createElement('div')
  element.getBoundingClientRect = () =>
    element.style.getPropertyValue('--node-height') === '0px'
      ? new DOMRect(
          0,
          0,
          0,
          contentHeightAt(
            parseFloat(element.style.getPropertyValue('--node-width')),
          ),
        )
      : new DOMRect(0, 0, 0, 400)
  return element
}

describe('measureNodeMinimum', () => {
  it('converts the on-screen content height to graph units and drops the row slack', () => {
    const element = nodeElement(() => 300)
    element.style.setProperty('--min-node-width', '200px')

    expect(
      measureNodeMinimum(element, 250, { scale: 2, rowSlack: 10 }),
    ).toEqual({ width: 200, height: 140 })
  })

  it('measures at the minimum width when asked about a narrower one', () => {
    const element = nodeElement((width) => width)
    element.style.setProperty('--min-node-width', '200px')

    expect(measureNodeMinimum(element, 50, { scale: 1, rowSlack: 0 })).toEqual({
      width: 200,
      height: 200,
    })
  })

  it('falls back to the default minimum width when the node declares none', () => {
    const element = nodeElement(() => 120)

    expect(measureNodeMinimum(element, 500, { scale: 1, rowSlack: 0 })).toEqual(
      { width: MIN_NODE_WIDTH, height: 120 },
    )
  })

  it('leaves the width and height the node had before the measurement', () => {
    const element = nodeElement(() => 150)
    element.style.setProperty('--node-width', '350px')
    element.style.setProperty('--node-height', '400px')

    measureNodeMinimum(element, 300, { scale: 1, rowSlack: 0 })

    expect([
      element.style.getPropertyValue('--node-width'),
      element.style.getPropertyValue('--node-height'),
    ]).toEqual(['350px', '400px'])
  })
})
