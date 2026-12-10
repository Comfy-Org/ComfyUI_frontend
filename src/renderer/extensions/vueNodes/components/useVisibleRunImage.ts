import { useEventListener } from '@vueuse/core'
import { computed, onScopeDispose, watch } from 'vue'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import {
  canObserveVisibleRunImage,
  runImageOutput
} from '@/platform/telemetry/runImageOutput'
import { useDialogStore } from '@/stores/dialogStore'

type PendingImage = {
  image: AugmentedResultItem
  currentImage: () => AugmentedResultItem | undefined
  src: string
}

export function useVisibleRunImage() {
  const pending = new Map<HTMLImageElement, PendingImage>()
  let observer: IntersectionObserver | undefined
  let disposed = false
  const dialogs = useDialogStore()
  const dialogOpen = computed(() =>
    dialogs.dialogStack.some(({ visible }) => visible)
  )

  function stop(element: HTMLImageElement) {
    pending.delete(element)
    observer?.unobserve(element)
  }

  function observeIntersections(entries: IntersectionObserverEntry[]) {
    if (!canObserveVisibleRunImage()) return
    for (const entry of entries) {
      const element = entry.target
      if (!(element instanceof HTMLImageElement)) continue
      const candidate = pending.get(element)
      if (!candidate) continue
      if (
        !isCurrentImage(element, candidate) ||
        !runImageOutput.hasTrackedImage(candidate.image)
      ) {
        stop(element)
        continue
      }
      if (
        dialogOpen.value ||
        document.visibilityState !== 'visible' ||
        !entry.isIntersecting ||
        entry.intersectionRect.width <= 0 ||
        entry.intersectionRect.height <= 0 ||
        !element.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true
        })
      )
        continue
      stop(element)
      runImageOutput.observeVisibleImage(candidate.image)
    }
  }

  function isCurrentImage(
    element: HTMLImageElement,
    candidate: PendingImage
  ): boolean {
    return (
      element.isConnected &&
      runImageOutput.isSameTrackedImage(
        candidate.image,
        candidate.currentImage()
      ) &&
      element.currentSrc === candidate.src &&
      element.complete &&
      element.naturalWidth > 0 &&
      element.naturalHeight > 0
    )
  }

  function reobserveVisiblePreviews() {
    if (dialogOpen.value || document.visibilityState !== 'visible') return
    for (const element of pending.keys()) {
      observer?.unobserve(element)
      observer?.observe(element)
    }
  }

  useEventListener(document, 'visibilitychange', reobserveVisiblePreviews)
  watch(dialogOpen, reobserveVisiblePreviews, { flush: 'post' })

  onScopeDispose(() => {
    disposed = true
    observer?.disconnect()
    pending.clear()
  })

  async function observeImage(
    element: HTMLImageElement,
    image: AugmentedResultItem | undefined,
    currentImage: () => AugmentedResultItem | undefined
  ): Promise<void> {
    if (
      !image ||
      !runImageOutput.hasTrackedImage(image) ||
      !canObserveVisibleRunImage()
    )
      return
    const candidate = { image, currentImage, src: element.currentSrc }
    if (!isCurrentImage(element, candidate)) return
    try {
      await element.decode()
    } catch {
      return
    }
    if (
      disposed ||
      !isCurrentImage(element, candidate) ||
      !runImageOutput.hasTrackedImage(image)
    )
      return
    observer ??= new IntersectionObserver(observeIntersections, {
      threshold: [0, 0.001]
    })
    pending.set(element, candidate)
    observer.unobserve(element)
    observer.observe(element)
  }

  return observeImage
}
