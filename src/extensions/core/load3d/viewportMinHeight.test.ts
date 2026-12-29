import { describe, expect, it } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { setAnimationStripShown, viewportMinHeight } from './viewportMinHeight'

describe('viewportMinHeight', () => {
  it('fits the toolbars and the scene when there is no animation strip', () => {
    expect(viewportMinHeight(new LGraphNode('Load3D'))).toBe(280)
  })

  it('adds the animation strip while it is shown, for that node only', () => {
    const animated = new LGraphNode('Load3D')
    const still = new LGraphNode('Load3D')

    setAnimationStripShown(animated, { shown: true })

    expect(viewportMinHeight(animated)).toBe(320)
    expect(viewportMinHeight(still)).toBe(280)
  })

  it('drops the animation strip once it is hidden again', () => {
    const node = new LGraphNode('Load3D')
    setAnimationStripShown(node, { shown: true })

    setAnimationStripShown(node, { shown: false })

    expect(viewportMinHeight(node)).toBe(280)
  })
})
