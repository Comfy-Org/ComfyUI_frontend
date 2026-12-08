import { t } from '@/platform/extApi/schema'
import { defineComponent } from '@/platform/extApi/tokens'
import type {
  DocumentReader,
  ExtensionActivate,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

interface AudioRegionValue {
  readonly startSec: number
  readonly endSec: number
  readonly durationSec: number
}

const SVG_NS = 'http://www.w3.org/2000/svg'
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

function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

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

function readAudioRegion(value: JsonValue | undefined): AudioRegionValue {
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
): {
  readonly row: HTMLElement
  readonly input: HTMLInputElement
  readonly readout: HTMLSpanElement
  readonly label: HTMLSpanElement
} {
  const row = document.createElement('label')
  row.style.display = 'flex'
  row.style.alignItems = 'center'
  row.style.gap = '6px'
  row.style.fontSize = '11px'

  const label = document.createElement('span')
  label.textContent = labelText
  label.style.minWidth = '34px'
  label.style.color = theme.textMuted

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

function applyRootTheme(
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

function updateRegionFromWaveformClick(
  svg: SVGSVGElement,
  clientX: number,
  binding: WidgetBinding
): JsonValue {
  const current = readAudioRegion(binding.getValue())
  const rect = svg.getBoundingClientRect()
  const ratio =
    rect.width > 0 ? clamp((clientX - rect.left) / rect.width, 0, 1) : 0.5
  const clickedSec = roundTenth(ratio * current.durationSec)
  const distStart = Math.abs(clickedSec - current.startSec)
  const distEnd = Math.abs(clickedSec - current.endSec)
  const next =
    distStart <= distEnd
      ? normalizeRegion(
          Math.min(clickedSec, current.endSec - MIN_SPAN_SEC),
          current.endSec,
          current.durationSec
        )
      : normalizeRegion(
          current.startSec,
          Math.max(clickedSec, current.startSec + MIN_SPAN_SEC),
          current.durationSec
        )
  const serialized = serializeAudioRegion(next)
  binding.setValue(serialized)
  return serialized
}

function renderAudioRegionWidget(
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme

  const root = document.createElement('div')
  root.dataset.simulacrumWidget = 'AUDIO_REGION_TRIM'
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

  const startRow = createSliderRow('Start', 'Audio trim start seconds', theme)
  const endRow = createSliderRow('End', 'Audio trim end seconds', theme)

  const summary = document.createElement('div')
  summary.style.fontSize = '10px'
  summary.style.textAlign = 'right'
  summary.style.fontVariantNumeric = 'tabular-nums'

  const redraw = (raw: JsonValue | undefined) => {
    if (signal.aborted) return
    const region = readAudioRegion(raw)
    drawWaveformSvg(svg, region, theme)
    startRow.input.min = '0'
    startRow.input.max = String(region.durationSec)
    startRow.input.value = String(region.startSec)
    startRow.readout.textContent = `${region.startSec.toFixed(1)}s`
    endRow.input.min = '0'
    endRow.input.max = String(region.durationSec)
    endRow.input.value = String(region.endSec)
    endRow.readout.textContent = `${region.endSec.toFixed(1)}s`
    const span = roundTenth(region.endSec - region.startSec)
    summary.textContent = `Region ${span.toFixed(1)}s / ${region.durationSec.toFixed(1)}s`
  }

  startRow.input.addEventListener('input', () => {
    const current = readAudioRegion(binding.getValue())
    const nextStart = Math.min(
      Number(startRow.input.value),
      current.endSec - MIN_SPAN_SEC
    )
    const serialized = serializeAudioRegion(
      normalizeRegion(nextStart, current.endSec, current.durationSec)
    )
    binding.setValue(serialized)
    redraw(serialized)
  })

  endRow.input.addEventListener('input', () => {
    const current = readAudioRegion(binding.getValue())
    const nextEnd = Math.max(
      Number(endRow.input.value),
      current.startSec + MIN_SPAN_SEC
    )
    const serialized = serializeAudioRegion(
      normalizeRegion(current.startSec, nextEnd, current.durationSec)
    )
    binding.setValue(serialized)
    redraw(serialized)
  })

  svg.addEventListener('click', (event) => {
    redraw(updateRegionFromWaveformClick(svg, event.clientX, binding))
  })

  applyRootTheme(root, svg, summary, [startRow.label, endRow.label], theme)
  root.append(svg, startRow.row, endRow.row, summary)
  redraw(binding.getValue())
  container.append(root)

  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    applyRootTheme(root, svg, summary, [startRow.label, endRow.label], theme)
    redraw(binding.getValue())
  })
  signal.addEventListener(
    'abort',
    () => {
      stopChange()
      stopTheme()
      root.remove()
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

const AUDIO_SOURCE_COMPONENT = defineComponent('audioRegion.source', {
  target: 'node',
  persist: true,
  schema: t.object({
    filename: t.string(),
    mimeType: t.string(),
    bytes: t.number({ min: 0 })
  })
})

function estimateAudioDurationSec(byteLength: number): number {
  const estimated = Math.max(1, byteLength / 16_000)
  return roundTenth(clamp(estimated, 1, 180))
}

function buildDroppedWidgetPatch(
  doc: DocumentReader,
  nodeId: NodeId,
  file: File
): Readonly<Record<string, JsonValue>> {
  const node = doc.getNode(nodeId)
  if (!node) return {}
  const patch: Record<string, JsonValue> = {}
  const durationSec = estimateAudioDurationSec(file.size)
  for (const widget of node.widgets) {
    if (widget.type === 'AUDIO_REGION_TRIM') {
      patch[widget.name] = serializeAudioRegion(
        normalizeRegion(0, durationSec, durationSec)
      )
    } else if (widget.name === 'audio' || widget.name === 'audio_file') {
      patch[widget.name] = file.name
    }
  }
  return patch
}

/** Simulacrum of audio trim & drop workflows built on Proposal H (`@comfyorg/ext`). */
export const activateAudioRegionSimulacrum: ExtensionActivate = (ctx) => {
  ctx.components.register(AUDIO_SOURCE_COMPONENT)

  ctx.widgets.defineType('AUDIO_REGION_TRIM', {
    sizing: { minHeight: 142, grow: true },
    interaction: { captureDrag: true },
    defaultValue: serializeAudioRegion(DEFAULT_REGION),
    render: renderAudioRegionWidget
  })

  ctx.present.forAllNodes((node) => {
    const trimWidget = node.widgets.find((w) => w.type === 'AUDIO_REGION_TRIM')
    if (!trimWidget) return undefined
    const region = readAudioRegion(trimWidget.value)
    return {
      badges: [
        {
          id: 'audio-span',
          text: `${region.startSec.toFixed(1)}–${region.endSec.toFixed(1)}s`,
          tone: 'info',
          slot: 'header'
        }
      ]
    }
  })

  ctx.rules.registerNodeDropHandler({
    nodeTypes: [],
    canDrop: isAudioFile,
    async onDrop(doc, nodeId, file) {
      const widgetPatch = buildDroppedWidgetPatch(doc, nodeId, file)
      const hasWidgetPatch = Object.keys(widgetPatch).length > 0
      const result = doc.edit((tx) => {
        const draft = tx.node(nodeId).set(AUDIO_SOURCE_COMPONENT, {
          filename: file.name,
          mimeType: file.type || 'audio/octet-stream',
          bytes: file.size
        })
        if (hasWidgetPatch) {
          draft.widgets(widgetPatch)
        }
      })
      if (!result.ok) return false
      ctx.nodes.setStatus(doc.info.uid, nodeId, {
        level: 'info',
        text: `Audio loaded: ${file.name}`
      })
      return true
    }
  })
}
