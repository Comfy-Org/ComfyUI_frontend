import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import {
  getEffectiveBrushSize,
  getEffectiveHardness,
} from '@comfyorg/mask-editor/brushUtils'
import { StrokeProcessor } from '@comfyorg/mask-editor/StrokeProcessor'
import { hexToRgb } from '@comfyorg/shared-frontend-utils/colorUtil'
import type { Point2D as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { useElementSize } from '@vueuse/core'
import type { MaybeRefOrGetter, Ref } from 'vue'
import { computed, onMounted, onUnmounted, ref, toValue, watch } from 'vue'

import { useLiveGraphNode } from '@/composables/useLiveGraphNode'
import { locateWidgetNode } from '@/composables/widgetHistoryScope'
import {
  isWidgetInputConnected,
  useWidgetInputImageUrl,
} from '@/composables/widgetInputSource'
import { setNodeWidgetValue } from '@/core/graph/widgets/nodeWidgetValues'
import { useCompositedTransform } from '@/renderer/core/layout/transform/useCompositedTransform'
import {
  captureCanvasRegion,
  clampCanvasRect,
  usePainterHistory,
} from '@/renderer/extensions/painter/composables/usePainterHistory'
import type { CanvasRect } from '@/renderer/extensions/painter/composables/usePainterHistory'
import { usePainterDraftStore } from '@/renderer/extensions/painter/painterDraftStore'
import type { PainterDraft } from '@/renderer/extensions/painter/painterDraftStore'
import { api } from '@/scripts/api'
import type { WidgetHistoryScope } from '@/stores/widgetHistoryStore'
import { useWidgetPreviewStore } from '@/stores/widgetPreviewStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

type PainterTool = 'brush' | 'eraser'

export const PAINTER_TOOLS: Record<string, PainterTool> = {
  BRUSH: 'brush',
  ERASER: 'eraser',
} as const

interface UsePainterOptions {
  widgetId: MaybeRefOrGetter<WidgetId>
  canvasEl: Ref<HTMLCanvasElement | null>
  cursorEl: Ref<HTMLElement | null>
  modelValue: Ref<string>
  historyScope?: () => WidgetHistoryScope | null
}

function capturePointerIfActive(e: PointerEvent): boolean {
  if (!(e.target instanceof HTMLElement)) return false
  try {
    e.target.setPointerCapture(e.pointerId)
    return true
  } catch {
    return false
  }
}

function releasePointerIfCaptured(e: PointerEvent): boolean {
  if (!(e.target instanceof HTMLElement)) return false
  try {
    e.target.releasePointerCapture(e.pointerId)
    return true
  } catch {
    return false
  }
}

export function usePainter(nodeId: NodeId, options: UsePainterOptions) {
  const {
    widgetId: id,
    canvasEl,
    cursorEl,
    modelValue,
    historyScope = () => null,
  } = options
  let canvasMask = ''
  let isMounted = false
  let awaitingDrawing = false
  let pendingMaskImage: HTMLImageElement | null = null
  let pendingDraftRestore: object | null = null

  const cursorVisible = ref(false)
  const { setTransform: setCursorTransform } = useCompositedTransform(cursorEl)

  let isDrawing = false
  let strokeProcessor: StrokeProcessor | null = null
  let lastPoint: Point | null = null

  let cachedRect: DOMRect | null = null

  let mainCtx: CanvasRenderingContext2D | null = null

  let strokeCanvas: HTMLCanvasElement | null = null
  let strokeCtx: CanvasRenderingContext2D | null = null

  let baseCanvas: HTMLCanvasElement | null = null
  let baseCtx: CanvasRenderingContext2D | null = null
  let hasBaseSnapshot = false

  let dirtyX0 = 0
  let dirtyY0 = 0
  let dirtyX1 = 0
  let dirtyY1 = 0
  let hasDirtyRect = false
  let strokeBounds: CanvasRect | null = null

  let strokeBrush: {
    radius: number
    effectiveRadius: number
    effectiveHardness: number
    hardness: number
    r: number
    g: number
    b: number
  } | null = null

  const litegraphNode = useLiveGraphNode(() => {
    const location = locateWidgetNode(toValue(id), nodeId)
    return location?.graph.getNodeById(location.nodeId)
  })

  const widgetValueStore = useWidgetValueStore()

  function storedWidgetValue(name: string): unknown {
    const node = litegraphNode.value
    if (!node) return undefined
    const graphId = node.graph?.rootGraph.id
    return graphId
      ? widgetValueStore.getWidget(widgetId(graphId, node.id, name))?.value
      : undefined
  }

  function writeWidgetValue(name: string, value: number | string): void {
    const node = litegraphNode.value
    const widget = node?.widgets?.find((w) => w.name === name)
    if (!node || !widget || widget.value === value) return
    setNodeWidgetValue(node, name, value)
  }

  function numberWidgetProjection(name: string, fallback: number) {
    return computed<number>({
      get: () => {
        const v = storedWidgetValue(name)
        return typeof v === 'number' && v > 0 ? v : fallback
      },
      set: (v) => writeWidgetValue(name, v),
    })
  }

  const canvasWidth = numberWidgetProjection('width', 512)
  const canvasHeight = numberWidgetProjection('height', 512)
  const backgroundColor = computed<string>({
    get: () => {
      const v = storedWidgetValue('bg_color')
      return typeof v === 'string' ? v : '#000000'
    },
    set: (v) => writeWidgetValue('bg_color', v),
  })

  const tool = ref<PainterTool>(PAINTER_TOOLS.BRUSH)
  const brushSize = ref(20)
  const brushColor = ref('#ffffff')
  const brushOpacity = ref(1)
  const brushHardness = ref(1)

  function restoreSettingsFromProperties() {
    const node = litegraphNode.value
    if (!node) return

    const props = node.properties
    if (props.painterTool != null) tool.value = props.painterTool as PainterTool
    if (props.painterBrushSize != null)
      brushSize.value = props.painterBrushSize as number
    if (props.painterBrushColor != null)
      brushColor.value = props.painterBrushColor as string
    if (props.painterBrushOpacity != null)
      brushOpacity.value = props.painterBrushOpacity as number
    if (props.painterBrushHardness != null)
      brushHardness.value = props.painterBrushHardness as number
  }

  function saveSettingsToProperties() {
    const node = litegraphNode.value
    if (!node) return

    node.properties.painterTool = tool.value
    node.properties.painterBrushSize = brushSize.value
    node.properties.painterBrushColor = brushColor.value
    node.properties.painterBrushOpacity = brushOpacity.value
    node.properties.painterBrushHardness = brushHardness.value
  }

  const imageInputSlot = computed(
    () => litegraphNode.value?.findInputSlot('image') ?? -1,
  )

  const isImageInputConnected = computed(() => {
    const node = litegraphNode.value
    if (!node || imageInputSlot.value < 0) return false
    return isWidgetInputConnected(node, imageInputSlot.value, nodeId)
  })

  const inputImageUrl = useWidgetInputImageUrl(litegraphNode, 'image', nodeId)

  function activeHardness(): number {
    return tool.value === PAINTER_TOOLS.ERASER ? 1 : brushHardness.value
  }

  const { width: canvasDisplayWidth } = useElementSize(canvasEl)

  const displayBrushSize = computed(() => {
    if (!canvasDisplayWidth.value || !canvasWidth.value) return brushSize.value

    const radius = brushSize.value / 2
    const effectiveRadius = getEffectiveBrushSize(radius, activeHardness())
    const effectiveDiameter = effectiveRadius * 2
    return effectiveDiameter * (canvasDisplayWidth.value / canvasWidth.value)
  })

  const history = usePainterHistory({
    scope: historyScope,
    context: getCtx,
    canRestore: () => !isDrawing,
    onRestore: saveDrawing,
  })

  const widgetPreviewStore = useWidgetPreviewStore()
  const painterDrafts = usePainterDraftStore()
  let publication = 0

  function drawingId(): WidgetId | undefined {
    const node = litegraphNode.value
    const graphId = node?.graph?.rootGraph.id
    return node && graphId ? widgetId(graphId, node.id, 'mask') : undefined
  }

  function showDrawing(target: WidgetId, blob: Blob | null) {
    if (!widgetValueStore.getWidget(target)) return
    widgetPreviewStore.setImageUrl(
      target,
      blob ? URL.createObjectURL(blob) : undefined,
    )
  }

  function publishDrawing() {
    const el = canvasEl.value
    const target = drawingId()
    if (!el || !target) return undefined
    const current = ++publication
    const image = new Promise<Blob | null>((resolve) =>
      el.toBlob((blob) => {
        if (current === publication) showDrawing(target, blob)
        resolve(blob)
      }, 'image/png'),
    )
    return { target, image }
  }

  function saveDrawing() {
    const published = publishDrawing()
    if (published)
      painterDrafts.saveDraft(
        published.target,
        modelValue.value,
        published.image,
      )
  }

  let releaseLiveDrawing: (() => void) | undefined

  function watchLiveDrawing() {
    const target = drawingId()
    if (!target || releaseLiveDrawing) return
    releaseLiveDrawing = painterDrafts.watchLiveDrawing(target, () => {
      if (isDrawing) saveDrawing()
    })
  }

  function currentDraft(): PainterDraft | undefined {
    const target = drawingId()
    return target ? painterDrafts.getDraft(target) : undefined
  }

  function discardDraft() {
    const target = drawingId()
    if (target) painterDrafts.discardDraft(target)
  }

  function unpublishDrawing() {
    publication++
    const target = drawingId()
    if (target) widgetPreviewStore.setImageUrl(target, undefined)
  }

  function getCtx() {
    if (!mainCtx && canvasEl.value) {
      mainCtx = canvasEl.value.getContext('2d') ?? null
    }
    return mainCtx
  }

  function cacheCanvasRect() {
    const el = canvasEl.value
    if (el) cachedRect = el.getBoundingClientRect()
  }

  function getCanvasPoint(e: PointerEvent): Point | null {
    const el = canvasEl.value
    if (!el) return null
    const rect = cachedRect ?? el.getBoundingClientRect()
    return {
      x: ((e.clientX - rect.left) / rect.width) * el.width,
      y: ((e.clientY - rect.top) / rect.height) * el.height,
    }
  }

  function expandStrokeBounds(x0: number, y0: number, x1: number, y1: number) {
    const bounds = strokeBounds
    if (!bounds) {
      strokeBounds = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
      return
    }
    const left = Math.min(bounds.x, x0)
    const top = Math.min(bounds.y, y0)
    strokeBounds = {
      x: left,
      y: top,
      width: Math.max(bounds.x + bounds.width, x1) - left,
      height: Math.max(bounds.y + bounds.height, y1) - top,
    }
  }

  function expandDirtyRect(cx: number, cy: number, r: number) {
    const x0 = cx - r
    const y0 = cy - r
    const x1 = cx + r
    const y1 = cy + r
    expandStrokeBounds(x0, y0, x1, y1)
    if (!hasDirtyRect) {
      dirtyX0 = x0
      dirtyY0 = y0
      dirtyX1 = x1
      dirtyY1 = y1
      hasDirtyRect = true
    } else {
      if (x0 < dirtyX0) dirtyX0 = x0
      if (y0 < dirtyY0) dirtyY0 = y0
      if (x1 > dirtyX1) dirtyX1 = x1
      if (y1 > dirtyY1) dirtyY1 = y1
    }
  }

  function snapshotBrush() {
    const radius = brushSize.value / 2
    const hardness = activeHardness()
    const effectiveRadius = getEffectiveBrushSize(radius, hardness)
    strokeBrush = {
      radius,
      effectiveRadius,
      effectiveHardness: getEffectiveHardness(
        radius,
        hardness,
        effectiveRadius,
      ),
      hardness,
      ...hexToRgb(brushColor.value),
    }
  }

  function drawCircle(ctx: CanvasRenderingContext2D, point: Point) {
    const b = strokeBrush!

    expandDirtyRect(point.x, point.y, b.effectiveRadius)

    ctx.beginPath()
    ctx.arc(point.x, point.y, b.effectiveRadius, 0, Math.PI * 2)

    if (b.hardness < 1) {
      const gradient = ctx.createRadialGradient(
        point.x,
        point.y,
        0,
        point.x,
        point.y,
        b.effectiveRadius,
      )
      gradient.addColorStop(0, `rgba(${b.r}, ${b.g}, ${b.b}, 1)`)
      gradient.addColorStop(
        b.effectiveHardness,
        `rgba(${b.r}, ${b.g}, ${b.b}, 1)`,
      )
      gradient.addColorStop(1, `rgba(${b.r}, ${b.g}, ${b.b}, 0)`)
      ctx.fillStyle = gradient
    }

    ctx.fill()
  }

  function drawSegment(ctx: CanvasRenderingContext2D, from: Point, to: Point) {
    const b = strokeBrush!

    if (b.hardness < 1) {
      const dx = to.x - from.x
      const dy = to.y - from.y
      const dist = Math.hypot(dx, dy)
      const step = Math.max(1, b.effectiveRadius / 2)

      if (dist > 0) {
        const steps = Math.ceil(dist / step)
        const dabPoint: Point = { x: 0, y: 0 }
        for (let i = 1; i <= steps; i++) {
          const t = i / steps
          dabPoint.x = from.x + dx * t
          dabPoint.y = from.y + dy * t
          drawCircle(ctx, dabPoint)
        }
      }
    } else {
      expandDirtyRect(from.x, from.y, b.effectiveRadius)
      ctx.beginPath()
      ctx.moveTo(from.x, from.y)
      ctx.lineTo(to.x, to.y)
      ctx.stroke()
      drawCircle(ctx, to)
    }
  }

  function applyBrushStyle(ctx: CanvasRenderingContext2D) {
    const b = strokeBrush!
    const color = `rgb(${b.r}, ${b.g}, ${b.b})`

    ctx.globalCompositeOperation = 'source-over'
    ctx.globalAlpha = 1
    ctx.fillStyle = color
    ctx.strokeStyle = color
    ctx.lineWidth = b.effectiveRadius * 2
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
  }

  function ensureStrokeCanvas() {
    const el = canvasEl.value
    if (!el) return null

    if (
      !strokeCanvas ||
      strokeCanvas.width !== el.width ||
      strokeCanvas.height !== el.height
    ) {
      strokeCanvas = document.createElement('canvas')
      strokeCanvas.width = el.width
      strokeCanvas.height = el.height
      strokeCtx = strokeCanvas.getContext('2d')
    }

    strokeCtx?.clearRect(0, 0, strokeCanvas.width, strokeCanvas.height)
    return strokeCtx
  }

  function ensureBaseCanvas() {
    const el = canvasEl.value
    if (!el) return null

    if (
      !baseCanvas ||
      baseCanvas.width !== el.width ||
      baseCanvas.height !== el.height
    ) {
      baseCanvas = document.createElement('canvas')
      baseCanvas.width = el.width
      baseCanvas.height = el.height
      baseCtx = baseCanvas.getContext('2d')
    }

    return baseCtx
  }

  function compositeStrokeToMain(isPreview: boolean = false) {
    const el = canvasEl.value
    const ctx = getCtx()
    if (!el || !ctx || !strokeCanvas) return

    const useDirty = hasDirtyRect
    const sx = Math.max(0, Math.floor(dirtyX0))
    const sy = Math.max(0, Math.floor(dirtyY0))
    const sr = Math.min(el.width, Math.ceil(dirtyX1))
    const sb = Math.min(el.height, Math.ceil(dirtyY1))
    const sw = sr - sx
    const sh = sb - sy
    hasDirtyRect = false

    if (hasBaseSnapshot && baseCanvas) {
      if (useDirty && sw > 0 && sh > 0) {
        ctx.clearRect(sx, sy, sw, sh)
        ctx.drawImage(baseCanvas, sx, sy, sw, sh, sx, sy, sw, sh)
      } else {
        ctx.clearRect(0, 0, el.width, el.height)
        ctx.drawImage(baseCanvas, 0, 0)
      }
    }

    ctx.save()
    const isEraser = tool.value === PAINTER_TOOLS.ERASER
    ctx.globalAlpha = isEraser ? 1 : brushOpacity.value
    ctx.globalCompositeOperation = isEraser ? 'destination-out' : 'source-over'
    if (useDirty && sw > 0 && sh > 0) {
      ctx.drawImage(strokeCanvas, sx, sy, sw, sh, sx, sy, sw, sh)
    } else {
      ctx.drawImage(strokeCanvas, 0, 0)
    }
    ctx.restore()

    if (!isPreview) {
      hasBaseSnapshot = false
    }
  }

  function startStroke(e: PointerEvent) {
    const point = getCanvasPoint(e)
    if (!point || history.isRestoring() || pendingDraftRestore) return

    const el = canvasEl.value
    if (!el) return

    const bCtx = ensureBaseCanvas()
    if (bCtx) {
      bCtx.clearRect(0, 0, el.width, el.height)
      bCtx.drawImage(el, 0, 0)
      hasBaseSnapshot = true
    }

    isDrawing = true
    pendingMaskImage = null
    strokeBounds = null
    snapshotBrush()
    strokeProcessor = new StrokeProcessor(Math.max(1, strokeBrush!.radius / 2))
    strokeProcessor.addPoint(point)
    lastPoint = point

    const ctx = ensureStrokeCanvas()
    if (!ctx) return
    ctx.save()
    applyBrushStyle(ctx)
    drawCircle(ctx, point)
    ctx.restore()

    compositeStrokeToMain(true)
  }

  function continueStroke(e: PointerEvent) {
    if (!isDrawing || !strokeProcessor || !strokeCtx) return

    const point = getCanvasPoint(e)
    if (!point) return

    const points = strokeProcessor.addPoint(point)
    if (points.length === 0 && lastPoint) {
      points.push(point)
    }

    if (points.length === 0) return

    strokeCtx.save()
    applyBrushStyle(strokeCtx)

    let prev = lastPoint ?? points[0]
    for (const p of points) {
      drawSegment(strokeCtx, prev, p)
      prev = p
    }
    lastPoint = prev

    strokeCtx.restore()

    compositeStrokeToMain(true)
  }

  function endStroke() {
    if (!isDrawing || !strokeProcessor) return

    const points = strokeProcessor.endStroke()
    if (strokeCtx && points.length > 0) {
      strokeCtx.save()
      applyBrushStyle(strokeCtx)
      let prev = lastPoint ?? points[0]
      for (const p of points) {
        drawSegment(strokeCtx, prev, p)
        prev = p
      }
      strokeCtx.restore()
    }

    compositeStrokeToMain()
    recordStroke()
    saveDrawing()

    isDrawing = false
    strokeProcessor = null
    strokeBrush = null
    lastPoint = null
  }

  function recordStroke() {
    const el = canvasEl.value
    const rect = el && strokeBounds && clampCanvasRect(strokeBounds, el)
    strokeBounds = null
    const before = baseCanvas
    if (!rect || !before) return
    history.record(() => captureCanvasRegion(before, rect))
  }

  function resizeCanvas() {
    const el = canvasEl.value
    if (!el) return

    let tmp: HTMLCanvasElement | null = null
    if (el.width > 0 && el.height > 0) {
      tmp = document.createElement('canvas')
      tmp.width = el.width
      tmp.height = el.height
      tmp.getContext('2d')!.drawImage(el, 0, 0)
    }

    el.width = canvasWidth.value
    el.height = canvasHeight.value
    mainCtx = null

    if (tmp) {
      getCtx()?.drawImage(tmp, 0, 0)
    }

    strokeCanvas = null
    strokeCtx = null
    baseCanvas = null
    baseCtx = null
    hasBaseSnapshot = false
  }

  function handleClear() {
    const el = canvasEl.value
    const ctx = getCtx()
    if (!el || !ctx) return
    const rect = clampCanvasRect(
      { x: 0, y: 0, width: el.width, height: el.height },
      el,
    )
    if (rect) history.record(() => captureCanvasRegion(el, rect))
    ctx.clearRect(0, 0, el.width, el.height)
    pendingMaskImage = null
    canvasMask = ''
    discardDraft()
    modelValue.value = ''
    unpublishDrawing()
  }

  function clearToEmptyMask() {
    const el = canvasEl.value
    const ctx = getCtx()
    if (!el || !ctx) return
    ctx.clearRect(0, 0, el.width, el.height)
    pendingMaskImage = null
    canvasMask = ''
    unpublishDrawing()
  }

  function updateCursorPos(e: PointerEvent) {
    const size = displayBrushSize.value
    setCursorTransform(
      `translate(${e.offsetX - size / 2}px, ${e.offsetY - size / 2}px)`,
    )
  }

  function handlePointerDown(e: PointerEvent) {
    if (e.button !== 0) return
    cacheCanvasRect()
    updateCursorPos(e)
    startStroke(e)
    capturePointerIfActive(e)
  }

  let pendingMoveEvent: PointerEvent | null = null
  let rafId: number | null = null

  function flushPendingStroke() {
    if (pendingMoveEvent) {
      continueStroke(pendingMoveEvent)
      pendingMoveEvent = null
    }
    rafId = null
  }

  function handlePointerMove(e: PointerEvent) {
    updateCursorPos(e)
    if (!isDrawing) return

    pendingMoveEvent = e
    if (!rafId) {
      rafId = requestAnimationFrame(flushPendingStroke)
    }
  }

  function handlePointerUp(e: PointerEvent) {
    if (e.button !== 0) return
    if (rafId) {
      cancelAnimationFrame(rafId)
      flushPendingStroke()
    }
    releasePointerIfCaptured(e)
    endStroke()
  }

  function handlePointerLeave() {
    cursorVisible.value = false
    if (rafId) {
      cancelAnimationFrame(rafId)
      flushPendingStroke()
    }
    endStroke()
  }

  function handlePointerEnter() {
    cursorVisible.value = true
  }

  function handleInputImageLoad(e: Event) {
    if (!(e.currentTarget instanceof HTMLImageElement)) return
    const img = e.currentTarget
    canvasWidth.value = img.naturalWidth
    canvasHeight.value = img.naturalHeight
  }

  function parseMaskFilename(value: string): {
    filename: string
    subfolder: string
    type: string
  } | null {
    const trimmed = value.trim()
    if (!trimmed) return null

    const typeMatch = trimmed.match(/^(.+?) \[([^\]]+)\]$/)
    const pathPart = typeMatch ? typeMatch[1] : trimmed
    const type = typeMatch ? typeMatch[2] : 'input'

    const lastSlash = pathPart.lastIndexOf('/')
    const subfolder = lastSlash !== -1 ? pathPart.substring(0, lastSlash) : ''
    const filename =
      lastSlash !== -1 ? pathPart.substring(lastSlash + 1) : pathPart

    return { filename, subfolder, type }
  }

  async function decodeDrawing(image: Promise<Blob | null>) {
    const blob = await image
    if (!blob) return null
    const bitmap = await createImageBitmap(blob).catch(() => null)
    return bitmap && { blob, bitmap }
  }

  async function restoreDraft(target: WidgetId, image: Promise<Blob | null>) {
    const restore = {}
    pendingDraftRestore = restore
    canvasMask = modelValue.value
    const decoded = await decodeDrawing(image)
    const superseded = pendingDraftRestore !== restore
    if (!superseded) pendingDraftRestore = null
    const draft = painterDrafts.getDraft(target)
    const el = canvasEl.value
    if (
      superseded ||
      !isMounted ||
      !el ||
      !draft ||
      (draft.image ?? image) !== image
    ) {
      decoded?.bitmap.close()
      return
    }
    if (!decoded) {
      restoreCanvas()
      return
    }
    const { blob, bitmap } = decoded
    canvasWidth.value = bitmap.width
    canvasHeight.value = bitmap.height
    el.width = bitmap.width
    el.height = bitmap.height
    mainCtx = null
    getCtx()?.drawImage(bitmap, 0, 0)
    bitmap.close()
    publication++
    showDrawing(target, blob)
  }

  function restoreDrawing() {
    const target = drawingId()
    awaitingDrawing = !target
    if (!target) return
    const draft = painterDrafts.getDraft(target)
    if (draft && draft.mask !== modelValue.value) {
      painterDrafts.discardDraft(target)
    } else if (draft?.image) {
      void restoreDraft(target, draft.image)
      return
    }
    restoreCanvas()
  }

  function restoreCanvas() {
    const requestedMask = modelValue.value
    const parsed = parseMaskFilename(requestedMask)
    if (!parsed) return

    const params = new URLSearchParams()
    params.set('filename', parsed.filename)
    if (parsed.subfolder) params.set('subfolder', parsed.subfolder)
    params.set('type', parsed.type)

    const url = api.apiURL('/view?' + params.toString())
    const img = new Image()
    pendingMaskImage = img
    const isStillWanted = () =>
      pendingMaskImage === img && modelValue.value === requestedMask
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      const el = canvasEl.value
      if (!el || !isStillWanted()) return
      pendingMaskImage = null
      canvasWidth.value = img.naturalWidth
      canvasHeight.value = img.naturalHeight
      el.width = img.naturalWidth
      el.height = img.naturalHeight
      mainCtx = null
      getCtx()?.drawImage(img, 0, 0)
      canvasMask = requestedMask
      publishDrawing()
    }
    img.onerror = () => {
      if (!isStillWanted()) return
      pendingMaskImage = null
      modelValue.value = ''
    }
    img.src = url
  }

  watch(modelValue, (mask) => {
    if (mask === canvasMask) return
    if (currentDraft()?.mask === mask) {
      canvasMask = mask
      return
    }
    discardDraft()
    pendingDraftRestore = null
    history.discard()
    if (mask) restoreCanvas()
    else clearToEmptyMask()
  })

  watch(litegraphNode, () => {
    restoreSettingsFromProperties()
    if (isMounted) watchLiveDrawing()
    if (awaitingDrawing) restoreDrawing()
  })
  watch([canvasWidth, canvasHeight], ([width, height]) => {
    const el = canvasEl.value
    const resized = !!el && (el.width !== width || el.height !== height)
    resizeCanvas()
    history.discard()
    if (resized && !pendingDraftRestore && currentDraft()?.image) saveDrawing()
  })

  watch(
    [tool, brushSize, brushColor, brushOpacity, brushHardness],
    saveSettingsToProperties,
  )

  function initialize() {
    isMounted = true
    resizeCanvas()
    restoreSettingsFromProperties()
    watchLiveDrawing()
    restoreDrawing()
  }

  onMounted(initialize)

  onUnmounted(() => {
    isMounted = false
    releaseLiveDrawing?.()
    releaseLiveDrawing = undefined
    pendingDraftRestore = null
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = null
    }
    history.discard()
  })

  return {
    tool,
    brushSize,
    brushColor,
    brushOpacity,
    brushHardness,
    backgroundColor,

    canvasWidth,
    canvasHeight,

    cursorVisible,
    displayBrushSize,

    inputImageUrl,
    isImageInputConnected,

    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerEnter,
    handlePointerLeave,

    handleInputImageLoad,
    handleClear,

    canUndo: history.canUndo,
    canRedo: history.canRedo,
    undo: history.undo,
    redo: history.redo,
  }
}
