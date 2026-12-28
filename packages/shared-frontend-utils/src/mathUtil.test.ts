import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { clipRectToBounds } from '@comfyorg/shared-frontend-utils/geometry'
import {
  computeUnionBounds,
  decimalPlaces,
  decimalUnit,
  denormalize,
  gcd,
  lcm,
  normalize,
  roundToMultiple,
  significantFractionDigits,
  wrapIndex,
} from '@comfyorg/shared-frontend-utils/mathUtil'
import { describe, expect, it } from 'vitest'

describe('mathUtil', () => {
  describe('decimalPlaces', () => {
    it.for<[number, number]>([
      [7, 0],
      [0.25, 2],
      [0.00001, 5],
      [1e-21, 21],
      [0.1 + 0.2, 17],
    ])('counts %s as %s places', ([value, expected]) => {
      expect(decimalPlaces(value)).toBe(expected)
    })
  })

  describe('decimalUnit', () => {
    it.for<[number, number]>([
      [0, 1],
      [2, 0.01],
      [5, 0.00001],
    ])('is one unit in the last of %s places: %s', ([places, expected]) => {
      expect(decimalUnit(places)).toBe(expected)
    })
  })

  describe('roundToMultiple', () => {
    it.for<[number, number, number]>([
      [0.26, 0.25, 0.25],
      [0.75, 0.25, 0.75],
      [0.1 + 0.2, 0.1, 0.3],
      [7.257, 0.01, 7.26],
    ])('rounds %s to a multiple of %s as %s', ([value, multiple, expected]) => {
      expect(roundToMultiple(value, multiple)).toBe(expected)
    })
  })

  describe('significantFractionDigits', () => {
    it.for<[number, number]>([
      [7.123456, 14],
      [1234.5, 11],
      [0.0000001, 21],
      [1e20, 0],
      [0, 14],
    ])(
      'shows %s to 15 significant digits with %s places',
      ([value, expected]) => {
        expect(significantFractionDigits(value, 15)).toBe(expected)
      },
    )
  })

  describe('wrapIndex', () => {
    it('leaves an in-range index alone', () => {
      expect(wrapIndex(0, 3)).toBe(0)
      expect(wrapIndex(2, 3)).toBe(2)
    })

    it('wraps past the end back to the start', () => {
      expect(wrapIndex(3, 3)).toBe(0)
      expect(wrapIndex(4, 3)).toBe(1)
    })

    it('wraps a negative index round to the end', () => {
      expect(
        wrapIndex(-1, 3),
        'plain `%` returns -1 here, which is the whole reason this helper exists',
      ).toBe(2)
      expect(wrapIndex(-4, 3)).toBe(2)
    })
  })

  describe('normalize', () => {
    it('normalizes value to 0-1', () => {
      expect(normalize(128, 0, 256)).toBe(0.5)
      expect(normalize(0, 0, 255)).toBe(0)
      expect(normalize(255, 0, 255)).toBe(1)
    })

    it('offsets by a non-zero minimum', () => {
      expect(normalize(15, 10, 20)).toBe(0.5)
    })

    it('returns 0 when min equals max', () => {
      expect(normalize(5, 5, 5)).toBe(0)
    })
  })

  describe('denormalize', () => {
    it('converts normalized value back to range', () => {
      expect(denormalize(0.5, 0, 256)).toBe(128)
      expect(denormalize(0, 0, 255)).toBe(0)
      expect(denormalize(1, 0, 255)).toBe(255)
    })

    it('offsets by a non-zero minimum', () => {
      expect(denormalize(0.5, 10, 20)).toBe(15)
    })

    it('round-trips with normalize', () => {
      expect(denormalize(normalize(100, 0, 255), 0, 255)).toBeCloseTo(100)
    })
  })

  describe('gcd', () => {
    it('should compute greatest common divisor correctly', () => {
      expect(gcd(48, 18)).toBe(6)
      expect(gcd(100, 25)).toBe(25)
      expect(gcd(17, 13)).toBe(1)
      expect(gcd(0, 5)).toBe(5)
      expect(gcd(5, 0)).toBe(5)
    })

    it('should handle negative numbers', () => {
      expect(gcd(-48, 18)).toBe(6)
      expect(gcd(48, -18)).toBe(6)
      expect(gcd(-48, -18)).toBe(6)
    })

    it('should not cause stack overflow with small floating-point step values', () => {
      // This would cause Maximum call stack size exceeded with recursive impl
      // when used in lcm calculations with small step values
      expect(() => gcd(0.0001, 0.0003)).not.toThrow()
      expect(() => gcd(1e-10, 1e-9)).not.toThrow()
    })
  })

  describe('lcm', () => {
    it('should compute least common multiple correctly', () => {
      expect(lcm(4, 6)).toBe(12)
      expect(lcm(15, 20)).toBe(60)
      expect(lcm(7, 11)).toBe(77)
    })
  })

  describe('computeUnionBounds', () => {
    it('should return null for empty input', () => {
      expect(computeUnionBounds([])).toBe(null)
    })

    // Tests for tuple format (ReadOnlyRect)
    it('should work with ReadOnlyRect tuple format', () => {
      const tuples: ReadOnlyRect[] = [
        [10, 20, 30, 40] as const, // bounds: 10,20 to 40,60
        [50, 10, 20, 30] as const, // bounds: 50,10 to 70,40
      ]

      const result = computeUnionBounds(tuples)

      expect(result).toEqual({
        x: 10, // min(10, 50)
        y: 10, // min(20, 10)
        width: 60, // max(40, 70) - min(10, 50) = 70 - 10
        height: 50, // max(60, 40) - min(20, 10) = 60 - 10
      })
    })

    it('should handle single ReadOnlyRect tuple', () => {
      const tuple: ReadOnlyRect = [10, 20, 30, 40] as const
      const result = computeUnionBounds([tuple])

      expect(result).toEqual({
        x: 10,
        y: 20,
        width: 30,
        height: 40,
      })
    })

    it('should handle tuple format with negative dimensions', () => {
      const tuples: ReadOnlyRect[] = [
        [100, 50, -20, -10] as const, // x+width=80, y+height=40
        [90, 45, 15, 20] as const, // x+width=105, y+height=65
      ]

      const result = computeUnionBounds(tuples)

      expect(result).toEqual({
        x: 90, // min(100, 90)
        y: 45, // min(50, 45)
        width: 15, // max(80, 105) - min(100, 90) = 105 - 90
        height: 20, // max(40, 65) - min(50, 45) = 65 - 45
      })
    })

    it('should maintain optimal performance with SoA tuples', () => {
      // Test that array access is as expected for typical selection sizes
      const tuples: ReadOnlyRect[] = Array.from(
        { length: 10 },
        (_, i) =>
          [
            i * 20, // x
            i * 15, // y
            100 + i * 5, // width
            80 + i * 3, // height
          ] as const,
      )

      const result = computeUnionBounds(tuples)

      expect(result).toBeTruthy()
      expect(result!.x).toBe(0)
      expect(result!.y).toBe(0)
      expect(result!.width).toBe(325)
      expect(result!.height).toBe(242)
    })
  })

  describe('clipRectToBounds', () => {
    const bounds = { left: 0, top: 0, right: 100, bottom: 100 }

    it('returns the rect unchanged when fully inside the bounds', () => {
      expect(
        clipRectToBounds({ left: 10, top: 10, right: 40, bottom: 40 }, bounds),
      ).toEqual({ left: 10, top: 10, right: 40, bottom: 40 })
    })

    it('clamps every edge that extends past the bounds', () => {
      expect(
        clipRectToBounds(
          { left: -20, top: -10, right: 150, bottom: 130 },
          bounds,
        ),
      ).toEqual({ left: 0, top: 0, right: 100, bottom: 100 })
    })

    it('clamps only the overflowing side', () => {
      expect(
        clipRectToBounds({ left: 10, top: 10, right: 200, bottom: 40 }, bounds),
      ).toEqual({ left: 10, top: 10, right: 100, bottom: 40 })
    })
  })
})
