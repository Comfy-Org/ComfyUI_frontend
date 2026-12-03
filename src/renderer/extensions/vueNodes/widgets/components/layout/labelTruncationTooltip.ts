/** Gives the hovered widget field a tooltip heading when its label is truncated. */
export function measureLabelTruncation({ currentTarget: el }: PointerEvent) {
  if (!(el instanceof HTMLElement)) return
  const label = el.querySelector<HTMLElement>('[data-part="widget-label"]')
  if (label && label.scrollWidth > label.clientWidth) {
    el.dataset.nodeTooltipTitle = label.textContent.trim()
  } else {
    delete el.dataset.nodeTooltipTitle
  }
}
