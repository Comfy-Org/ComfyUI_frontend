import { cachedMeasureText } from './textMeasureCache'

export function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  ellipsis: string = '...',
): string {
  const textWidth = cachedMeasureText(ctx, text)

  if (textWidth <= maxWidth || maxWidth <= 0) {
    return text
  }

  const ellipsisWidth = cachedMeasureText(ctx, ellipsis)
  const availableWidth = maxWidth - ellipsisWidth

  if (availableWidth <= 0) {
    return ellipsis
  }

  let low = 0
  let high = text.length
  let bestFit = 0

  while (low <= high) {
    const mid = Math.floor((low + high) / 2)
    const testText = text.substring(0, mid)
    const testWidth = cachedMeasureText(ctx, testText)

    if (testWidth <= availableWidth) {
      bestFit = mid
      low = mid + 1
    } else {
      high = mid - 1
    }
  }

  return text.substring(0, bestFit) + ellipsis
}
