import { useMouse } from '@vueuse/core'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef } from 'vue'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'

interface SearchBoxPopover {
  showSearchBox: (e: CanvasPointerEvent | null) => void
}

export const useSearchBoxStore = defineStore('searchBox', () => {
  const settingStore = useSettingStore()
  const canvasStore = useCanvasStore()
  const { x, y } = useMouse({ type: 'client' })

  const useSearchBoxV2 = computed(
    () => settingStore.get('Comfy.NodeSearchBoxImpl') === 'default'
  )

  const newSearchBoxEnabled = computed(
    () => settingStore.get('Comfy.NodeSearchBoxImpl') !== 'litegraph (legacy)'
  )

  const popoverRef = shallowRef<SearchBoxPopover | null>(null)

  function setPopoverRef(popover: SearchBoxPopover | null) {
    popoverRef.value = popover
  }

  const visible = ref(false)
  function toggleVisible() {
    if (newSearchBoxEnabled.value) {
      visible.value = !visible.value
      return
    }
    if (!popoverRef.value) return
    const event = new PointerEvent('click', {
      clientX: x.value,
      clientY: y.value
    })
    const canvas: LGraphCanvas = canvasStore.getCanvas()
    canvas.adjustMouseEvent(event)
    popoverRef.value.showSearchBox(event)
  }

  const picking = ref(false)
  let resolvePick: ((nodeDef: ComfyNodeDefImpl | undefined) => void) | null =
    null

  function finishPick(nodeDef?: ComfyNodeDefImpl) {
    const resolve = resolvePick
    resolvePick = null
    picking.value = false
    resolve?.(nodeDef)
  }

  /** Opens node search to choose a node definition instead of adding a node; resolves undefined when dismissed. */
  function pickNodeDef(): Promise<ComfyNodeDefImpl | undefined> {
    finishPick()
    picking.value = true
    visible.value = true
    return new Promise((resolve) => {
      resolvePick = resolve
    })
  }

  return {
    finishPick,
    pickNodeDef,
    picking,
    useSearchBoxV2,
    newSearchBoxEnabled,
    setPopoverRef,
    toggleVisible,
    visible
  }
})
