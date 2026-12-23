interface Span {
  left: number
  right: number
}

export type SubmenuSide = 'left' | 'right'

function overlaps(a: Span, b: Span): boolean {
  return Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
}

/**
 * Picks the side a submenu opens on: the parent's direction when it fits,
 * else the other side, where fitting means inside the viewport without
 * covering an ancestor menu. When neither fits it takes a side inside the
 * viewport, which may cover a grandparent but never the parent, and only
 * when neither side is inside the viewport does it open right and shift in.
 */
export function chooseSubmenuSide({
  parent,
  ancestors,
  parentSide,
  width,
  gap,
  viewportWidth,
}: {
  parent: Span
  ancestors: Span[]
  parentSide: SubmenuSide
  width: number
  gap: number
  viewportWidth: number
}): SubmenuSide {
  const spans: Record<SubmenuSide, Span> = {
    right: { left: parent.right + gap, right: parent.right + gap + width },
    left: { left: parent.left - gap - width, right: parent.left - gap },
  }
  const inViewport = (side: SubmenuSide) =>
    spans[side].left >= 0 && spans[side].right <= viewportWidth
  const clearOfAncestors = (side: SubmenuSide) =>
    !ancestors.some((ancestor) => overlaps(spans[side], ancestor))
  const opposite: SubmenuSide = parentSide === 'left' ? 'right' : 'left'
  const sides = [parentSide, opposite]
  return (
    sides.find((side) => inViewport(side) && clearOfAncestors(side)) ??
    sides.find(inViewport) ??
    'right'
  )
}
