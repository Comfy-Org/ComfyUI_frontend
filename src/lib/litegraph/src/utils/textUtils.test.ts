import type { Mock } from 'vitest'
import { describe, expect, it, vi } from 'vitest'

import { truncateText } from '@/lib/litegraph/src/litegraph'

describe('truncateText', () => {
  const createMockContext = (charWidth: number = 10) => {
    return {
      measureText: vi.fn(
        (text: string) =>
          ({
            width: text.length * charWidth,
          }) as TextMetrics,
      ),
    } as Partial<CanvasRenderingContext2D> as CanvasRenderingContext2D
  }

  it('should return original text if it fits within maxWidth', () => {
    const ctx = createMockContext()
    const result = truncateText(ctx, 'Short', 100)
    expect(result).toBe('Short')
  })

  it('should return original text if maxWidth is 0 or negative', () => {
    const ctx = createMockContext()
    expect(truncateText(ctx, 'Text', 0)).toBe('Text')
    expect(truncateText(ctx, 'Text', -10)).toBe('Text')
  })

  it('should truncate text and add ellipsis when text is too long', () => {
    const ctx = createMockContext(10)
    const result = truncateText(ctx, 'This is a very long text', 100)
    expect(result).toBe('This is...')
  })

  it('should use custom ellipsis when provided', () => {
    const ctx = createMockContext(10)
    const result = truncateText(ctx, 'This is a very long text', 100, '…')
    expect(result).toBe('This is a…')
  })

  it('should return only ellipsis if available width is too small', () => {
    const ctx = createMockContext(10)
    const result = truncateText(ctx, 'Text', 20)
    expect(result).toBe('...')
  })

  it('should handle empty text', () => {
    const ctx = createMockContext()
    const result = truncateText(ctx, '', 100)
    expect(result).toBe('')
  })

  it('should use binary search efficiently', () => {
    const ctx = createMockContext(10)
    const longText = 'A'.repeat(100)

    const result = truncateText(ctx, longText, 200)
    expect(result).toBe(`${'A'.repeat(17)}...`)

    const callCount = (ctx.measureText as Mock).mock.calls.length
    expect(
      callCount,
      'binary search measures about log2(100) prefixes plus the full text and the ellipsis',
    ).toBeLessThan(20)
    expect(
      callCount,
      'binary search still measures the full text, the ellipsis and several prefixes',
    ).toBeGreaterThan(5)
  })

  it('should handle unicode characters correctly', () => {
    const ctx = createMockContext(10)
    const result = truncateText(ctx, 'Hello 👋 World', 80)
    expect(result).toBe('Hello...')
  })

  it('should handle exact boundary cases', () => {
    const ctx = createMockContext(10)

    expect(truncateText(ctx, 'Exact', 50)).toBe('Exact')

    expect(truncateText(ctx, 'Exact!', 50)).toBe('Ex...')
  })
})
