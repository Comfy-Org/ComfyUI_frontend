import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { useMutationObserver, useResizeObserver } from '@vueuse/core'
import { shallowRef, watch } from 'vue'

import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'

const leftPanels = [
  '#first-side-panel',
  '[data-testid="docked-agent-panel"][data-dock-side="left"]',
]
const rightPanels = [
  '#last-side-panel',
  '[data-testid="docked-agent-panel"]:not([data-dock-side="left"])',
]
const observedPanelsSelector = [
  '#first-side-panel',
  '#last-side-panel',
  '[data-testid="docked-agent-panel"]',
].join(',')

export function useCanvasViewportObserver(
  element: () => HTMLCanvasElement | null,
  update: () => void,
) {
  const panels = shallowRef<HTMLElement[]>([])
  let panelSides: Array<string | undefined> = []
  const refresh = () => {
    const current = [
      ...document.querySelectorAll<HTMLElement>(observedPanelsSelector),
    ]
    const currentSides = current.map((panel) => panel.dataset.dockSide)
    if (
      current.length === panels.value.length &&
      current.every(
        (panel, index) =>
          panel === panels.value[index] &&
          currentSides[index] === panelSides[index],
      )
    )
      return
    panels.value = current
    panelSides = currentSides
    update()
  }
  watch(
    element,
    (canvas) => {
      if (canvas) refresh()
    },
    { immediate: true, flush: 'post' },
  )
  useResizeObserver(() => {
    const canvas = element()
    return canvas ? [canvas, ...panels.value] : []
  }, update)
  useMutationObserver(() => element()?.ownerDocument.body, refresh, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['data-dock-side'],
  })
}

function renderedRect(selector: string): DOMRect | undefined {
  const rect = document.querySelector(selector)?.getBoundingClientRect()
  return rect && rect.width > 0 ? rect : undefined
}

/** The CSS-pixel part of the canvas that no side panel, properties panel or agent panel covers. */
export function measuredVisibleCanvasViewport(
  canvas: Pick<LGraphCanvas, 'ds'>,
): ReadOnlyRect | null {
  const [width, height] = canvas.ds.getViewportSize()
  const leftCovers = leftPanels
    .map(renderedRect)
    .filter((rect) => rect !== undefined)
  const rightCovers = rightPanels
    .map(renderedRect)
    .filter((rect) => rect !== undefined)
  if (leftCovers.length === 0 && rightCovers.length === 0)
    return [0, 0, width, height]

  const canvasLeft = canvas.ds.element.getBoundingClientRect().left
  const left = Math.max(0, ...leftCovers.map((rect) => rect.right - canvasLeft))
  const right = Math.min(
    width,
    ...rightCovers.map((rect) => rect.left - canvasLeft),
  )
  return right > left ? [left, 0, right - left, height] : null
}

export function visibleCanvasViewport(
  canvas: Pick<LGraphCanvas, 'ds'>,
): ReadOnlyRect {
  const [width, height] = canvas.ds.getViewportSize()
  return measuredVisibleCanvasViewport(canvas) ?? [0, 0, width, height]
}
