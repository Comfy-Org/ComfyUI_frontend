<template>
  <div
    ref="container"
    class="h-full scrollbar-thin scrollbar-thumb-(--muted) scrollbar-track-transparent scrollbar-gutter-stable overflow-y-auto [overflow-anchor:none]"
  >
    <div :style="topSpacerStyle" />
    <div ref="grid" :style="gridStyle">
      <div
        v-for="(item, i) in renderedItems"
        :key="item.key ?? item.id"
        data-virtual-grid-item
      >
        <slot name="item" :item :index="state.start + i" />
      </div>
    </div>
    <div :style="bottomSpacerStyle" />
  </div>
</template>

<script setup lang="ts" generic="T">
import {
  useElementSize,
  useInfiniteScroll,
  usePointer,
  useScroll,
  watchDebounced,
  whenever,
} from '@vueuse/core'
import { clamp } from 'es-toolkit/compat'
import { computed, ref, shallowRef, watch } from 'vue'
import type { CSSProperties } from 'vue'

import { anchorAt, scrollTopFor, scrollTopToShow } from './virtualGridAnchor'

type HasKeyOrId = { key: string; id?: string } | { key?: string; id: string }

type GridMetrics = {
  viewWidth: number
  cols: number
  rowTop: number
  rowPitch: number
  itemHeight: number
  trackLeft: number
  stride: number
}

const {
  items,
  gridStyle,
  bufferRows = 1,
  resizeDebounce = 64,
  defaultItemHeight = 200,
  onLoadMore,
  canLoadMore = false,
  revealIndex = -1,
} = defineProps<{
  items: readonly (T & HasKeyOrId)[]
  /** Lays out the grid; its `gridTemplateColumns` decides how many items share a row. */
  gridStyle: CSSProperties
  bufferRows?: number
  resizeDebounce?: number
  defaultItemHeight?: number
  onLoadMore?: () => unknown
  canLoadMore?: boolean
  /** Index of the item scrolled into view once the grid is measured and whenever it names another item; -1 for none. */
  revealIndex?: number
}>()

const metrics = shallowRef<GridMetrics>()
const cols = computed(() => metrics.value?.cols ?? 1)
const rowTop = computed(() => metrics.value?.rowTop ?? 0)
const rowPitch = computed(() => metrics.value?.rowPitch ?? defaultItemHeight)
const container = ref<HTMLElement | null>(null)
const grid = ref<HTMLElement | null>(null)
const { width, height } = useElementSize(container)
const { y: scrollY } = useScroll(container, {
  eventListenerOptions: { passive: true },
})
const {
  x: pointerX,
  y: pointerY,
  isInside: isPointerInside,
} = usePointer({ target: container })

const viewRows = computed(() => Math.ceil(height.value / rowPitch.value))
const offsetRows = computed(() =>
  Math.floor(Math.max(0, scrollY.value - rowTop.value) / rowPitch.value),
)
const isValidGrid = computed(() => height.value && width.value && items?.length)

const state = computed(() => {
  const fromCol = (offsetRows.value - bufferRows) * cols.value
  const toCol = (offsetRows.value + bufferRows + viewRows.value) * cols.value
  const total = items?.length ?? 0
  const end = clamp(toCol, 0, total)
  const start = clamp(fromCol, 0, end)
  if (start === end && total > 0) {
    return { start: Math.max(0, end - Math.max(toCol - fromCol, 0)), end }
  }
  return { start, end }
})
const renderedItems = computed(() =>
  isValidGrid.value ? items.slice(state.value.start, state.value.end) : [],
)

function rowsToHeight(itemsCount: number): string {
  return `${Math.ceil(itemsCount / cols.value) * rowPitch.value}px`
}
const topSpacerStyle = computed<CSSProperties>(() => ({
  height: rowsToHeight(state.value.start),
}))
const bottomSpacerStyle = computed<CSSProperties>(() => ({
  height: rowsToHeight(items.length - state.value.end),
}))

const distance = 2 * defaultItemHeight * (1 + bufferRows)
const { reset } = useInfiniteScroll(
  container,
  async () => {
    await onLoadMore?.()
  },
  { canLoadMore: () => canLoadMore, distance },
)
watch(() => items.length, reset, { flush: 'post' })

const revealKey = computed(() => {
  const item = items[revealIndex]
  return item ? (item.key ?? item.id) : undefined
})

function pixels(length: string): number {
  const value = Number.parseFloat(length)
  return Number.isFinite(value) ? value : 0
}

function measureGrid(): void {
  const el = container.value
  const gridEl = grid.value
  const itemRect = gridEl
    ?.querySelector('[data-virtual-grid-item]')
    ?.getBoundingClientRect()
  if (!el || !gridEl || !itemRect?.height) return

  const style = getComputedStyle(gridEl)
  metrics.value = {
    viewWidth: el.clientWidth,
    cols: style.gridTemplateColumns.split(' ').length,
    rowTop: pixels(style.paddingTop),
    rowPitch: itemRect.height + pixels(style.rowGap),
    itemHeight: itemRect.height,
    trackLeft: itemRect.left - el.getBoundingClientRect().left,
    stride: itemRect.width + pixels(style.columnGap),
  }
}

function focusPoint(el: HTMLElement): { x: number; y: number } {
  if (!isPointerInside.value) return { x: 0, y: 0 }
  const rect = el.getBoundingClientRect()
  return { x: pointerX.value - rect.left, y: pointerY.value - rect.top }
}

function keepFocusedItemInPlace(next: GridMetrics, prev: GridMetrics): void {
  const el = container.value
  if (!el) return
  const isZoom =
    next.viewWidth === prev.viewWidth && next.rowPitch !== prev.rowPitch
  if (next.cols === prev.cols && !isZoom) return
  const anchor = anchorAt(focusPoint(el), { ...prev, scrollTop: el.scrollTop })
  el.scrollTop = scrollTopFor(anchor, next.cols, next)
}

function revealItem(): void {
  const el = container.value
  if (!el || !metrics.value) return
  const row = Math.floor(revealIndex / cols.value)
  el.scrollTop = scrollTopToShow(
    {
      top: rowTop.value + row * rowPitch.value,
      height: metrics.value.itemHeight,
    },
    { scrollTop: el.scrollTop, viewHeight: el.clientHeight },
  )
}

watch([grid, () => gridStyle, () => items], measureGrid, { flush: 'post' })
watchDebounced([width, height], measureGrid, {
  debounce: resizeDebounce,
  flush: 'post',
})
watch(
  metrics,
  (next, prev) => {
    if (next && prev) keepFocusedItemInPlace(next, prev)
  },
  { flush: 'post' },
)
whenever(() => metrics.value && revealKey.value, revealItem, { flush: 'post' })
</script>
