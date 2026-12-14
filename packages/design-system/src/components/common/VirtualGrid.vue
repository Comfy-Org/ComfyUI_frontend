<template>
  <div
    ref="container"
    class="h-full scrollbar-thin scrollbar-thumb-(--muted) scrollbar-track-transparent scrollbar-gutter-stable overflow-y-auto [overflow-anchor:none]"
  >
    <div :style="topSpacerStyle" />
    <div ref="grid" :style="mergedGridStyle">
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
  watchDebounced
} from '@vueuse/core'
import { clamp } from 'es-toolkit/compat'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import type { CSSProperties } from 'vue'

import { anchorAt, scrollTopFor, scrollTopToShow } from './virtualGridAnchor'

type HasKeyOrId = { key: string; id?: string } | { key?: string; id: string }

type GridState = {
  start: number
  end: number
}

type GridMetrics = {
  itemHeight: number
  itemWidth: number
  rowGap: number
  rowTop: number
}

const {
  items,
  gridStyle,
  bufferRows = 1,
  resizeDebounce = 64,
  defaultItemHeight = 200,
  defaultItemWidth = 200,
  maxColumns = Infinity,
  minItemWidth,
  maxItemWidth,
  onLoadMore,
  canLoadMore = false,
  revealIndex = -1
} = defineProps<{
  items: readonly (T & HasKeyOrId)[]
  gridStyle: CSSProperties
  bufferRows?: number
  resizeDebounce?: number
  defaultItemHeight?: number
  defaultItemWidth?: number
  maxColumns?: number
  minItemWidth?: number
  maxItemWidth?: number
  onLoadMore?: () => unknown
  canLoadMore?: boolean
  /** Index of the item scrolled into view on mount and whenever it names another item; -1 for none. */
  revealIndex?: number
}>()

const metrics = shallowRef<GridMetrics>()
const itemHeight = computed(
  () => metrics.value?.itemHeight ?? defaultItemHeight
)
const itemWidth = computed(() => metrics.value?.itemWidth ?? defaultItemWidth)
const rowTop = computed(() => metrics.value?.rowTop ?? 0)
const rowPitch = computed(() => itemHeight.value + (metrics.value?.rowGap ?? 0))
const container = ref<HTMLElement | null>(null)
const grid = ref<HTMLElement | null>(null)
const { width, height } = useElementSize(container)
const { y: scrollY } = useScroll(container, {
  eventListenerOptions: { passive: true }
})
const {
  x: pointerX,
  y: pointerY,
  isInside: isPointerInside
} = usePointer({ target: container })

const cols = computed(() => {
  if (maxColumns === Infinity) {
    return Math.floor(width.value / itemWidth.value) || 1
  }
  if (!minItemWidth) return maxColumns
  return clamp(Math.floor(width.value / minItemWidth), 1, maxColumns)
})

const mergedGridStyle = computed<CSSProperties>(() => {
  if (maxColumns === Infinity) return gridStyle
  return {
    ...gridStyle,
    gridTemplateColumns: `repeat(${cols.value}, minmax(0, ${maxItemWidth ? `${maxItemWidth}px` : '1fr'}))`
  }
})

const viewRows = computed(() => Math.ceil(height.value / itemHeight.value))
const offsetRows = computed(() =>
  Math.floor(Math.max(0, scrollY.value - rowTop.value) / rowPitch.value)
)
const isValidGrid = computed(() => height.value && width.value && items?.length)

const state = computed<GridState>(() => {
  const fromRow = offsetRows.value - bufferRows
  const toRow = offsetRows.value + bufferRows + viewRows.value

  const fromCol = fromRow * cols.value
  const toCol = toRow * cols.value

  const total = items?.length ?? 0
  const windowSize = Math.max(toCol - fromCol, 0)

  const end = clamp(toCol, 0, total)
  const start = clamp(fromCol, 0, end)

  if (start === end && total > 0) {
    return { start: Math.max(0, end - windowSize), end }
  }
  return { start, end }
})
const renderedItems = computed(() =>
  isValidGrid.value ? items.slice(state.value.start, state.value.end) : []
)

function rowsToHeight(itemsCount: number): string {
  const rows = Math.ceil(itemsCount / cols.value)
  return `${rows * rowPitch.value}px`
}
const topSpacerStyle = computed<CSSProperties>(() => ({
  height: rowsToHeight(state.value.start)
}))
const bottomSpacerStyle = computed<CSSProperties>(() => ({
  height: rowsToHeight(items.length - state.value.end)
}))

const distance = 2 * defaultItemHeight * (1 + bufferRows)
useInfiniteScroll(
  container,
  async () => {
    await onLoadMore?.()
  },
  { canLoadMore: () => canLoadMore, distance }
)

const revealKey = computed(() => {
  const item = items[revealIndex]
  return item ? (item.key ?? item.id) : undefined
})
const revealedKey = shallowRef<string>()
const isRevealPending = computed(
  () => revealKey.value !== undefined && revealKey.value !== revealedKey.value
)

function updateItemSize(): void {
  const gridEl = grid.value
  const firstItem = gridEl?.querySelector('[data-virtual-grid-item]')
  if (!gridEl || !firstItem?.clientHeight || !firstItem.clientWidth) return

  const style = getComputedStyle(gridEl)
  metrics.value = {
    itemHeight: firstItem.clientHeight,
    itemWidth: firstItem.clientWidth,
    rowGap: pixels(style.rowGap),
    rowTop: pixels(style.paddingTop)
  }
}

function renderedItem(index: number): Element | undefined {
  if (index < state.value.start) return undefined
  return grid.value?.children[index - state.value.start]
}

function revealItem(): void {
  const el = container.value
  if (!isRevealPending.value || !el || !isValidGrid.value) return
  const rendered = renderedItem(revealIndex)
  const item = rendered
    ? {
        top:
          el.scrollTop +
          rendered.getBoundingClientRect().top -
          el.getBoundingClientRect().top,
        height: rendered.clientHeight
      }
    : {
        top:
          rowTop.value + Math.floor(revealIndex / cols.value) * rowPitch.value,
        height: itemHeight.value
      }
  el.scrollTop = scrollTopToShow(item, {
    scrollTop: el.scrollTop,
    viewHeight: el.clientHeight
  })
  revealedKey.value = metrics.value && rendered ? revealKey.value : undefined
}

function focusPoint(el: HTMLElement): { x: number; y: number } {
  if (!isPointerInside.value) return { x: 0, y: 0 }
  const rect = el.getBoundingClientRect()
  return { x: pointerX.value - rect.left, y: pointerY.value - rect.top }
}

function pixels(length: string): number {
  const value = Number.parseFloat(length)
  return Number.isFinite(value) ? value : 0
}

function trackGeometry(
  el: HTMLElement,
  trackCols: number
): { trackLeft: number; stride: number } {
  const firstItem = grid.value?.querySelector('[data-virtual-grid-item]')
  if (!grid.value || !firstItem) {
    return { trackLeft: 0, stride: width.value / trackCols }
  }
  const itemRect = firstItem.getBoundingClientRect()
  return {
    trackLeft: itemRect.left - el.getBoundingClientRect().left,
    stride: itemRect.width + pixels(getComputedStyle(grid.value).columnGap)
  }
}

watch([cols, () => maxItemWidth], async ([nextCols], [prevCols]) => {
  const el = container.value
  if (!el || !isValidGrid.value || isRevealPending.value) return
  const target = revealKey.value
  const anchor = anchorAt(focusPoint(el), {
    scrollTop: el.scrollTop,
    rowTop: rowTop.value,
    rowPitch: rowPitch.value,
    cols: prevCols,
    ...trackGeometry(el, prevCols)
  })
  await nextTick()
  updateItemSize()
  await nextTick()
  if (revealKey.value !== target) return
  el.scrollTop = scrollTopFor(anchor, nextCols, {
    rowTop: rowTop.value,
    rowPitch: rowPitch.value
  })
})

watch([state, metrics], revealItem, { flush: 'post' })
watch([() => gridStyle, () => items, revealKey], updateItemSize, {
  flush: 'post'
})
watchDebounced([width, height], updateItemSize, {
  debounce: resizeDebounce,
  flush: 'post'
})
</script>
