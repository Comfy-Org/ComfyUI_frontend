import { useChainCallback } from '@/composables/functional/useChainCallback'
import type { INodeInputSlot, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { useSettingStore } from '@/platform/settings/settingStore'
import { forwardMiddleButtonToCanvas } from '@/renderer/extensions/vueNodes/widgets/utils/forwardMiddleButtonToCanvas'
import { useApp } from '@/scripts/appInstance'
import { DOMWidgetImpl, isDOMWidget } from '@/scripts/domWidget'
import type { BaseDOMWidget } from '@/types/domWidget'
import { useDomWidgetStore } from '@/stores/domWidgetStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

const TRACKPAD_DETECTION_THRESHOLD = 50

/** Creates the `<textarea>` element backing a `customtext` multiline widget. */
export function createMultilineInputElement(
  value: string,
  placeholder: string
): HTMLTextAreaElement {
  const element = document.createElement('textarea')
  element.className = 'comfy-multiline-input'
  element.dataset.testid = 'dom-widget-textarea'
  element.value = value
  element.placeholder = placeholder
  element.spellcheck = useSettingStore().get('Comfy.TextareaWidget.Spellcheck')
  return element
}

function mirrorElementValueWrites(
  widget: BaseDOMWidget<string>,
  element: HTMLTextAreaElement
) {
  const native = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value'
  )
  const nativeGet = native?.get
  const nativeSet = native?.set
  if (!nativeGet || !nativeSet) return
  let mirroring = false
  Object.defineProperty(element, 'value', {
    configurable: true,
    get: () => nativeGet.call(element),
    set: (value: string) => {
      nativeSet.call(element, value)
      if (mirroring) return
      mirroring = true
      try {
        widget.options.setValue?.(nativeGet.call(element))
      } finally {
        mirroring = false
      }
    }
  })
}

/**
 * Wires textarea value propagation, trackpad gestures, and middle-button canvas
 * panning onto a `customtext` DOM widget, torn down via the widget's `onRemove`.
 */
export function bindMultilineTextareaWidget(
  widget: BaseDOMWidget<string>,
  element: HTMLTextAreaElement
): void {
  const controller = new AbortController()
  const { signal } = controller

  mirrorElementValueWrites(widget, element)

  element.addEventListener(
    'input',
    () => {
      widget.value = element.value
      widget.callback?.(widget.value)
    },
    { signal }
  )

  forwardMiddleButtonToCanvas(element, signal)

  element.addEventListener(
    'wheel',
    (event: WheelEvent) => {
      const gesturesEnabled = useSettingStore().get(
        'LiteGraph.Pointer.TrackpadGestures'
      )
      const deltaX = event.deltaX
      const deltaY = event.deltaY

      const canScrollY = element.scrollHeight > element.clientHeight
      const isHorizontal = Math.abs(deltaX) > Math.abs(deltaY)

      // Prevent pinch zoom from zooming the page
      if (event.ctrlKey) {
        event.preventDefault()
        event.stopPropagation()
        useApp().canvas.processMouseWheel(event)
        return
      }

      // Detect if this is likely a trackpad gesture vs mouse wheel
      // Trackpads usually have deltaX or smaller deltaY values (< TRACKPAD_DETECTION_THRESHOLD)
      // Mouse wheels typically have larger discrete deltaY values (>= TRACKPAD_DETECTION_THRESHOLD)
      const isLikelyTrackpad =
        Math.abs(deltaX) > 0 || Math.abs(deltaY) < TRACKPAD_DETECTION_THRESHOLD

      // Trackpad gestures: when enabled, trackpad panning goes to canvas
      if (gesturesEnabled && isLikelyTrackpad) {
        event.preventDefault()
        event.stopPropagation()
        useApp().canvas.processMouseWheel(event)
        return
      }

      // When gestures disabled: horizontal always goes to canvas (no horizontal scroll in textarea)
      if (isHorizontal) {
        event.preventDefault()
        event.stopPropagation()
        useApp().canvas.processMouseWheel(event)
        return
      }

      // Vertical scrolling when gestures disabled: let textarea scroll if scrollable
      if (canScrollY) {
        event.stopPropagation()
        return
      }

      // If textarea can't scroll vertically, pass to canvas
      event.preventDefault()
      useApp().canvas.processMouseWheel(event)
    },
    { signal }
  )

  widget.onRemove = useChainCallback(widget.onRemove, () => {
    controller.abort()
  })
}

/**
 * A promoted textarea shares its host's widget store visibility, so a Hide on
 * the host input hides it. A cable on the host input disables the textarea
 * without suppressing it in the store, so the Vue node keeps drawing the
 * disabled textarea.
 */
class PromotedMultilineWidget extends DOMWidgetImpl<
  HTMLTextAreaElement,
  string
> {
  private _linked = false

  override get connectionSuppressed(): boolean {
    return this._linked
  }
  override set connectionSuppressed(value: boolean | undefined) {
    this._linked = value === true
  }
}

interface PromotedMultilineWidgetContext {
  subgraphNode: LGraphNode
  input: INodeInputSlot
  widgetId: WidgetId
  sourceWidget: Readonly<IBaseWidget>
}

/**
 * Builds the promoted textarea as a host-owned DOM widget, registered directly
 * with the DOM widget store since `SubgraphNode.widgets` is a projected getter.
 * Returns undefined to fall back to the store-backed projection.
 */
export function createPromotedMultilineWidget(
  context: PromotedMultilineWidgetContext
): IBaseWidget | undefined {
  const { subgraphNode, input, widgetId, sourceWidget } = context

  const graph = subgraphNode.graph
  if (!graph || graph.getNodeById(subgraphNode.id) !== subgraphNode)
    return undefined
  if (!isDOMWidget(sourceWidget)) return undefined
  if (!(sourceWidget.element instanceof HTMLTextAreaElement)) return undefined

  const widgetStore = useWidgetValueStore()

  const readValue = (): string => {
    const value = widgetStore.getWidget(widgetId)?.value
    return typeof value === 'string' ? value : ''
  }

  const element = createMultilineInputElement(
    readValue(),
    input.label ?? input.name
  )

  const widget = new PromotedMultilineWidget({
    node: subgraphNode,
    name: input.name,
    type: 'customtext',
    element,
    options: {
      vueNodeRenderer: 'native',
      hideOnZoom: true,
      minNodeSize: [400, 200],
      getValue: readValue,
      setValue: (value: string) => {
        element.value = value
        widgetStore.setValue(widgetId, value)
      }
    }
  })

  const visibility = widgetStore.getWidgetVisibility(widgetId)
  if (visibility) widget.bindVisibility(visibility)
  bindMultilineTextareaWidget(widget, element)
  useDomWidgetStore().registerWidget(widget)

  return widget
}
