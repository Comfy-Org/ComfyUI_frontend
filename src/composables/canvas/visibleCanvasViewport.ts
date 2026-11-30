import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

const leftPanel = '#first-side-panel'
const rightPanels = ['#last-side-panel', '[data-testid="docked-agent-panel"]']

export function observeCanvasViewport(
  element: HTMLCanvasElement,
  update: () => void
) {
  const resize = new ResizeObserver(update)
  let panels: Element[] = []
  const refresh = () => {
    const current = [
      ...document.querySelectorAll([leftPanel, ...rightPanels].join(','))
    ]
    if (
      current.length === panels.length &&
      current.every((panel, index) => panel === panels[index])
    )
      return
    resize.disconnect()
    resize.observe(element)
    for (const panel of current) resize.observe(panel)
    panels = current
    update()
  }
  resize.observe(element)
  refresh()
  const mutations = new MutationObserver(refresh)
  mutations.observe(document.body, { childList: true, subtree: true })
  update()
  return () => {
    mutations.disconnect()
    resize.disconnect()
  }
}

function renderedRect(selector: string): DOMRect | undefined {
  const rect = document.querySelector(selector)?.getBoundingClientRect()
  return rect && rect.width > 0 ? rect : undefined
}

/** The CSS-pixel part of the canvas that no side panel, properties panel or agent panel covers. */
export function visibleCanvasViewport(
  canvas: Pick<LGraphCanvas, 'ds'>
): ReadOnlyRect {
  const [width, height] = canvas.ds.getViewportSize()
  const leftCover = renderedRect(leftPanel)
  const rightCovers = rightPanels
    .map(renderedRect)
    .filter((rect) => rect !== undefined)
  if (!leftCover && rightCovers.length === 0) return [0, 0, width, height]

  const canvasLeft = canvas.ds.element.getBoundingClientRect().left
  const left = Math.max(0, leftCover ? leftCover.right - canvasLeft : 0)
  const right = Math.min(
    width,
    ...rightCovers.map((rect) => rect.left - canvasLeft)
  )
  return right > left ? [left, 0, right - left, height] : [0, 0, width, height]
}
