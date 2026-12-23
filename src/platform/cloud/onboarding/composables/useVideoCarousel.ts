import {
  useDocumentVisibility,
  useIntersectionObserver,
  usePreferredReducedMotion,
  useTimeoutFn,
} from '@vueuse/core'
import { computed, ref, watch } from 'vue'
import type { ComponentPublicInstance, ShallowRef } from 'vue'

import { slideProgress } from '@/platform/cloud/onboarding/composables/useProgressBarPainter'
import { wrapIndex } from '@/utils/mathUtil'

const DEFAULT_FALLBACK_MS = 6000

interface VideoCarouselOptions {
  count: number
  root: Readonly<ShallowRef<HTMLElement | null>>
  fallbackMs?: number
}

export function useVideoCarousel({
  count,
  root,
  fallbackMs = DEFAULT_FALLBACK_MS,
}: VideoCarouselOptions) {
  const activeIndex = ref(0)
  const failedIndices = ref(new Set<number>())
  const isPlaying = ref(false)
  const videoEls = ref<(HTMLVideoElement | null)[]>([])

  const isVisible = ref(true)
  useIntersectionObserver(root, ([entry]) => {
    isVisible.value = entry.isIntersecting
  })

  const documentVisibility = useDocumentVisibility()
  const motionPreference = usePreferredReducedMotion()

  const shouldPlay = computed(
    () =>
      motionPreference.value !== 'reduce' &&
      isVisible.value &&
      documentVisibility.value !== 'hidden' &&
      !failedIndices.value.has(activeIndex.value),
  )

  const setVideoRef = (
    index: number,
    el: Element | ComponentPublicInstance | null,
  ) => {
    videoEls.value[index] = el instanceof HTMLVideoElement ? el : null
  }
  const activeVideo = computed(() => videoEls.value[activeIndex.value] ?? null)

  const lastStep = ref<1 | -1>(1)

  const step = (delta: 1 | -1) => {
    if (count === 0) return
    if (failedIndices.value.size >= count) failedIndices.value = new Set()

    let candidate = activeIndex.value
    for (let attempt = 0; attempt < count; attempt++) {
      candidate = wrapIndex(candidate + delta, count)
      if (!failedIndices.value.has(candidate)) break
    }
    lastStep.value = delta
    activeIndex.value = candidate
  }

  const goToNextSlide = () => step(1)
  const goToPreviousSlide = () => step(-1)

  const forActiveSlide = (handle: () => void) => (index: number) => {
    if (index === activeIndex.value) handle()
  }

  let slideStartedAt = performance.now()

  watch(activeIndex, () => {
    slideStartedAt = performance.now()
    isPlaying.value = false
    const incoming = activeVideo.value
    if (incoming) incoming.currentTime = 0
  })

  const pauseInactiveVideos = () => {
    for (const [index, video] of videoEls.value.entries()) {
      if (video && index !== activeIndex.value) video.pause()
    }
  }

  watch(
    [shouldPlay, activeVideo],
    ([mayPlay, video]) => {
      pauseInactiveVideos()
      if (!video) return
      if (!mayPlay) {
        video.pause()
        return
      }
      void video.play().catch(() => {})
    },
    { immediate: true },
  )

  const { start: startWatchdog, stop: stopWatchdog } = useTimeoutFn(
    goToNextSlide,
    fallbackMs,
    { immediate: false },
  )

  const armWatchdog = () => {
    stopWatchdog()
    if (count > 1 && shouldPlay.value) startWatchdog()
  }

  watch([isPlaying, activeIndex, shouldPlay], armWatchdog, { immediate: true })

  const nextIndex = computed(() =>
    count > 1 ? wrapIndex(activeIndex.value + 1, count) : -1,
  )

  return {
    activeIndex,
    lastStep,
    setVideoRef,
    isCarouselActive: computed(() => shouldPlay.value || isPlaying.value),
    next: goToNextSlide,
    previous: goToPreviousSlide,
    onPlaying: forActiveSlide(() => {
      isPlaying.value = true
    }),
    onStalled: forActiveSlide(() => {
      isPlaying.value = false
    }),
    onEnded: forActiveSlide(goToNextSlide),
    onProgress: forActiveSlide(armWatchdog),
    onError: (index: number) => {
      if (failedIndices.value.has(index)) return
      failedIndices.value = new Set(failedIndices.value).add(index)
      if (index === activeIndex.value) goToNextSlide()
    },
    preloadFor: (index: number): 'auto' | 'none' =>
      index === activeIndex.value ||
      (isPlaying.value && index === nextIndex.value)
        ? 'auto'
        : 'none',
    progress: () =>
      slideProgress({
        currentTime: activeVideo.value?.currentTime ?? 0,
        duration: activeVideo.value?.duration ?? Number.NaN,
        elapsedMs: performance.now() - slideStartedAt,
        fallbackMs,
      }),
  }
}
