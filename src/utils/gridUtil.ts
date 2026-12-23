import type { CSSProperties } from 'vue'

interface GridOptions {
  minWidth?: string
  maxWidth?: string
  padding?: string
  gap?: string
  columns?: number
}

/** @deprecated */
export function createGridStyle(options: GridOptions = {}): CSSProperties {
  const {
    minWidth = '15rem',
    maxWidth = '1fr',
    padding = '0',
    gap = '1rem',
    columns,
  } = options

  if (columns !== undefined && columns < 1) {
    console.warn('createGridStyle: columns must be >= 1, defaulting to 1')
  }

  const gridTemplateColumns = columns
    ? `repeat(${Math.max(1, columns)}, 1fr)`
    : `repeat(auto-fill, minmax(${minWidth}, ${maxWidth}))`

  return {
    display: 'grid',
    gridTemplateColumns,
    padding,
    gap,
  }
}
