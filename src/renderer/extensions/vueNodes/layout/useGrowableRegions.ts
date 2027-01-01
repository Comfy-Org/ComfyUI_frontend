import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { useEventListener } from '@vueuse/core'
import { clamp, sumBy } from 'es-toolkit'
import type { ComputedRef, InjectionKey } from 'vue'

import { useTransformState } from '@/renderer/core/layout/transform/useTransformState'
import { fitImageGridHeight } from '@/renderer/extensions/vueNodes/components/imagePreviewLayout'
import { useWidgetHeightStore } from '@/stores/widgetHeightStore'

const USER_HEIGHT_PROBE = '--user-height-probe'
const NODE_FLOOR = ['--node-height']
const REGION_FLOOR = ['--node-height', USER_HEIGHT_PROBE]

interface GrowableRegions {
  heightOf: (name: string) => number | undefined
  handle: ComputedRef<
    ReturnType<typeof useGrowableRegions>['handle'] | undefined
  >
}

export const growableRegionsKey: InjectionKey<GrowableRegions> =
  Symbol('growableRegions')

/** A grid track at the user's height that collapses to its content minimum only while a region measures its floor. */
export function userHeightTrack(height: number): string {
  return `minmax(min-content, min(var(${USER_HEIGHT_PROBE}, ${height}px), ${height}px))`
}

function withCollapsedHeights<T>(
  nodeElement: HTMLElement,
  properties: readonly string[],
  read: () => T,
): T {
  const saved = properties.map((property) =>
    nodeElement.style.getPropertyValue(property),
  )
  for (const property of properties)
    nodeElement.style.setProperty(property, '0px')
  const result = read()
  properties.forEach((property, index) =>
    nodeElement.style.setProperty(property, saved[index]),
  )
  return result
}

interface MediaFit {
  element: HTMLElement
  aspectRatioAt: (minHeight: number) => number
}

function mediaAspectRatio(element: HTMLImageElement | HTMLVideoElement) {
  const [width, height] =
    element instanceof HTMLVideoElement
      ? [element.videoWidth, element.videoHeight]
      : [element.naturalWidth, element.naturalHeight]
  return width && height ? width / height : undefined
}

function soleMediaFit(region: HTMLElement): MediaFit | undefined {
  if (region.querySelector('[data-image-preview-grid]')) return undefined
  const overlay = region.querySelector<HTMLElement>('[data-media-overlay]')
  const media = (overlay ?? region).querySelectorAll<
    HTMLImageElement | HTMLVideoElement
  >('img, video')
  if (overlay) {
    const ratios = Array.from(media, mediaAspectRatio).filter(
      (ratio) => ratio !== undefined,
    )
    return ratios.length
      ? { element: overlay, aspectRatioAt: () => Math.min(...ratios) }
      : undefined
  }
  if (media.length !== 1) return undefined
  const [element] = media
  const ratio = mediaAspectRatio(element)
  return ratio ? { element, aspectRatioAt: () => ratio } : undefined
}

function px(value: string) {
  return Number.parseFloat(value) || 0
}

function imageGridFit(region: HTMLElement): MediaFit | undefined {
  const element = region.querySelector<HTMLElement>('[data-image-preview-grid]')
  if (!element) return undefined
  return {
    element,
    aspectRatioAt(minHeight) {
      const style = getComputedStyle(element)
      const paddingX = px(style.paddingLeft) + px(style.paddingRight)
      const paddingY = px(style.paddingTop) + px(style.paddingBottom)
      const height = fitImageGridHeight({
        count: Number(element.dataset.count),
        columns: Number(element.dataset.columns),
        aspectRatio: Number(element.dataset.thumbnailAspectRatio),
        width: element.clientWidth - paddingX,
        gap: px(style.rowGap),
        minHeight: minHeight - paddingY,
      })
      return element.offsetWidth / (height + paddingY)
    },
  }
}

const TEXT_FIT_MIN_LINES = 3
const TEXT_FIT_MAX_LINES = 30

function boundedTextHeight(element: HTMLElement) {
  const style = getComputedStyle(element)
  const borders = px(style.borderTopWidth) + px(style.borderBottomWidth)
  const padding = px(style.paddingTop) + px(style.paddingBottom)
  const lineHeight =
    Number.parseFloat(style.lineHeight) || px(style.fontSize) * 1.2
  return clamp(
    element.scrollHeight + borders,
    TEXT_FIT_MIN_LINES * lineHeight + padding + borders,
    TEXT_FIT_MAX_LINES * lineHeight + padding + borders,
  )
}

function textFitHeight(textarea: HTMLTextAreaElement) {
  const probe = document.createElement('textarea')
  probe.className = textarea.className
  probe.value = textarea.value.trimEnd()
  Object.assign(probe.style, {
    position: 'absolute',
    visibility: 'hidden',
    flex: 'none',
    minHeight: '0px',
    height: '0px',
    width: `${textarea.offsetWidth}px`,
  })
  textarea.after(probe)
  const height = boundedTextHeight(probe)
  probe.remove()
  return height
}

interface RegionTarget {
  nodeElement: HTMLElement
  region: HTMLElement
  key: string
  declaredMinHeight?: number
}

interface FitOptions {
  widen?: boolean
}

interface RegionBounds {
  minHeight?: number
  maxHeight?: number
}

type FitMediaRegion = Omit<RegionTarget, 'nodeElement'> & MediaFit

interface TextFit {
  region: HTMLElement
  height: number
}

interface MediaFitPlan {
  width: number
  nodeHeight: number
  regionHeights: Array<[key: string, height: number | undefined]>
  heightPerWidth: number
}

interface NodeSize {
  width: number
  height: number
}

function mediaRegionsIn(nodeElement: HTMLElement): FitMediaRegion[] {
  return Array.from(
    nodeElement.querySelectorAll<HTMLElement>('[data-media-region]'),
  ).flatMap((region) => {
    const key = region.dataset.mediaRegion
    const media = soleMediaFit(region) ?? imageGridFit(region)
    return key && media ? [{ key, region, ...media }] : []
  })
}

function withNodeWidth<T>(
  nodeElement: HTMLElement,
  width: number,
  read: () => T,
): T {
  const saved = nodeElement.style.getPropertyValue('--node-width')
  nodeElement.style.setProperty('--node-width', `${width}px`)
  const result = read()
  nodeElement.style.setProperty('--node-width', saved)
  return result
}

/** Sizes the growable regions inside the element matching `rootSelector`, each named by its widget or preview and holding the user's height in {@link useWidgetHeightStore}. */
export function useGrowableRegions({
  regionId,
  resizeNode,
  onCommit,
  rootSelector = '[data-node-id]',
}: {
  regionId: (name: string) => WidgetId | undefined
  resizeNode: (height: number, width?: number) => void
  onCommit: () => void
  rootSelector?: string
}) {
  const transformState = useTransformState()
  const heightStore = useWidgetHeightStore()

  function closestNodeElement(event: Event) {
    const handle = event.currentTarget
    if (!(handle instanceof HTMLElement)) return undefined
    const nodeElement = handle.closest<HTMLElement>(rootSelector)
    return nodeElement ? { handle, nodeElement } : undefined
  }

  function regionAt(event: Event, key: string, declaredMinHeight?: number) {
    const target = closestNodeElement(event)
    const region = target?.handle.parentElement
    return target && region
      ? { ...target, region, key, declaredMinHeight }
      : undefined
  }

  function heightOf(name: string) {
    const id = regionId(name)
    return id ? heightStore.get(id)?.height : undefined
  }

  function setHeight(name: string, height: number | undefined) {
    const id = regionId(name)
    if (id)
      heightStore.set(
        id,
        height === undefined ? undefined : { height: Math.round(height) },
      )
  }

  function fitNodeHeight(nodeElement: HTMLElement, text?: TextFit) {
    const { nodeHeight, textGrowth } = withCollapsedHeights(
      nodeElement,
      NODE_FLOOR,
      () => ({
        nodeHeight: nodeElement.offsetHeight,
        textGrowth: text ? text.height - text.region.offsetHeight : 0,
      }),
    )
    resizeNode(nodeHeight + textGrowth)
  }

  function textFitOf(
    nodeElement: HTMLElement,
    widget?: RegionBounds & { name: string },
  ) {
    const target =
      widget && widgetAt(nodeElement, widget.name, widget.minHeight)
    const text = target && regionText(target.region)
    return target && text
      ? {
          region: target.region,
          height: fittedTextHeight(target, text),
        }
      : undefined
  }

  /** Fits the node to its media and, when given, to the text of `textWidget`, in one resize. */
  function fitNode(
    nodeElement: HTMLElement,
    {
      widen = true,
      textWidget,
    }: FitOptions & { textWidget?: RegionBounds & { name: string } } = {},
  ) {
    const text = textFitOf(nodeElement, textWidget)
    const mediaRegions = mediaRegionsIn(nodeElement)
    if (mediaRegions.length)
      fitMedia(nodeElement, mediaRegions, {
        widen,
        nodeHeightProperties: NODE_FLOOR,
        text,
      })
    else fitNodeHeight(nodeElement, text)
    onCommit()
  }

  /**
   * The node size nearest `size` at which the regions named `names` show their
   * media without gaps, following the axis that moved further from `start`;
   * stores those regions' heights. Undefined when none of them shows media.
   */
  function fitMediaSize(
    nodeElement: HTMLElement,
    names: readonly string[],
    size: NodeSize,
    start: NodeSize = size,
  ): NodeSize | undefined {
    const regions = mediaRegionsIn(nodeElement).filter(({ key }) =>
      names.includes(key),
    )
    if (!regions.length) return undefined
    const planAt = (width: number) =>
      withNodeWidth(nodeElement, width, () =>
        planMediaFit(nodeElement, regions, NODE_FLOOR, false),
      )
    const atWidth = planAt(size.width)
    const followsHeight =
      Math.abs(size.height - start.height) > Math.abs(size.width - start.width)
    const plan = followsHeight
      ? planAt(
          atWidth.width +
            (size.height - atWidth.nodeHeight) / atWidth.heightPerWidth,
        )
      : atWidth
    for (const [key, height] of plan.regionHeights) setHeight(key, height)
    return { width: plan.width, height: plan.nodeHeight }
  }

  function start(
    event: PointerEvent,
    name: string,
    { minHeight: declaredMinHeight, maxHeight = Infinity }: RegionBounds = {},
  ) {
    if (event.button !== 0) return
    const target = regionAt(event, name, declaredMinHeight)
    if (!target) return
    const { handle, nodeElement, region, key } = target

    const startHeight = region.offsetHeight
    const minHeight =
      declaredMinHeight ??
      withCollapsedHeights(nodeElement, REGION_FLOOR, () => region.offsetHeight)
    const startNodeHeight = nodeElement.offsetHeight
    const startY = event.clientY

    handle.setPointerCapture(event.pointerId)
    const stopMove = useEventListener(handle, 'pointermove', (move) => {
      const deltaY = (move.clientY - startY) / (transformState.camera.z || 1)
      const height = clamp(startHeight + deltaY, minHeight, maxHeight)
      setHeight(key, height)
      resizeNode(startNodeHeight + height - startHeight)
    })
    const stopRelease = useEventListener(handle, 'lostpointercapture', () => {
      stopMove()
      stopRelease()
      onCommit()
    })
  }

  function fitMedia(
    nodeElement: HTMLElement,
    regions: FitMediaRegion[],
    {
      widen = true,
      nodeHeightProperties = [],
      text,
    }: FitOptions & {
      nodeHeightProperties?: readonly string[]
      text?: TextFit
    } = {},
  ) {
    const { width, nodeHeight, regionHeights } = planMediaFit(
      nodeElement,
      regions,
      nodeHeightProperties,
      widen,
      text,
    )
    for (const [key, height] of regionHeights) setHeight(key, height)
    resizeNode(nodeHeight, widen ? width : undefined)
  }

  function planMediaFit(
    nodeElement: HTMLElement,
    regions: FitMediaRegion[],
    nodeHeightProperties: readonly string[],
    widen: boolean,
    text?: TextFit,
  ): MediaFitPlan {
    const { minNodeHeight, media } = withCollapsedHeights(
      nodeElement,
      REGION_FLOOR,
      () => ({
        minNodeHeight: nodeElement.offsetHeight,
        media: regions.map((region) => {
          const minHeight = region.element.offsetHeight
          return {
            ...region,
            minHeight,
            aspectRatio: region.aspectRatioAt(minHeight),
          }
        }),
      }),
    )
    const widthGrowth = widen
      ? Math.max(
          0,
          ...media.map(
            ({ element, minHeight, aspectRatio }) =>
              minHeight * aspectRatio - element.offsetWidth,
          ),
        )
      : 0
    const width = nodeElement.offsetWidth + widthGrowth
    const fitted = media.map((item) => ({
      ...item,
      height: Math.max(
        item.minHeight,
        (item.element.offsetWidth + widthGrowth) / item.aspectRatio,
      ),
    }))
    const filling = fitted.find(({ region }) =>
      region.hasAttribute('data-media-fills-node'),
    )
    if (filling)
      return {
        width,
        nodeHeight: minNodeHeight - filling.minHeight + filling.height,
        regionHeights: [[filling.key, undefined]],
        heightPerWidth: 1 / filling.aspectRatio,
      }
    const { nodeHeight, textGrowth, regionHeights } = withCollapsedHeights(
      nodeElement,
      nodeHeightProperties,
      () => ({
        nodeHeight: nodeElement.offsetHeight,
        textGrowth: text ? text.height - text.region.offsetHeight : 0,
        regionHeights: fitted.map(({ key, region, element, height }) => ({
          key,
          growth: height - element.offsetHeight,
          initial: region.offsetHeight,
        })),
      }),
    )
    return {
      width,
      nodeHeight:
        nodeHeight + textGrowth + sumBy(regionHeights, ({ growth }) => growth),
      regionHeights: regionHeights.map(({ key, growth, initial }) => [
        key,
        initial + growth,
      ]),
      heightPerWidth: sumBy(fitted, ({ aspectRatio }) => 1 / aspectRatio),
    }
  }

  function fittedTextHeight(
    { nodeElement, region, declaredMinHeight }: RegionTarget,
    text: HTMLElement,
  ) {
    const { minHeight, textHeight } = withCollapsedHeights(
      nodeElement,
      REGION_FLOOR,
      () => ({
        minHeight: declaredMinHeight ?? region.offsetHeight,
        textHeight:
          text instanceof HTMLTextAreaElement
            ? textFitHeight(text)
            : boundedTextHeight(text),
      }),
    )
    return Math.max(
      minHeight,
      region.offsetHeight + textHeight - text.offsetHeight,
    )
  }

  function fitText(target: RegionTarget, text: HTMLElement) {
    const { nodeElement, region, key } = target
    const height = fittedTextHeight(target, text)
    setHeight(key, height)
    resizeNode(nodeElement.offsetHeight + height - region.offsetHeight)
  }

  function regionText(region: HTMLElement) {
    return (
      region.querySelector<HTMLElement>('[data-markdown-preview]') ??
      region.querySelector('textarea')
    )
  }

  function resetRegion(target: RegionTarget, options?: FitOptions) {
    const text = regionText(target.region)
    const media = text ? undefined : soleMediaFit(target.region)
    if (text) fitText(target, text)
    else if (media)
      fitMedia(target.nodeElement, [{ ...target, ...media }], options)
    else if (regionId(target.key)) setHeight(target.key, undefined)
    else fitNodeHeight(target.nodeElement)
    onCommit()
  }

  function reset(event: MouseEvent, name: string, minHeight?: number) {
    const target = regionAt(event, name, minHeight)
    if (target) resetRegion(target)
  }

  function widgetAt(
    nodeElement: HTMLElement,
    name: string,
    minHeight?: number,
  ): RegionTarget | undefined {
    const region = nodeElement.querySelector<HTMLElement>(
      `[data-widget-name="${CSS.escape(name)}"]`,
    )
    return region
      ? { nodeElement, region, key: name, declaredMinHeight: minHeight }
      : undefined
  }

  function resetWidget(
    nodeElement: HTMLElement,
    name: string,
    minHeight?: number,
    options?: FitOptions,
  ) {
    const target = widgetAt(nodeElement, name, minHeight)
    if (target) resetRegion(target, options)
  }

  function fitWidgetText(
    nodeElement: HTMLElement,
    name: string,
    minHeight?: number,
  ) {
    const text = textFitOf(nodeElement, { name, minHeight })
    if (!text) return false
    fitNodeHeight(nodeElement, text)
    onCommit()
    return true
  }

  return {
    heightOf,
    fitNode,
    fitMediaSize,
    resetWidget,
    fitWidgetText,
    handle: { start, reset },
  }
}
