function canvasTile(image: HTMLImageElement): HTMLCanvasElement | null {
  const tile = document.createElement('canvas')
  tile.width = image.width
  tile.height = image.height
  const tileCtx = tile.getContext('2d')
  if (!tileCtx) return null
  tileCtx.drawImage(image, 0, 0)
  return tile
}

export function createCanvasPattern(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement,
  repetition: string | null,
): CanvasPattern | null {
  const tile = source instanceof HTMLImageElement ? canvasTile(source) : source
  return tile && ctx.createPattern(tile, repetition)
}
