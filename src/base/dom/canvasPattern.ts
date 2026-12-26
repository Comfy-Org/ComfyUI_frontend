function canvasTile(image: HTMLImageElement): HTMLCanvasElement {
  const tile = document.createElement('canvas')
  tile.width = image.width
  tile.height = image.height
  tile.getContext('2d')?.drawImage(image, 0, 0)
  return tile
}

export function createCanvasPattern(
  ctx: CanvasRenderingContext2D,
  source: HTMLImageElement | HTMLCanvasElement,
  repetition: string | null,
): CanvasPattern | null {
  const tile = source instanceof HTMLImageElement ? canvasTile(source) : source
  return ctx.createPattern(tile, repetition)
}
