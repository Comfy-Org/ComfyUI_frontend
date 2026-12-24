import type { RangeValue } from '@comfyorg/graph-model/widgets'
import {
  denormalize,
  normalize,
} from '@comfyorg/shared-frontend-utils/mathUtil'
import { clamp } from 'es-toolkit'
import { onBeforeUnmount, ref } from 'vue'
import type { Ref } from 'vue'

type HandleType = 'min' | 'max' | 'midpoint'

interface UseRangeEditorOptions {
  trackRef: Ref<HTMLElement | null>
  modelValue: Ref<RangeValue>
  valueMin: Ref<number>
  valueMax: Ref<number>
  showMidpoint: Ref<boolean>
  contentInsetX?: Ref<number>
  handleCenterOffsetX?: Ref<number>
  onEditEnd?: () => void
}

export function useRangeEditor({
  trackRef,
  modelValue,
  valueMin,
  valueMax,
  showMidpoint,
  contentInsetX,
  handleCenterOffsetX,
  onEditEnd,
}: UseRangeEditorOptions) {
  const activeHandle = ref<HandleType | null>(null)
  let cleanupDrag: (() => void) | null = null

  function grabShiftFor(handle: HandleType | null): number {
    const offset = handleCenterOffsetX?.value ?? 0
    if (!Number.isFinite(offset)) return 0
    if (handle === 'min') return offset
    if (handle === 'max') return -offset
    return 0
  }

  function pointerToValue(
    e: PointerEvent,
    handle: HandleType | null = null,
  ): number {
    const el = trackRef.value
    if (!el) return valueMin.value
    const rect = el.getBoundingClientRect()
    const rawInset = contentInsetX?.value ?? 0
    const inset = Number.isFinite(rawInset)
      ? clamp(rawInset, 0, rect.width / 2)
      : 0
    const contentWidth = Math.max(rect.width - 2 * inset, 1)
    const normalized = clamp(
      (e.clientX + grabShiftFor(handle) - rect.left - inset) / contentWidth,
      0,
      1,
    )
    return denormalize(normalized, valueMin.value, valueMax.value)
  }

  function nearestHandle(value: number): HandleType {
    const { min, max, midpoint } = modelValue.value
    const dMin = Math.abs(value - min)
    const dMax = Math.abs(value - max)
    let best: HandleType = dMin <= dMax ? 'min' : 'max'
    const bestDist = Math.min(dMin, dMax)
    if (midpoint !== undefined && showMidpoint.value) {
      const midAbs = min + midpoint * (max - min)
      if (Math.abs(value - midAbs) < bestDist) {
        best = 'midpoint'
      }
    }
    return best
  }

  function updateValue(handle: HandleType, value: number) {
    const current = modelValue.value
    const clamped = clamp(value, valueMin.value, valueMax.value)

    if (handle === 'min') {
      modelValue.value = { ...current, min: Math.min(clamped, current.max) }
    } else if (handle === 'max') {
      modelValue.value = { ...current, max: Math.max(clamped, current.min) }
    } else {
      const range = current.max - current.min
      const midNorm =
        range > 0 ? normalize(clamped, current.min, current.max) : 0
      const midpoint = clamp(midNorm, 0, 1)
      modelValue.value = { ...current, midpoint }
    }
  }

  function handleTrackPointerDown(e: PointerEvent) {
    if (e.button !== 0) return
    startDrag(nearestHandle(pointerToValue(e)), e)
  }

  function startDrag(handle: HandleType, e: PointerEvent) {
    if (e.button !== 0) return
    cleanupDrag?.()

    const el = trackRef.value
    if (!el) return
    activeHandle.value = handle

    el.setPointerCapture(e.pointerId)

    const onMove = (ev: PointerEvent) => {
      if (!activeHandle.value) return
      updateValue(activeHandle.value, pointerToValue(ev, activeHandle.value))
    }

    const endDrag = () => {
      if (!activeHandle.value) return
      activeHandle.value = null
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerup', endDrag)
      el.removeEventListener('lostpointercapture', endDrag)
      cleanupDrag = null
      onEditEnd?.()
    }

    cleanupDrag = endDrag

    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerup', endDrag)
    el.addEventListener('lostpointercapture', endDrag)
  }

  onBeforeUnmount(() => {
    cleanupDrag?.()
  })

  return {
    handleTrackPointerDown,
    startDrag,
    activeHandle,
  }
}
