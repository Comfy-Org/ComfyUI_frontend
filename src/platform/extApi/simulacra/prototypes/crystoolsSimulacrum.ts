import { t } from '@/platform/extApi/schema'
import { defineCommand, defineSetting } from '@/platform/extApi/tokens'
import type {
  ComfyExtensionContext,
  DocumentUid,
  ExtensionActivate,
  JsonValue,
  NodeId,
  ThemeTokens,
  TopBarBadgePatch,
  WidgetBinding
} from '@/platform/extApi/types'

interface GpuMetric {
  readonly utilization: number
  readonly vramPercent: number
  readonly temperature: number
}

interface TelemetrySnapshot {
  readonly cpuPercent: number
  readonly ramPercent: number
  readonly hddPercent: number
  readonly gpu: GpuMetric
  readonly source: 'live' | 'simulated'
}

interface ImageCompareState {
  readonly split: number
  readonly leftLabel: string
  readonly rightLabel: string
  readonly leftUrl: string | undefined
  readonly rightUrl: string | undefined
}

const DEFAULT_COMPARE_STATE: ImageCompareState = {
  split: 50,
  leftLabel: 'Before',
  rightLabel: 'After',
  leftUrl: undefined,
  rightUrl: undefined
}

const SIM_TICK_INTERVAL_MS = 2000
const LIVE_FRESHNESS_MS = 6000
const SLOW_NODE_WARNING_MS = 5000

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function readNumber(
  obj: Readonly<Record<string, unknown>>,
  key: string,
  fallback: number
): number {
  const raw = obj[key]
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : fallback
}

function readOptionalString(
  obj: Readonly<Record<string, unknown>>,
  key: string
): string | undefined {
  const raw = obj[key]
  return typeof raw === 'string' && raw.trim().length > 0 ? raw : undefined
}

function parseGpuMetric(raw: unknown): GpuMetric {
  const first: unknown = Array.isArray(raw) ? raw[0] : undefined
  if (!isRecord(first)) {
    return { utilization: 0, vramPercent: 0, temperature: 0 }
  }
  return {
    utilization: clamp(
      Math.round(readNumber(first, 'gpu_utilization', 0)),
      0,
      100
    ),
    vramPercent: clamp(
      Math.round(readNumber(first, 'vram_used_percent', 0)),
      0,
      100
    ),
    temperature: clamp(
      Math.round(readNumber(first, 'gpu_temperature', 0)),
      0,
      120
    )
  }
}

function parseMonitorPayload(
  payload: unknown,
  source: 'live' | 'simulated'
): TelemetrySnapshot | undefined {
  if (!isRecord(payload)) return undefined
  return {
    cpuPercent: clamp(
      Math.round(readNumber(payload, 'cpu_utilization', 0)),
      0,
      100
    ),
    ramPercent: clamp(
      Math.round(readNumber(payload, 'ram_used_percent', 0)),
      0,
      100
    ),
    hddPercent: clamp(
      Math.round(readNumber(payload, 'hdd_used_percent', 0)),
      0,
      100
    ),
    gpu: parseGpuMetric(payload.gpus),
    source
  }
}

function resolveTelemetryVariant(
  sample: TelemetrySnapshot
): NonNullable<TopBarBadgePatch['variant']> {
  if (sample.gpu.vramPercent >= 90 || sample.gpu.temperature >= 85) {
    return 'error'
  }
  if (sample.gpu.vramPercent >= 75 || sample.cpuPercent >= 85) {
    return 'warning'
  }
  return 'info'
}

function buildTelemetryBadgePatch(sample: TelemetrySnapshot): TopBarBadgePatch {
  const tag = sample.source === 'live' ? 'SYS' : 'SYS·SIM'
  const text = `CPU ${sample.cpuPercent}% · GPU ${sample.gpu.utilization}% · VRAM ${sample.gpu.vramPercent}%`
  const tooltip = [
    `Source: ${sample.source === 'live' ? 'Backend WS (crystools.monitor)' : 'Simulated tick'}`,
    `CPU: ${sample.cpuPercent}% | RAM: ${sample.ramPercent}% | HDD: ${sample.hddPercent}%`,
    `GPU: ${sample.gpu.utilization}% | VRAM: ${sample.gpu.vramPercent}% | Temp: ${sample.gpu.temperature}C`
  ].join('\n')
  return {
    label: tag,
    text,
    variant: resolveTelemetryVariant(sample),
    tooltip
  }
}

function nextSimulatedTelemetry(step: number): TelemetrySnapshot {
  const wave = Math.sin(step * 0.7)
  const cpuPercent = clamp(Math.round(28 + wave * 14 + (step % 5) * 3), 5, 98)
  const gpuUtil = clamp(Math.round(52 + Math.cos(step * 0.5) * 26), 4, 99)
  const vramPercent = clamp(Math.round(62 + wave * 18), 15, 95)
  const temperature = clamp(Math.round(56 + gpuUtil * 0.24), 35, 88)
  return {
    cpuPercent,
    ramPercent: clamp(Math.round(48 + wave * 6), 10, 95),
    hddPercent: 64,
    gpu: { utilization: gpuUtil, vramPercent, temperature },
    source: 'simulated'
  }
}

const LEFT_FALLBACK_BG = 'linear-gradient(135deg, #0f766e 0%, #1e293b 100%)'
const RIGHT_FALLBACK_BG = 'linear-gradient(135deg, #1d4ed8 0%, #0f172a 100%)'

function sanitizeImageUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  const trimmed = url.trim()
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed.replace(/["\\()]/g, '')
  }
  return undefined
}

function parseCompareState(value: JsonValue | undefined): ImageCompareState {
  if (!isRecord(value)) return DEFAULT_COMPARE_STATE
  return {
    split: clamp(
      Math.round(readNumber(value, 'split', DEFAULT_COMPARE_STATE.split)),
      0,
      100
    ),
    leftLabel:
      readOptionalString(value, 'leftLabel') ?? DEFAULT_COMPARE_STATE.leftLabel,
    rightLabel:
      readOptionalString(value, 'rightLabel') ??
      DEFAULT_COMPARE_STATE.rightLabel,
    leftUrl: sanitizeImageUrl(readOptionalString(value, 'leftUrl')),
    rightUrl: sanitizeImageUrl(readOptionalString(value, 'rightUrl'))
  }
}

function serializeCompareState(state: ImageCompareState): JsonValue {
  const payload: Record<string, JsonValue> = {
    split: state.split,
    leftLabel: state.leftLabel,
    rightLabel: state.rightLabel
  }
  if (state.leftUrl !== undefined) payload.leftUrl = state.leftUrl
  if (state.rightUrl !== undefined) payload.rightUrl = state.rightUrl
  return payload
}

function styleLayer(
  layer: HTMLElement,
  url: string | undefined,
  fallbackGradient: string
): void {
  layer.style.position = 'absolute'
  layer.style.inset = '0'
  layer.style.background = url
    ? `center / cover no-repeat url("${encodeURI(url)}")`
    : fallbackGradient
}

function buildCompareStage(
  state: ImageCompareState,
  theme: ThemeTokens
): {
  readonly stage: HTMLElement
  readonly leftLayer: HTMLElement
  readonly rightLayer: HTMLElement
  readonly divider: HTMLElement
  readonly leftTag: HTMLElement
  readonly rightTag: HTMLElement
} {
  const stage = document.createElement('div')
  stage.style.position = 'relative'
  stage.style.width = '100%'
  stage.style.height = '112px'
  stage.style.borderRadius = '4px'
  stage.style.overflow = 'hidden'
  stage.style.border = `1px solid ${theme.border}`

  const rightLayer = document.createElement('div')
  styleLayer(rightLayer, state.rightUrl, RIGHT_FALLBACK_BG)

  const leftLayer = document.createElement('div')
  styleLayer(leftLayer, state.leftUrl, LEFT_FALLBACK_BG)

  const divider = document.createElement('div')
  divider.style.position = 'absolute'
  divider.style.top = '0'
  divider.style.bottom = '0'
  divider.style.width = '2px'
  divider.style.background = theme.accent
  divider.style.pointerEvents = 'none'

  const makeTag = (text: string, side: 'left' | 'right'): HTMLElement => {
    const tag = document.createElement('span')
    tag.textContent = text
    tag.style.position = 'absolute'
    tag.style.top = '6px'
    tag.style[side] = '6px'
    tag.style.padding = '2px 6px'
    tag.style.fontSize = '10px'
    tag.style.borderRadius = '3px'
    tag.style.background = 'rgba(0, 0, 0, 0.55)'
    tag.style.color = '#f8fafc'
    return tag
  }

  const leftTag = makeTag(state.leftLabel, 'left')
  const rightTag = makeTag(state.rightLabel, 'right')
  stage.append(rightLayer, leftLayer, divider, leftTag, rightTag)
  return { stage, leftLayer, rightLayer, divider, leftTag, rightTag }
}

function renderImageCompareWidget(
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  let current = parseCompareState(binding.getValue())

  const root = document.createElement('div')
  root.dataset.simulacrumWidget = 'CRYSTOOLS_IMAGE_COMPARE'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.padding = '6px'
  root.style.borderRadius = '6px'
  root.style.border = `1px solid ${theme.border}`
  root.style.background = theme.surface
  root.style.color = theme.text

  const view = buildCompareStage(current, theme)

  const controls = document.createElement('div')
  controls.style.display = 'flex'
  controls.style.alignItems = 'center'
  controls.style.gap = '8px'

  const slider = document.createElement('input')
  slider.type = 'range'
  slider.min = '0'
  slider.max = '100'
  slider.step = '1'
  slider.style.flex = '1'
  slider.setAttribute('aria-label', 'Image compare split position')

  const readout = document.createElement('span')
  readout.style.fontSize = '11px'
  readout.style.minWidth = '34px'
  readout.style.textAlign = 'right'
  readout.style.color = theme.textMuted

  const applyState = (next: ImageCompareState) => {
    current = next
    styleLayer(view.leftLayer, next.leftUrl, LEFT_FALLBACK_BG)
    styleLayer(view.rightLayer, next.rightUrl, RIGHT_FALLBACK_BG)
    view.leftLayer.style.clipPath = `inset(0 ${100 - next.split}% 0 0)`
    view.divider.style.left = `${next.split}%`
    view.leftTag.textContent = next.leftLabel
    view.rightTag.textContent = next.rightLabel
    slider.value = String(next.split)
    readout.textContent = `${next.split}%`
  }

  slider.addEventListener('input', () => {
    const split = clamp(Number(slider.value), 0, 100)
    const next: ImageCompareState = { ...current, split }
    applyState(next)
    binding.setValue(serializeCompareState(next))
  })

  controls.append(slider, readout)
  root.append(view.stage, controls)
  applyState(current)
  container.append(root)

  const stopChange = binding.onChange((raw) => {
    if (signal.aborted) return
    applyState(parseCompareState(raw))
  })
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    root.style.border = `1px solid ${theme.border}`
    root.style.background = theme.surface
    root.style.color = theme.text
    view.stage.style.border = `1px solid ${theme.border}`
    view.divider.style.background = theme.accent
    readout.style.color = theme.textMuted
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

function formatDurationMs(durationMs: number): string {
  const clamped = Math.max(0, Math.round(durationMs))
  if (clamped < 1000) return `${clamped}ms`
  return `${(clamped / 1000).toFixed(2)}s`
}

function extractReportedDurationMs(
  output: Readonly<Record<string, JsonValue>>
): number | undefined {
  const raw = output.execution_time_ms ?? output.duration_ms
  return typeof raw === 'number' && Number.isFinite(raw) && raw >= 0
    ? raw
    : undefined
}

async function fetchBackendTelemetry(
  ctx: ComfyExtensionContext
): Promise<TelemetrySnapshot | undefined> {
  try {
    const response = await ctx.backend.fetch('/crystools/monitor')
    if (!response.ok) return undefined
    const payload: unknown = await response.json()
    return parseMonitorPayload(payload, 'live')
  } catch {
    return undefined
  }
}

const SIMULATE_MONITOR_SETTING = defineSetting(
  'crystools.monitor.simulate',
  t.boolean({
    name: 'Simulate Telemetry When Backend Monitor Is Offline',
    category: ['Crystools (Sim)', 'Monitor'],
    default: true
  })
)

const REFRESH_MONITOR_CMD = defineCommand('crystools.refreshMonitor', {
  label: 'Crystools: Refresh Telemetry Monitor'
})

function setupTelemetryMonitor(ctx: ComfyExtensionContext): void {
  ctx.settings.register(SIMULATE_MONITOR_SETTING)

  let simStep = 0
  let lastLiveAt = 0
  const badge = ctx.ui.addTopBarBadge({
    id: 'crystools-monitor-sim',
    label: 'SYS',
    text: 'CPU --% · GPU --% · VRAM --%',
    variant: 'info',
    tooltip: 'Waiting for crystools.monitor telemetry'
  })

  const applySample = (sample: TelemetrySnapshot) => {
    if (sample.source === 'live') lastLiveAt = Date.now()
    badge.update(buildTelemetryBadgePatch(sample))
  }

  ctx.backend.on('crystools.monitor', (payload) => {
    const sample = parseMonitorPayload(payload, 'live')
    if (sample) applySample(sample)
  })

  const runManualRefresh = async () => {
    const live = await fetchBackendTelemetry(ctx)
    if (live) {
      applySample(live)
      ctx.ui.notify({
        severity: 'info',
        summary: 'Crystools Telemetry Refreshed',
        detail: `Live VRAM ${live.gpu.vramPercent}% · CPU ${live.cpuPercent}%`
      })
      return
    }
    simStep += 1
    const simulated = nextSimulatedTelemetry(simStep)
    applySample(simulated)
    ctx.ui.notify({
      severity: 'info',
      summary: 'Crystools Telemetry (Simulated)',
      detail: `VRAM ${simulated.gpu.vramPercent}% · CPU ${simulated.cpuPercent}%`
    })
  }

  ctx.ui.addActionBarButton({
    id: 'crystools-refresh-monitor-sim',
    icon: 'pi pi-chart-bar',
    label: 'Refresh Stats',
    tooltip: 'Refresh Crystools hardware telemetry',
    run() {
      void runManualRefresh()
    }
  })

  ctx.commands.register(REFRESH_MONITOR_CMD, runManualRefresh)

  const tick = () => {
    if (ctx.signal.aborted) return
    const allowSim = ctx.settings.get(SIMULATE_MONITOR_SETTING)
    if (!allowSim || Date.now() - lastLiveAt < LIVE_FRESHNESS_MS) return
    simStep += 1
    applySample(nextSimulatedTelemetry(simStep))
  }

  tick()
  const timer = globalThis.setInterval(tick, SIM_TICK_INTERVAL_MS)
  ctx.signal.addEventListener('abort', () => globalThis.clearInterval(timer), {
    once: true
  })
}

function setupExecutionTimingOverlays(ctx: ComfyExtensionContext): void {
  const lastMarkByDoc = new Map<DocumentUid, number>()
  const startedAtByNode = new Map<NodeId, number>()

  ctx.queue.onAfterRun(({ docUid }) => {
    lastMarkByDoc.set(docUid, Date.now())
  })

  ctx.queue.onNodeExecuting(({ nodeId, at }, present) => {
    startedAtByNode.set(nodeId, at)
    present.setBadge(nodeId, 'exec-time', {
      text: '…',
      tone: 'active',
      slot: 'header'
    })
  })

  ctx.queue.onNodeExecuted(({ docUid, nodeId, at, output }, present) => {
    const now = at ?? Date.now()
    const reported = extractReportedDurationMs(output)
    const nodeStart = startedAtByNode.get(nodeId)
    startedAtByNode.delete(nodeId)
    const previousMark = lastMarkByDoc.get(docUid)
    const durationMs =
      reported ??
      (nodeStart !== undefined
        ? now - nodeStart
        : previousMark !== undefined
          ? now - previousMark
          : 0)
    lastMarkByDoc.set(docUid, now)

    const formatted = formatDurationMs(durationMs)
    const isSlow = durationMs >= SLOW_NODE_WARNING_MS
    present.setStatus(nodeId, {
      level: isSlow ? 'warning' : 'info',
      text: formatted
    })
    present.setBadge(nodeId, 'exec-time', {
      text: formatted,
      tone: isSlow ? 'warn' : 'ok',
      slot: 'header'
    })
  })

  ctx.menus.addAction({
    id: 'crystools-clear-timings',
    target: 'canvas',
    group: 'Crystools',
    order: 10,
    label: 'Clear Execution Time Badges',
    run(menuCtx) {
      const nodes = menuCtx.doc.queryNodes({ scope: 'active' })
      for (const node of nodes) {
        ctx.nodes.setStatus(menuCtx.doc.info.uid, node.id, null)
      }
      lastMarkByDoc.delete(menuCtx.doc.info.uid)
    }
  })

  ctx.signal.addEventListener(
    'abort',
    () => {
      lastMarkByDoc.clear()
      startedAtByNode.clear()
    },
    { once: true }
  )
}

/** Simulacrum of ComfyUI-Crystools built on Proposal H (`@comfyorg/ext`). */
export const activateCrystoolsSimulacrum: ExtensionActivate = (ctx) => {
  setupTelemetryMonitor(ctx)
  setupExecutionTimingOverlays(ctx)

  ctx.widgets.defineType('CRYSTOOLS_IMAGE_COMPARE', {
    sizing: { minHeight: 168, grow: true },
    interaction: { captureDrag: true },
    serialize: false,
    defaultValue: serializeCompareState(DEFAULT_COMPARE_STATE),
    render: renderImageCompareWidget
  })
}
