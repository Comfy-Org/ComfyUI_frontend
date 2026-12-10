import { onScopeDispose } from 'vue'
import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import {
  canObserveVisibleRunImage,
  runImageOutput
} from '@/platform/telemetry/runImageOutput'
import { useDialogStore } from '@/stores/dialogStore'
import { isModalOpen } from '@/utils/modalUtil'

type PendingImage = {
  image: AugmentedResultItem
  currentImage: () => AugmentedResultItem | undefined
  src: string
  stopTracking?: () => void
}

const scheduledRechecks = new Set<() => void>()
let recheckFrame: number | undefined

function scheduleRecheck(recheck: () => void) {
  scheduledRechecks.add(recheck)
  recheckFrame ??= requestAnimationFrame(() => {
    recheckFrame = undefined
    const callbacks = [...scheduledRechecks]
    scheduledRechecks.clear()
    for (const callback of callbacks) callback()
  })
}

function cancelRecheck(recheck: () => void) {
  scheduledRechecks.delete(recheck)
  if (scheduledRechecks.size || recheckFrame === undefined) return
  cancelAnimationFrame(recheckFrame)
  recheckFrame = undefined
}

function hasExposedSample(
  image: HTMLImageElement,
  {
    boundingClientRect: bounds,
    intersectionRect: clip
  }: IntersectionObserverEntry
): boolean {
  const scale = Math.min(
    bounds.width / image.naturalWidth,
    bounds.height / image.naturalHeight
  )
  const width = image.naturalWidth * scale
  const height = image.naturalHeight * scale
  const imageLeft = bounds.left + (bounds.width - width) / 2
  const imageTop = bounds.top + (bounds.height - height) / 2
  const left = Math.max(clip.left, imageLeft)
  const top = Math.max(clip.top, imageTop)
  const right = Math.min(clip.right, imageLeft + width)
  const bottom = Math.min(clip.bottom, imageTop + height)
  if (right <= left || bottom <= top) return false

  const samples = [
    [0.5, 0.5],
    [0.1, 0.1],
    [0.9, 0.1],
    [0.1, 0.9],
    [0.9, 0.9]
  ] as const
  const parent = image.parentElement
  return samples.some(([x, y]) => {
    const hit = image.ownerDocument.elementFromPoint(
      left + x * (right - left),
      top + y * (bottom - top)
    )
    return hit !== null && (hit === image || hit === parent)
  })
}

export function useVisibleRunImage() {
  const pending = new Map<HTMLImageElement, PendingImage>()
  const blocked = new Set<HTMLImageElement>()
  let observer: IntersectionObserver | undefined
  let disposed = false
  const dialogs = useDialogStore()

  function reobserve(element: HTMLImageElement) {
    observer?.unobserve(element)
    observer?.observe(element)
  }

  function recheckBlocked() {
    for (const element of blocked) reobserve(element)
  }

  function reobserveOnVisible() {
    if (document.visibilityState !== 'visible') return
    for (const element of pending.keys()) reobserve(element)
  }

  function stop(element: HTMLImageElement) {
    pending.get(element)?.stopTracking?.()
    pending.delete(element)
    blocked.delete(element)
    observer?.unobserve(element)
    if (!blocked.size) cancelRecheck(recheckBlocked)
    if (!pending.size)
      document.removeEventListener('visibilitychange', reobserveOnVisible)
  }

  function observeIntersections(entries: IntersectionObserverEntry[]) {
    if (!canObserveVisibleRunImage()) return
    for (const entry of entries) {
      const element = entry.target
      if (!(element instanceof HTMLImageElement)) continue
      const candidate = pending.get(element)
      if (!candidate) continue
      blocked.delete(element)
      if (
        !isCurrentImage(element, candidate) ||
        !runImageOutput.hasTrackedImage(candidate.image)
      ) {
        stop(element)
        continue
      }
      if (
        document.visibilityState !== 'visible' ||
        !entry.isIntersecting ||
        entry.intersectionRect.width <= 0 ||
        entry.intersectionRect.height <= 0
      )
        continue
      if (
        !element.checkVisibility({
          opacityProperty: true,
          visibilityProperty: true
        }) ||
        isModalOpen(dialogs.dialogStack.length) ||
        !hasExposedSample(element, entry)
      ) {
        blocked.add(element)
        scheduleRecheck(recheckBlocked)
        continue
      }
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

  onScopeDispose(() => {
    disposed = true
    for (const element of pending.keys()) stop(element)
    observer?.disconnect()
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
    const candidate: PendingImage = {
      image,
      currentImage,
      src: element.currentSrc
    }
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
    stop(element)
    if (!pending.size)
      document.addEventListener('visibilitychange', reobserveOnVisible)
    pending.set(element, candidate)
    candidate.stopTracking = runImageOutput.watchTrackedImage(image, () =>
      stop(element)
    )
    reobserve(element)
  }

  return observeImage
}
