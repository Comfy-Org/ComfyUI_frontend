import { useEventListener, useRafFn } from '@vueuse/core'
import { clamp } from 'es-toolkit'
import { computed, shallowRef } from 'vue'
import type { CSSProperties, Ref } from 'vue'

const DRAG_THRESHOLD_PX = 4
const SCROLL_EDGE_PX = 48
const MIN_SCROLL_PX_PER_SECOND = 120
const MAX_SCROLL_PX_PER_SECOND = 900
const REORDER_STEPS: Partial<Record<string, number>> = {
  ArrowUp: -1,
  ArrowDown: 1,
}

interface Section {
  first: number
  last: number
}

interface RowBox {
  top: number
  height: number
}

interface ReorderDrag {
  pointerId: number
  from: number
  to: number
  startY: number
  pointerY: number
  startScroll: number
  scale: number
  offset: number
  moved: boolean
  rows: readonly RowBox[]
  section: Section
}

function dropIndex(rows: readonly RowBox[], from: number, offset: number) {
  const dragged = rows[from]
  const center = dragged.top + offset + dragged.height / 2
  return rows.filter(
    (row, index) => index !== from && row.top + row.height / 2 < center,
  ).length
}

function shiftOf(drag: ReorderDrag, index: number): number {
  const { from, to, rows } = drag
  const gap = rows.length > 1 ? rows[1].top - rows[0].top - rows[0].height : 0
  const span = rows[from].height + gap
  if (from < to && index > from && index <= to) return -span
  if (to < from && index >= to && index < from) return span
  return 0
}

function placeInDrag({ from, to }: ReorderDrag, index: number): number {
  if (index === from) return to
  if (from < to && index > from && index <= to) return index - 1
  if (to < from && index >= to && index < from) return index + 1
  return index
}

/** Pixels per second, faster closer to the edge, and only the way the pointer was dragged. */
function edgeScrollSpeed(
  { pointerY, startY }: ReorderDrag,
  { top, bottom }: DOMRect,
): number {
  const isUp = pointerY < startY
  const distance = isUp ? pointerY - top : bottom - pointerY
  if (distance >= SCROLL_EDGE_PX) return 0
  const depth = clamp(1 - distance / SCROLL_EDGE_PX, 0, 1)
  const speed =
    MIN_SCROLL_PX_PER_SECOND +
    depth * (MAX_SCROLL_PX_PER_SECOND - MIN_SCROLL_PX_PER_SECOND)
  return isUp ? -speed : speed
}

function sectionOffset({ rows, from, section, offset }: ReorderDrag): number {
  const dragged = rows[from]
  const first = rows[section.first]
  const last = rows[section.last]
  return clamp(
    offset,
    first.top - dragged.top,
    last.top + last.height - dragged.top - dragged.height,
  )
}

/**
 * Drag and Alt + arrow key reordering for the rows of a subgraph IO panel, each kept within its section.
 * A `scroller` scrolls while a row is dragged near its top or bottom edge.
 */
export function useSubgraphIoReorder(
  rowElements: () => readonly HTMLElement[],
  panel: Readonly<Ref<HTMLElement | null>>,
  sectionOf: (index: number) => Section,
  onReorder: (from: number, to: number) => void,
  scroller?: Readonly<Ref<HTMLElement | null>>,
) {
  const drag = shallowRef<ReorderDrag>()
  const edgeScroll = useRafFn(scrollNearEdge, { immediate: false })

  function startDrag(event: PointerEvent, index: number) {
    const element = panel.value
    if (event.button !== 0 || !element?.offsetHeight) return
    event.preventDefault()
    if (event.currentTarget instanceof Element)
      event.currentTarget.setPointerCapture(event.pointerId)
    drag.value = {
      pointerId: event.pointerId,
      from: index,
      to: index,
      startY: event.clientY,
      pointerY: event.clientY,
      startScroll: scroller?.value?.scrollTop ?? 0,
      scale: element.getBoundingClientRect().height / element.offsetHeight,
      offset: 0,
      moved: false,
      rows: rowElements().map((row) => ({
        top: row.offsetTop,
        height: row.offsetHeight,
      })),
      section: sectionOf(index),
    }
    if (scroller) edgeScroll.resume()
  }

  function moveDrag(event: PointerEvent) {
    const current = drag.value
    if (current?.pointerId !== event.pointerId) return
    followPointer(current, event.clientY)
  }

  function followPointer(current: ReorderDrag, pointerY: number) {
    const delta = pointerY - current.startY
    if (!current.moved && Math.abs(delta) < DRAG_THRESHOLD_PX) return
    const scrolled = (scroller?.value?.scrollTop ?? 0) - current.startScroll
    const offset = delta / current.scale + scrolled
    const { first, last } = current.section
    drag.value = {
      ...current,
      moved: true,
      pointerY,
      offset,
      to: clamp(dropIndex(current.rows, current.from, offset), first, last),
    }
  }

  function scrollNearEdge({ delta }: { delta: number }) {
    const current = drag.value
    const element = scroller?.value
    if (!current?.moved || !element) return
    const speed = edgeScrollSpeed(current, element.getBoundingClientRect())
    if (speed === 0) return
    element.scrollTop += (speed * delta) / 1000
    followPointer(current, current.pointerY)
  }

  function endDrag(event: PointerEvent) {
    const current = drag.value
    if (current?.pointerId !== event.pointerId) return
    cancelDrag()
    if (event.type === 'pointerup' && current.from !== current.to)
      onReorder(current.from, current.to)
  }

  useEventListener(window, 'pointermove', moveDrag, { capture: true })
  useEventListener(window, ['pointerup', 'pointercancel'], endDrag, {
    capture: true,
  })

  function stepWithKeyboard(event: KeyboardEvent, index: number): boolean {
    const step = event.altKey ? REORDER_STEPS[event.key] : undefined
    if (step === undefined) return false
    event.preventDefault()
    event.stopPropagation()
    const target = index + step
    const { first, last } = sectionOf(index)
    if (drag.value || target < first || target > last) return false
    onReorder(index, target)
    return true
  }

  const draggingIndex = computed(() =>
    drag.value?.moved ? drag.value.from : undefined,
  )

  function rowStyle(index: number): CSSProperties | undefined {
    const current = drag.value
    if (!current?.moved) return undefined
    const offset =
      index === current.from ? sectionOffset(current) : shiftOf(current, index)
    return offset ? { transform: `translateY(${offset}px)` } : undefined
  }

  /** Where the row would be if the drag ended now. */
  function placeOf(index: number): number {
    return drag.value ? placeInDrag(drag.value, index) : index
  }

  function cancelDrag() {
    drag.value = undefined
    edgeScroll.pause()
  }

  return {
    draggingIndex,
    placeOf,
    rowStyle,
    startDrag,
    stepWithKeyboard,
    cancelDrag,
  }
}
