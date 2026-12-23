import { describe, it, expect } from 'vitest'
import { getEffectiveBrushSize, getEffectiveHardness } from './brushUtils'

describe('brushUtils', () => {
  describe('getEffectiveBrushSize', () => {
    it('should return original size when hardness is 1.0', () => {
      const size = 100
      const hardness = 1.0
      expect(getEffectiveBrushSize(size, hardness)).toBe(100)
    })

    it('should return 1.5x size when hardness is 0.0', () => {
      const size = 100
      const hardness = 0.0
      expect(getEffectiveBrushSize(size, hardness)).toBe(150)
    })

    it('should interpolate linearly', () => {
      const size = 100
      const hardness = 0.5
      expect(getEffectiveBrushSize(size, hardness)).toBe(125)
    })
  })

  describe('getEffectiveHardness', () => {
    it('should return same hardness if effective size matches size', () => {
      const size = 100
      const hardness = 0.8
      const effectiveSize = 100
      expect(getEffectiveHardness(size, hardness, effectiveSize)).toBe(0.8)
    })

    it('should scale hardness down as effective size increases', () => {
      const size = 100
      const hardness = 0.5
      const effectiveSize = 125
      expect(
        getEffectiveHardness(size, hardness, effectiveSize),
        'the hard core keeps its radius of 50 inside the grown 125',
      ).toBe(0.4)
    })

    it('should return 0 if effective size is 0', () => {
      expect(getEffectiveHardness(100, 0.5, 0)).toBe(0)
    })
  })
})
