import { t } from '@/platform/extApiEcs/schema'
import {
  NodeMeta,
  WidgetMeta,
  Widgets,
  defineAction,
  defineComponent,
  defineExtension,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  EcsExtensionDefinition,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetRendererBinding,
  WidgetValue,
  WorldReader
} from '@/platform/extApiEcs/types'

import {
  clampNumber as clamp,
  createLabeledControlRow,
  isJsonObjectValue as isJsonObject
} from './simulacraHelpers'

interface AudioRegionValue {
  readonly startSec: number
  readonly endSec: number
  readonly durationSec: number
}

interface AudioSourceMetadata {
  readonly filename: string
  readonly mimeType: string
  readonly bytes: number
}

interface SetAudioRegionPayload {
  readonly nodeId: string
  readonly widgetName: string
  readonly region: AudioRegionValue
}

interface WaveformDragState {
  readonly pointerId: number
  readonly anchorSec: number
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const AUDIO_WIDGET_TYPE = 'AUDIO_REGION'
const WAVEFORM_WIDTH = 240
const WAVEFORM_HEIGHT = 56
const MIN_SPAN_SEC = 0.1
const AUDIO_EXTENSIONS = ['.wav', '.mp3', '.flac', '.ogg', '.m4a', '.aac']

const DEFAULT_REGION: AudioRegionValue = {
  startSec: 0,
  endSec: 6.5,
  durationSec: 12
}

const WAVEFORM_PEAKS: readonly number[] = [
  0.18, 0.34, 0.52, 0.78, 0.65, 0.44, 0.86, 0.94, 0.72, 0.58, 0.41, 0.62, 0.88,
  0.96, 0.81, 0.55, 0.36, 0.49, 0.74, 0.91, 0.84, 0.67, 0.46, 0.32, 0.59, 0.77,
  0.63, 0.48, 0.39, 0.27, 0.45, 0.69, 0.82, 0.71, 0.53, 0.35, 0.24, 0.42, 0.58,
  0.31
]

const AUDIO_SOURCE_COMPONENT = defineComponent<AudioSourceMetadata>(
  'audioRegion:source',
  {
    target: 'node',
    persist: true,
    schema: t.object({
      filename: t.string(),
      mimeType: t.string(),
      bytes: t.number({ min: 0 })
    })
  }
)

const SET_AUDIO_REGION_ACTION = defineAction<SetAudioRegionPayload>(
  'audioRegion:setRegion',
  {
    coalesce: true,
    schema: t.object({
      nodeId: t.string(),
      widgetName: t.string(),
      region: t.object({
        startSec: t.number({ min: 0 }),
        endSec: t.number({ min: 0 }),
        durationSec: t.number({ min: MIN_SPAN_SEC })
      })
    })
  }
)

function roundTenth(value: number): number {
  return Math.round(value * 10) / 10
}

function normalizeRegion(
  startSec: number,
  endSec: number,
  durationSec: number
): AudioRegionValue {
  const safeDuration = Math.max(
    MIN_SPAN_SEC,
    Number.isFinite(durationSec)
      ? roundTenth(durationSec)
      : DEFAULT_REGION.durationSec
  )
  const rawStart = Number.isFinite(startSec) ? startSec : 0
  const rawEnd = Number.isFinite(endSec) ? endSec : safeDuration
  const clampedStart = roundTenth(
    clamp(rawStart, 0, Math.max(0, safeDuration - MIN_SPAN_SEC))
  )
  const clampedEnd = roundTenth(
    clamp(
      rawEnd,
      Math.min(safeDuration, clampedStart + MIN_SPAN_SEC),
      safeDuration
    )
  )
  return {
    startSec: clampedStart,
    endSec: clampedEnd,
    durationSec: safeDuration
  }
}

function readAudioRegion(value: WidgetValue): AudioRegionValue {
  if (!isJsonObject(value)) return DEFAULT_REGION
  const durationSec =
    typeof value.durationSec === 'number'
      ? value.durationSec
      : DEFAULT_REGION.durationSec
  const startSec =
    typeof value.startSec === 'number'
      ? value.startSec
      : DEFAULT_REGION.startSec
  const endSec =
    typeof value.endSec === 'number' ? value.endSec : DEFAULT_REGION.endSec
  return normalizeRegion(startSec, endSec, durationSec)
}

function serializeAudioRegion(region: AudioRegionValue): JsonValue {
  return {
    startSec: region.startSec,
    endSec: region.endSec,
    durationSec: region.durationSec
  }
}

function createSvgRect(
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  opacity = '1'
): SVGRectElement {
  const rect = document.createElementNS(SVG_NS, 'rect')
  rect.setAttribute('x', x.toFixed(1))
  rect.setAttribute('y', y.toFixed(1))
  rect.setAttribute('width', Math.max(0, width).toFixed(1))
  rect.setAttribute('height', Math.max(0, height).toFixed(1))
  rect.setAttribute('fill', fill)
  rect.setAttribute('opacity', opacity)
  return rect
}

function drawWaveformSvg(
  svg: SVGSVGElement,
  region: AudioRegionValue,
  theme: ThemeTokens
): void {
  svg.replaceChildren()
  const startX = (region.startSec / region.durationSec) * WAVEFORM_WIDTH
  const endX = (region.endSec / region.durationSec) * WAVEFORM_WIDTH

  svg.append(
    createSvgRect(
      startX,
      0,
      endX - startX,
      WAVEFORM_HEIGHT,
      theme.accent,
      '0.16'
    )
  )

  const step = WAVEFORM_WIDTH / WAVEFORM_PEAKS.length
  const barWidth = Math.max(2, step - 2)
  for (const [index, peak] of WAVEFORM_PEAKS.entries()) {
    const x = index * step + 1
    const centerX = x + barWidth / 2
    const barHeight = Math.max(4, peak * (WAVEFORM_HEIGHT - 10))
    const y = (WAVEFORM_HEIGHT - barHeight) / 2
    const inRegion = centerX >= startX && centerX <= endX
    svg.append(
      createSvgRect(
        x,
        y,
        barWidth,
        barHeight,
        inRegion ? theme.accent : theme.textMuted,
        inRegion ? '0.95' : '0.4'
      )
    )
  }

  svg.append(
    createSvgRect(startX - 1, 0, 2, WAVEFORM_HEIGHT, theme.accent, '1'),
    createSvgRect(endX - 1, 0, 2, WAVEFORM_HEIGHT, theme.accent, '1')
  )
}

function createSliderRow(
  labelText: string,
  ariaLabel: string,
  theme: ThemeTokens
) {
  const { row, label } = createLabeledControlRow(
    'label',
    labelText,
    '34px',
    theme
  )

  const input = document.createElement('input')
  input.type = 'range'
  input.step = '0.1'
  input.style.flex = '1'
  input.setAttribute('aria-label', ariaLabel)

  const readout = document.createElement('span')
  readout.style.minWidth = '38px'
  readout.style.textAlign = 'right'
  readout.style.fontVariantNumeric = 'tabular-nums'

  row.append(label, input, readout)
  return { row, input, readout, label }
}

function applyAudioWidgetTheme(
  root: HTMLElement,
  svg: SVGSVGElement,
  summary: HTMLElement,
  labels: readonly HTMLSpanElement[],
  theme: ThemeTokens
): void {
  root.style.background = theme.surface
  root.style.borderColor = theme.border
  root.style.color = theme.text
  svg.style.borderColor = theme.border
  svg.style.background = theme.surfaceHover
  summary.style.color = theme.textMuted
  for (const label of labels) {
    label.style.color = theme.textMuted
  }
}

function pointerToSeconds(
  svg: SVGSVGElement,
  clientX: number,
  durationSec: number
): number {
  const rect = svg.getBoundingClientRect()
  const ratio =
    rect.width > 0 ? clamp((clientX - rect.left) / rect.width, 0, 1) : 0.5
  return roundTenth(ratio * durationSec)
}

function releaseWaveformPointer(svg: SVGSVGElement, pointerId: number): void {
  if (typeof svg.releasePointerCapture === 'function') {
    try {
      svg.releasePointerCapture(pointerId)
    } catch {
      // Ignore if pointer capture was not active.
    }
  }
}

function wireWaveformDrag(
  svg: SVGSVGElement,
  getRegion: () => AudioRegionValue,
  commit: (region: AudioRegionValue) => void,
  signal: AbortSignal
): void {
  let drag: WaveformDragState | undefined

  svg.addEventListener(
    'pointerdown',
    (event) => {
      event.preventDefault()
      const current = getRegion()
      const anchorSec = pointerToSeconds(
        svg,
        event.clientX,
        current.durationSec
      )
      drag = { pointerId: event.pointerId, anchorSec }
      if (typeof svg.setPointerCapture === 'function') {
        try {
          svg.setPointerCapture(event.pointerId)
        } catch {
          // Ignore synthetic events without active pointer.
        }
      }
      const next = normalizeRegion(
        anchorSec,
        Math.min(current.durationSec, anchorSec + MIN_SPAN_SEC),
        current.durationSec
      )
      commit(next)
    },
    { signal }
  )

  svg.addEventListener(
    'pointermove',
    (event) => {
      if (!drag || drag.pointerId !== event.pointerId) return
      const current = getRegion()
      const currentSec = pointerToSeconds(
        svg,
        event.clientX,
        current.durationSec
      )
      const startSec = Math.min(drag.anchorSec, currentSec)
      const endSec = Math.max(drag.anchorSec, currentSec)
      commit(
        normalizeRegion(
          startSec,
          Math.max(endSec, startSec + MIN_SPAN_SEC),
          current.durationSec
        )
      )
    },
    { signal }
  )

  const endDrag = (event: PointerEvent) => {
    if (!drag || drag.pointerId !== event.pointerId) return
    releaseWaveformPointer(svg, drag.pointerId)
    drag = undefined
  }
  svg.addEventListener('pointerup', endDrag, { signal })
  svg.addEventListener('pointercancel', endDrag, { signal })
}

function buildAudioRegionDom(theme: ThemeTokens) {
  const root = document.createElement('div')
  root.dataset.simulacrumWidget = AUDIO_WIDGET_TYPE
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.padding = '8px'
  root.style.borderRadius = '6px'
  root.style.border = '1px solid'

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${WAVEFORM_WIDTH} ${WAVEFORM_HEIGHT}`)
  svg.style.width = '100%'
  svg.style.height = '56px'
  svg.style.borderRadius = '4px'
  svg.style.border = '1px solid'
  svg.style.cursor = 'ew-resize'
  svg.style.touchAction = 'none'

  const startRow = createSliderRow('Start', 'Audio trim start seconds', theme)
  const endRow = createSliderRow('End', 'Audio trim end seconds', theme)

  const summary = document.createElement('div')
  summary.style.fontSize = '10px'
  summary.style.textAlign = 'right'
  summary.style.fontVariantNumeric = 'tabular-nums'

  applyAudioWidgetTheme(
    root,
    svg,
    summary,
    [startRow.label, endRow.label],
    theme
  )
  root.append(svg, startRow.row, endRow.row, summary)
  return { root, svg, startRow, endRow, summary }
}

function renderAudioRegionWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  let current = readAudioRegion(binding.getValue())
  const dom = buildAudioRegionDom(theme)

  const redraw = (region: AudioRegionValue) => {
    if (signal.aborted) return
    current = region
    drawWaveformSvg(dom.svg, region, theme)
    dom.startRow.input.min = '0'
    dom.startRow.input.max = String(region.durationSec)
    dom.startRow.input.value = String(region.startSec)
    dom.startRow.readout.textContent = `${region.startSec.toFixed(1)}s`
    dom.endRow.input.min = '0'
    dom.endRow.input.max = String(region.durationSec)
    dom.endRow.input.value = String(region.endSec)
    dom.endRow.readout.textContent = `${region.endSec.toFixed(1)}s`
    const span = roundTenth(region.endSec - region.startSec)
    dom.summary.textContent = `Region ${span.toFixed(1)}s / ${region.durationSec.toFixed(1)}s`
  }

  const commit = (region: AudioRegionValue) => {
    redraw(region)
    binding.dispatch(SET_AUDIO_REGION_ACTION, {
      nodeId: binding.nodeId,
      widgetName: binding.widgetName,
      region
    })
  }

  wireWaveformDrag(dom.svg, () => current, commit, signal)
  dom.startRow.input.addEventListener(
    'input',
    () => {
      const nextStart = Math.min(
        Number(dom.startRow.input.value),
        current.endSec - MIN_SPAN_SEC
      )
      commit(normalizeRegion(nextStart, current.endSec, current.durationSec))
    },
    { signal }
  )
  dom.endRow.input.addEventListener(
    'input',
    () => {
      const nextEnd = Math.max(
        Number(dom.endRow.input.value),
        current.startSec + MIN_SPAN_SEC
      )
      commit(normalizeRegion(current.startSec, nextEnd, current.durationSec))
    },
    { signal }
  )

  redraw(current)
  container.append(dom.root)

  const stopChange = binding.onChange((next) => redraw(readAudioRegion(next)))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    applyAudioWidgetTheme(
      dom.root,
      dom.svg,
      dom.summary,
      [dom.startRow.label, dom.endRow.label],
      theme
    )
    redraw(current)
  })
  signal.addEventListener(
    'abort',
    () => {
      stopChange()
      stopTheme()
      dom.root.remove()
    },
    { once: true }
  )
}

function isAudioFile(file: {
  readonly name?: string
  readonly type: string
}): boolean {
  if (file.type.toLowerCase().startsWith('audio/')) return true
  const lower = (file.name ?? '').toLowerCase()
  return AUDIO_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

function estimateAudioDurationSec(byteLength: number): number {
  return roundTenth(clamp(Math.max(1, byteLength / 16_000), 1, 180))
}

function findAudioRegionWidgetName(
  world: WorldReader,
  nodeId: NodeId
): string | undefined {
  const meta = world.get(nodeId, WidgetMeta)
  const typed = meta?.widgets.find((w) => w.type === AUDIO_WIDGET_TYPE)
  if (typed) return typed.name
  const widgets = world.get(nodeId, Widgets)
  if (widgets && 'audio_region' in widgets) return 'audio_region'
  if (world.get(nodeId, NodeMeta)?.type === 'AudioRegionTrim') {
    return 'audio_region'
  }
  return undefined
}

/** Simulacrum of audio waveform region trim & drop workflow translated to Proposal D (`@comfyorg/ext-ecs`). */
export const audioRegionEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/audio-region',
  version: '1.0.0',
  components: [AUDIO_SOURCE_COMPONENT],
  actions: [SET_AUDIO_REGION_ACTION],
  systems: {
    present: [
      {
        id: 'audio-region-presentation',
        run(ctx) {
          for (const nodeId of ctx.query()) {
            const widgetName = findAudioRegionWidgetName(ctx, nodeId)
            if (!widgetName) continue
            const region = readAudioRegion(
              ctx.get(nodeId, Widgets)?.[widgetName]
            )
            const span = roundTenth(region.endSec - region.startSec)
            ctx.setNodeUI(nodeId, {
              minSize: [300, 220],
              hideOutputImages: true
            })
            ctx.setBadge(nodeId, 'audio-duration', {
              text: `${span.toFixed(1)}s (${region.startSec.toFixed(1)}–${region.endSec.toFixed(1)}s)`,
              tone: 'info',
              slot: 'header',
              tooltip: `Selected audio span of ${region.durationSec.toFixed(1)}s`
            })
          }
        }
      }
    ]
  },
  observers: [
    observe('action', SET_AUDIO_REGION_ACTION, (ctx) => {
      const nodeId = ctx.payload.nodeId as NodeId
      const widgetName = ctx.payload.widgetName
      const normalized = normalizeRegion(
        ctx.payload.region.startSec,
        ctx.payload.region.endSec,
        ctx.payload.region.durationSec
      )
      ctx.cmd.setWidgets(
        nodeId,
        { [widgetName]: serializeAudioRegion(normalized) },
        { coalesceKey: `audio-region:${nodeId}:${widgetName}` }
      )
    })
  ],
  dropHandlers: [
    {
      id: 'audio-region-file-drop',
      accept: isAudioFile,
      onDrop({ world, cmd, nodeId, file }) {
        const durationSec = estimateAudioDurationSec(file.size)
        const patch: Record<string, JsonValue> = {}
        const regionWidgetName = findAudioRegionWidgetName(world, nodeId)
        if (regionWidgetName) {
          patch[regionWidgetName] = serializeAudioRegion(
            normalizeRegion(0, durationSec, durationSec)
          )
        }
        const widgets = world.get(nodeId, Widgets)
        if (widgets && 'audio' in widgets) patch.audio = file.name
        if (widgets && 'audio_file' in widgets) patch.audio_file = file.name

        cmd.setComponent(nodeId, AUDIO_SOURCE_COMPONENT, {
          filename: file.name,
          mimeType: file.type || 'audio/octet-stream',
          bytes: file.size
        })
        if (Object.keys(patch).length > 0) {
          cmd.setWidgets(nodeId, patch)
        }
        cmd.notify({
          severity: 'info',
          summary: `Audio loaded: ${file.name}`,
          detail: `Estimated duration ${durationSec.toFixed(1)}s`
        })
        return true
      }
    }
  ],
  widgetRenderers: [
    {
      id: 'audio-region-renderer',
      widgetType: AUDIO_WIDGET_TYPE,
      sizing: { minHeight: 148, grow: true },
      interaction: { captureDrag: true },
      defaultValue: serializeAudioRegion(DEFAULT_REGION),
      render: renderAudioRegionWidget
    }
  ]
})
