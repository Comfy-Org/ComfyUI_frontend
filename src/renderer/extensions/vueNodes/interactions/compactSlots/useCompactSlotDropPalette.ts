import { computed, shallowRef, toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import type { INodeSlot } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { preferredSlotIndex } from '@/renderer/core/canvas/links/linkDropOrchestrator'
import { useSlotLinkDragUIState } from '@/renderer/core/canvas/links/slotLinkDragUIState'
import { getSlotKey } from '@/renderer/core/layout/slots/slotIdentifier'
import {
  dropPaletteTop,
  nextDropPaletteState
} from '@/renderer/extensions/vueNodes/interactions/compactSlots/dropPaletteState'
import type { DropPaletteState } from '@/renderer/extensions/vueNodes/interactions/compactSlots/dropPaletteState'
import type { CompactSlotRow } from '@/renderer/extensions/vueNodes/interactions/compactSlots/slotCompaction'
import { VUE_NODE_BODY } from '@/renderer/extensions/vueNodes/layout/vueNodeBodyLayout'
import { slotHasLinks } from '@/renderer/extensions/vueNodes/utils/slotLinkActions'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { SlotDirection } from '@comfyorg/graph-model/slotId'
import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'

const PALETTE_PADDING = 4
const POINTER_METRICS = {
  fine: { rowHeight: VUE_NODE_BODY.slotRowHeight + 4, closeMarginPx: 32 },
  touch: { rowHeight: 40, closeMarginPx: 48 }
} as const

/** The palette of compatible slots shown while a link is dragged over a compacted node whose canvas bounds, title included, are `nodeBounds`. */
export function useCompactSlotDropPalette(
  nodeId: MaybeRefOrGetter<NodeId>,
  nodeBounds: MaybeRefOrGetter<Bounds>
) {
  const canvasStore = useCanvasStore()
  const { state: drag } = useSlotLinkDragUIState()

  const metrics = computed(() =>
    drag.pointerType === 'touch' ? POINTER_METRICS.touch : POINTER_METRICS.fine
  )

  const offer = computed(() => {
    const id = toValue(nodeId)
    const source = drag.source
    if (!drag.active || !source || source.nodeId === id) return undefined
    const graph = canvasStore.currentGraph
    const target = graph?.getNodeById(id)
    const origin = graph?.getNodeById(source.nodeId)
    const originSlot = (
      source.type === 'output' ? origin?.outputs : origin?.inputs
    )?.[source.slotIndex]
    if (!graph || !target || !originSlot) return undefined
    const direction: SlotDirection =
      source.type === 'output' ? 'input' : 'output'
    const slots: INodeSlot[] =
      direction === 'input' ? target.inputs : target.outputs
    const rows = slots.flatMap((slot, index): CompactSlotRow[] =>
      drag.compatible.get(getSlotKey(id, index, direction === 'input'))
        ? [
            {
              slot,
              index,
              connected: slotHasLinks(graph, direction, id, index)
            }
          ]
        : []
    )
    if (rows.length < 2) return undefined
    return {
      direction,
      rows,
      defaultIndex: preferredSlotIndex(target, direction, originSlot.type)
    }
  })

  const state = shallowRef<DropPaletteState>({ phase: 'closed' })

  const palette = computed(() => {
    const current = offer.value
    const gesture = state.value
    if (!current || gesture.phase !== 'open') return undefined
    const { rowHeight } = metrics.value
    const defaultRow = Math.max(
      0,
      current.rows.findIndex((row) => row.index === current.defaultIndex)
    )
    return {
      ...current,
      rowHeight,
      top: dropPaletteTop({
        entryY: gesture.entryY,
        nodeTop: toValue(nodeBounds).y,
        defaultRow,
        rowHeight,
        padding: PALETTE_PADDING
      }),
      height: current.rows.length * rowHeight + 2 * PALETTE_PADDING
    }
  })

  function keepArea(node: Bounds): Bounds {
    const margin =
      metrics.value.closeMarginPx / (canvasStore.canvas?.ds.scale ?? 1)
    const open = palette.value
    const top = open ? Math.min(node.y, node.y + open.top) : node.y
    const bottom = open
      ? Math.max(node.y + node.height, node.y + open.top + open.height)
      : node.y + node.height
    return {
      x: node.x - margin,
      y: top - margin,
      width: node.width + 2 * margin,
      height: bottom - top + 2 * margin
    }
  }

  watch(
    () => offer.value && { x: drag.pointer.canvas.x, y: drag.pointer.canvas.y },
    (pointer) => {
      if (!pointer) {
        state.value = { phase: 'closed' }
        return
      }
      const node = toValue(nodeBounds)
      state.value = nextDropPaletteState(state.value, {
        pointer,
        node,
        keep: keepArea(node)
      })
    }
  )

  const aimedIndex = computed(() => {
    const layout = drag.candidate?.layout
    if (
      !layout ||
      layout.nodeId !== toValue(nodeId) ||
      layout.type !== palette.value?.direction
    )
      return undefined
    return layout.index
  })

  return { palette, aimedIndex }
}
