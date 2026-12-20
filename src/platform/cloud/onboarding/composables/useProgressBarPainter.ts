import { useRafFn } from '@vueuse/core'
import { clamp } from 'es-toolkit'
import { toValue, watch } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

interface SlideProgressInput {
  currentTime: number
  duration: number
  elapsedMs: number
  fallbackMs: number
}

export function slideProgress({
  currentTime,
  duration,
  elapsedMs,
  fallbackMs,
}: SlideProgressInput): number {
  const ratio =
    Number.isFinite(duration) && duration > 0
      ? currentTime / duration
      : elapsedMs / fallbackMs
  return clamp(ratio, 0, 1)
}

interface ProgressBarPainterOptions {
  target: MaybeRefOrGetter<HTMLElement | null | undefined>
  progress: () => number
  active: MaybeRefOrGetter<boolean>
}

export function useProgressBarPainter({
  target,
  progress,
  active,
}: ProgressBarPainterOptions): void {
  const paint = () => {
    const el = toValue(target)
    if (el) el.style.scale = `${clamp(progress(), 0, 1)} 1`
  }

  const { pause, resume } = useRafFn(paint, { immediate: false })

  watch(
    [() => toValue(active), () => toValue(target)],
    ([isActive, el]) => {
      pause()
      if (!el) return
      paint()
      if (isActive) resume()
    },
    { immediate: true },
  )
}
