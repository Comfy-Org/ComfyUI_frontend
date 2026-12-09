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
 * covering an ancestor menu. When neither fits it opens right and shifts in.
 */
export function chooseSubmenuSide({
  parent,
  ancestors,
  parentSide,
  width,
  gap,
  viewportWidth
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
    left: { left: parent.left - gap - width, right: parent.left - gap }
  }
  const fits = (side: SubmenuSide) => {
    const span = spans[side]
    return (
      span.left >= 0 &&
      span.right <= viewportWidth &&
      !ancestors.some((ancestor) => overlaps(span, ancestor))
    )
  }
  const opposite: SubmenuSide = parentSide === 'left' ? 'right' : 'left'
  return [parentSide, opposite].find(fits) ?? 'right'
}
