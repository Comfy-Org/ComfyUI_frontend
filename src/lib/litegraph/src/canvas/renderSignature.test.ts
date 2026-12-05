import { describe, expect, it } from 'vitest'

import {
  exactZoom,
  lookSignature
} from '@/lib/litegraph/src/canvas/renderSignature'

describe('exactZoom', () => {
  it('rounds float drift away so a zoom keeps one key', () => {
    expect(exactZoom(0.41052649458456536)).toBe(0.4105)
    expect(exactZoom(1)).toBe(1)
  })
})

describe('lookSignature', () => {
  const scene = [3, 'node', 120.5, 40, 'link 7']

  it('is the same for the same parts', () => {
    expect(lookSignature(scene)).toBe(lookSignature([...scene]))
  })

  it('changes when any part changes', () => {
    expect(lookSignature(scene)).not.toBe(
      lookSignature([3, 'node', 121.5, 40, 'link 7'])
    )
  })

  it('tells apart parts that join into the same text', () => {
    expect(lookSignature(['ab', 'c'])).not.toBe(lookSignature(['a', 'bc']))
  })
})
