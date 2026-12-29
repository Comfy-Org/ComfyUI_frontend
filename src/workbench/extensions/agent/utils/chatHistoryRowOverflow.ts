const DEFAULT_ELLIPSIS_RESERVE_PX = 12

function ellipsisReservePx(el: HTMLElement): number {
  const parsed = Number.parseFloat(getComputedStyle(el).fontSize)
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_ELLIPSIS_RESERVE_PX
}

/** Whether a truncated element clips every highlighted match inside it. */
export function isOverflowingMatch(el: HTMLElement | null): boolean {
  if (el === null || el.scrollWidth <= el.clientWidth) return false
  const container = el.getBoundingClientRect()
  if (container.width <= 0) return true
  const marks = el.querySelectorAll('mark')
  if (marks.length === 0) return false
  const safeRight = container.right - ellipsisReservePx(el)
  return Array.from(marks).every((mark) => {
    const rect = mark.getBoundingClientRect()
    return rect.width <= 0 || rect.right > safeRight
  })
}
