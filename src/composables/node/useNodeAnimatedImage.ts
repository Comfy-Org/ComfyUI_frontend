import { useChainCallback } from '@/composables/functional/useChainCallback'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { isDOMWidget } from '@/scripts/domWidget'
import { ANIM_PREVIEW_WIDGET } from '@/core/graph/subgraph/preview/mediaPreviewName'

export function useNodeAnimatedImage() {
  function showAnimatedPreview(node: LGraphNode) {
    if (!node.imgs?.length) return
    if (!node.widgets) return

    const widgetIdx = node.widgets.findIndex(
      (w) => w.name === ANIM_PREVIEW_WIDGET,
    )

    node.imgs[0].classList.value = 'block size-full object-contain'
    if (widgetIdx > -1) {
      const widget = node.widgets[widgetIdx]
      if (!isDOMWidget(widget)) return
      widget.element.replaceChildren(node.imgs[0])
    } else {
      const element = document.createElement('div')
      element.appendChild(node.imgs[0])
      const widget = node.addDOMWidget(ANIM_PREVIEW_WIDGET, 'img', element, {
        hideOnZoom: false,
        surfaces: { canvas: 'shown', vueNode: 'never', panel: 'never' },
      })
      node.overIndex = 0

      const {
        handleWheel,
        handlePointerDown,
        handlePointerMove,
        handlePointerUp,
        forwardEventToCanvas,
      } = useCanvasInteractions()
      node.imgs[0].style.pointerEvents = 'none'
      const controller = new AbortController()
      const { signal } = controller
      element.addEventListener('wheel', handleWheel, { signal })
      element.addEventListener('pointermove', handlePointerMove, { signal })
      element.addEventListener('pointerup', handlePointerUp, { signal })
      element.addEventListener(
        'pointerdown',
        (e) =>
          e.button !== 2 ? handlePointerDown(e) : forwardEventToCanvas(e),
        { capture: true, signal },
      )

      widget.onRemove = useChainCallback(widget.onRemove, () => {
        controller.abort()
      })
      widget.serialize = false
      widget.serializeValue = () => undefined
    }
  }

  function removeAnimatedPreview(node: LGraphNode) {
    if (!node.widgets) return

    const widgetIdx = node.widgets.findIndex(
      (w) => w.name === ANIM_PREVIEW_WIDGET,
    )

    if (widgetIdx > -1) {
      node.widgets[widgetIdx].onRemove?.()
      node.widgets.splice(widgetIdx, 1)
    }
  }

  return {
    showAnimatedPreview,
    removeAnimatedPreview,
  }
}
