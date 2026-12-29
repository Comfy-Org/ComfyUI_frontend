import type { AugmentedResultItem } from '@comfyorg/api-client/results/resultItem'
import { onScopeDispose } from 'vue'

import {
  canObserveVisibleRunImage,
  runImageOutput,
} from '@/platform/telemetry/runImageOutput'
import { useDialogStore } from '@/stores/dialogStore'
import { isModalOpen } from '@/utils/modalUtil'

type PendingImage = {
  image: AugmentedResultItem
  currentImage: () => AugmentedResultItem | undefined
  src: string
  stopTracking?: () => void
}

const blockedRechecks = new Set<() => void>()
const scheduledRechecks = new Set<() => void>()
const visibilityEvents = [
  'scroll',
  'transitionrun',
  'transitionend',
  'transitioncancel',
  'animationstart',
  'animationend',
  'animationcancel',
] as const
const visibilityMutationOptions: MutationObserverInit = {
  subtree: true,
  childList: true,
  attributes: true,
  attributeFilter: [
    'aria-hidden',
    'aria-modal',
    'class',
    'data-ghost',
    'data-preview-cover',
    'data-state',
    'data-translucent',
    'hidden',
    'inert',
    'open',
    'style',
  ],
}
let recheckFrame: number | undefined
let visibilityChanges: MutationObserver | undefined

function scheduleBlockedRechecks() {
  for (const recheck of blockedRechecks) scheduleRecheck(recheck)
}

function watchBlockedRechecks(recheck: () => void) {
  blockedRechecks.add(recheck)
  if (visibilityChanges) return
  visibilityChanges = new MutationObserver(scheduleBlockedRechecks)
  visibilityChanges.observe(document.body, visibilityMutationOptions)
  window.addEventListener('resize', scheduleBlockedRechecks)
  for (const event of visibilityEvents)
    document.addEventListener(event, scheduleBlockedRechecks, true)
}

function unwatchBlockedRechecks(recheck: () => void) {
  if (!blockedRechecks.delete(recheck)) return
  cancelRecheck(recheck)
  if (blockedRechecks.size) return
  visibilityChanges?.disconnect()
  visibilityChanges = undefined
  window.removeEventListener('resize', scheduleBlockedRechecks)
  for (const event of visibilityEvents)
    document.removeEventListener(event, scheduleBlockedRechecks, true)
}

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

type PreviewBounds = {
  left: number
  right: number
  top: number
  bottom: number
}

function uncoveredAreas(
  area: PreviewBounds,
  cover: DOMRectReadOnly,
): PreviewBounds[] {
  const left = Math.max(area.left, cover.left)
  const right = Math.min(area.right, cover.right)
  const top = Math.max(area.top, cover.top)
  const bottom = Math.min(area.bottom, cover.bottom)
  if (right <= left || bottom <= top) return []

  return [
    { ...area, right: left },
    { ...area, left: right },
    { left, right, top: area.top, bottom: top },
    { left, right, top: bottom, bottom: area.bottom },
  ].filter((bounds) => bounds.right > bounds.left && bounds.bottom > bounds.top)
}

function reachesPreview(image: HTMLImageElement, hit: Element | null): boolean {
  return hit !== null && (hit === image || hit === image.parentElement)
}

const transparentPreviewHitSelector =
  '.lg-node[data-translucent], [data-preview-passthrough]'

function previewHitAt(image: HTMLImageElement, x: number, y: number) {
  const document = image.ownerDocument
  const topHit = document.elementFromPoint(x, y)
  if (
    !topHit ||
    reachesPreview(image, topHit) ||
    !topHit.closest(transparentPreviewHitSelector)
  )
    return topHit

  return (
    document
      .elementsFromPoint(x, y)
      .find(
        (hit) =>
          reachesPreview(image, hit) ||
          !hit.closest(transparentPreviewHitSelector),
      ) ?? null
  )
}

function hasExposedCorner(image: HTMLImageElement, area: PreviewBounds) {
  for (const inset of [0.5, 2]) {
    const xInset = Math.min(inset, (area.right - area.left) / 2)
    const yInset = Math.min(inset, (area.bottom - area.top) / 2)
    const xs = [area.left + xInset, area.right - xInset]
    const ys = [area.top + yInset, area.bottom - yInset]
    if (
      xs.some((x) =>
        ys.some((y) => reachesPreview(image, previewHitAt(image, x, y))),
      )
    )
      return true
  }
  return false
}

function hasExposedSample(
  image: HTMLImageElement,
  {
    boundingClientRect: bounds,
    intersectionRect: clip,
  }: IntersectionObserverEntry,
): boolean {
  const scale = Math.min(
    bounds.width / image.naturalWidth,
    bounds.height / image.naturalHeight,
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

  const areas = [{ left, right, top, bottom }]

  for (let probe = 0; probe < 16; probe++) {
    const area = areas.shift()
    if (!area) break
    const x = (area.left + area.right) / 2
    const y = (area.top + area.bottom) / 2
    const hit = previewHitAt(image, x, y)
    if (reachesPreview(image, hit)) return true
    if (probe === 0 && hasExposedCorner(image, area)) return true
    if (hit) areas.push(...uncoveredAreas(area, hit.getBoundingClientRect()))
  }
  return false
}

const paintedCoverSelector =
  '[data-preview-cover], [style*="pointer-events"], .pointer-events-none[class*="bg-"]'
const interactionProbeSelector = '.lg-node[inert], .lg-node.pointer-events-none'

function hasOpaqueBackground(element: Element) {
  const style = getComputedStyle(element)
  const color = style.backgroundColor
  if (
    style.pointerEvents !== 'none' ||
    style.visibility !== 'visible' ||
    style.backgroundClip !== 'border-box' ||
    !color.endsWith(')') ||
    color.startsWith('rgba(') ||
    color.includes('/')
  )
    return false

  return (
    element.checkVisibility({
      opacityProperty: true,
      visibilityProperty: true,
    }) && hasOpaqueAncestors(element)
  )
}

function hasOpaqueAncestors(element: Element) {
  for (
    let layer: Element | null = element;
    layer;
    layer = layer.parentElement
  ) {
    const { opacity, filter, maskImage } = getComputedStyle(layer)
    if (opacity !== '1' || filter !== 'none' || maskImage !== 'none')
      return false
  }
  return true
}

function overlaps(element: Element, clip: DOMRectReadOnly) {
  const rect = element.getBoundingClientRect()
  return (
    rect.left < clip.right &&
    rect.right > clip.left &&
    rect.top < clip.bottom &&
    rect.bottom > clip.top
  )
}

function probeImageExposure(
  image: HTMLImageElement,
  entry: IntersectionObserverEntry,
) {
  const document = image.ownerDocument
  const clip = entry.intersectionRect
  const covers = Array.from(document.querySelectorAll(paintedCoverSelector))
    .filter((element) => !element.contains(image) && overlaps(element, clip))
    .filter(hasOpaqueBackground)
  const graphNodes = Array.from(
    document.querySelectorAll<HTMLElement>(interactionProbeSelector),
  ).filter((node) => node.contains(image) || overlaps(node, clip))
  if (!covers.length && !graphNodes.length)
    return hasExposedSample(image, entry)

  const pointerOverrides = new Map(
    [
      ...covers,
      ...graphNodes.filter((node) => node.matches('.pointer-events-none')),
    ]
      .filter(
        (element) =>
          element instanceof HTMLElement || element instanceof SVGElement,
      )
      .map((element) => [element, element.getAttribute('style')] as const),
  )
  const inertOverrides = graphNodes.flatMap((node) => {
    const inert = node.getAttribute('inert')
    return inert === null ? [] : [[node, inert] as const]
  })

  const observer = visibilityChanges
  if (observer?.takeRecords().length) scheduleBlockedRechecks()
  observer?.disconnect()
  try {
    for (const [element, style] of pointerOverrides) {
      if (style === null) element.setAttribute('style', 'pointer-events: auto')
      else element.style.pointerEvents = 'auto'
    }
    for (const [node] of inertOverrides) node.inert = false
    return hasExposedSample(image, entry)
  } finally {
    for (const [element, style] of pointerOverrides) {
      if (style === null) element.removeAttribute('style')
      else element.setAttribute('style', style)
    }
    for (const [node, inert] of inertOverrides)
      node.setAttribute('inert', inert)
    observer?.observe(document.body, visibilityMutationOptions)
  }
}

function hasOverlappingMotion(
  image: HTMLImageElement,
  bounds: DOMRectReadOnly,
) {
  if (
    !Reflect.has(image.ownerDocument, 'getAnimations') ||
    typeof KeyframeEffect === 'undefined'
  )
    return false
  return image.ownerDocument.getAnimations().some(({ effect, playState }) => {
    if (playState !== 'running' || !(effect instanceof KeyframeEffect))
      return false
    const target = effect.target
    if (!target) return false
    if (target.contains(image)) return true
    return overlaps(target, bounds)
  })
}

function intersectsVisibleViewport(entry: IntersectionObserverEntry) {
  return document.visibilityState === 'visible' && entry.isIntersecting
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
    if (!blocked.size) unwatchBlockedRechecks(recheckBlocked)
    if (!pending.size)
      document.removeEventListener('visibilitychange', reobserveOnVisible)
  }

  function observeExposure(
    element: HTMLImageElement,
    candidate: PendingImage,
    entry: IntersectionObserverEntry,
  ) {
    const hitTestBlocked = isModalOpen(dialogs.dialogStack.length)
    if (
      hitTestBlocked ||
      !element.checkVisibility({
        opacityProperty: true,
        visibilityProperty: true,
      }) ||
      !probeImageExposure(element, entry)
    ) {
      blocked.add(element)
      watchBlockedRechecks(recheckBlocked)
      if (
        !hitTestBlocked &&
        hasOverlappingMotion(element, entry.intersectionRect)
      )
        scheduleRecheck(recheckBlocked)
      return
    }
    stop(element)
    runImageOutput.observeVisibleImage(candidate.image)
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
      if (intersectsVisibleViewport(entry))
        observeExposure(element, candidate, entry)
    }
    if (!blocked.size) unwatchBlockedRechecks(recheckBlocked)
  }

  function isCurrentImage(
    element: HTMLImageElement,
    candidate: PendingImage,
  ): boolean {
    return (
      element.isConnected &&
      runImageOutput.isSameTrackedImage(
        candidate.image,
        candidate.currentImage(),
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
    currentImage: () => AugmentedResultItem | undefined,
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
      src: element.currentSrc,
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
      threshold: [0, 0.001],
    })
    stop(element)
    if (!pending.size)
      document.addEventListener('visibilitychange', reobserveOnVisible)
    pending.set(element, candidate)
    candidate.stopTracking = runImageOutput.watchTrackedImage(image, () =>
      stop(element),
    )
    reobserve(element)
  }

  return observeImage
}
