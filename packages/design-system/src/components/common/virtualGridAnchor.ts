import { clamp } from 'es-toolkit'

type GridAnchor = { index: number; rowFraction: number; focusY: number }

type RowGeometry = { rowTop: number; rowPitch: number }

export function anchorAt(
  focus: { x: number; y: number },
  grid: RowGeometry & {
    scrollTop: number
    cols: number
    trackLeft: number
    stride: number
  },
): GridAnchor {
  const rows = (grid.scrollTop + focus.y - grid.rowTop) / grid.rowPitch
  const row = Math.max(0, Math.floor(rows))
  const col = clamp(
    Math.floor((focus.x - grid.trackLeft) / grid.stride),
    0,
    grid.cols - 1,
  )
  return {
    index: row * grid.cols + col,
    rowFraction: Math.max(0, rows - row),
    focusY: focus.y,
  }
}

export function scrollTopToShow(
  item: { top: number; height: number },
  view: { scrollTop: number; viewHeight: number },
): number {
  const isShown =
    item.top >= view.scrollTop &&
    item.top + item.height <= view.scrollTop + view.viewHeight
  if (isShown) return view.scrollTop
  return Math.max(0, item.top - (view.viewHeight - item.height) / 2)
}

export function scrollTopFor(
  anchor: GridAnchor,
  cols: number,
  { rowTop, rowPitch }: RowGeometry,
): number {
  const row = Math.floor(anchor.index / cols)
  return Math.max(
    0,
    rowTop + (row + anchor.rowFraction) * rowPitch - anchor.focusY,
  )
}
