import { t } from '@/platform/extApiEcs/schema'
import {
  QueueStatus,
  defineCommand,
  defineComponent,
  defineExtension,
  defineSetting,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  EcsExtensionDefinition,
  JsonValue,
  QueueStatusResource,
  ThemeTokens,
  TopBarBadgeSpec,
  WidgetRendererBinding,
  WidgetValue
} from '@/platform/extApiEcs/types'

import {
  clampNumber as clamp,
  isPlainRecord as isRecord
} from './simulacraHelpers'

interface TelemetrySnapshot {
  readonly cpuPercent: number
  readonly ramPercent: number
  readonly gpuPercent: number
  readonly vramPercent: number
  readonly temperature: number
}

interface NodeExecMetrics {
  readonly status: 'executing' | 'executed'
  readonly startedAt?: number
  readonly durationMs?: number
  readonly vramPercent?: number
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

const LEFT_FALLBACK_BG = 'linear-gradient(135deg, #0f766e 0%, #1e293b 100%)'
const RIGHT_FALLBACK_BG = 'linear-gradient(135deg, #1d4ed8 0%, #0f172a 100%)'

const LIVE_TELEMETRY_SETTING = defineSetting('crystools.telemetry.enabled', {
  schema: t.boolean(),
  defaultValue: true,
  name: 'Enable Live Telemetry Badges',
  category: ['Crystools', 'Monitor'],
  description: 'Display hardware and queue telemetry badges in the top bar.'
})

const SLOW_THRESHOLD_SETTING = defineSetting(
  'crystools.telemetry.slowThresholdMs',
  {
    schema: t.number({ min: 500, max: 60_000 }),
    defaultValue: 5000,
    name: 'Slow Node Warning Threshold (ms)',
    category: ['Crystools', 'Monitor'],
    description:
      'Highlight per-node execution badges as warnings above this duration.'
  }
)

const NODE_EXEC_METRICS = defineComponent<NodeExecMetrics, false>(
  'crystools:execMetrics',
  {
    target: 'node',
    persist: false
  }
)

const REFRESH_TELEMETRY_CMD = defineCommand('crystools.refreshTelemetry', {
  label: 'Crystools: Refresh Telemetry Monitor',
  icon: 'pi pi-chart-bar'
})

const CLEAR_TIMINGS_CMD = defineCommand('crystools.clearTimings', {
  label: 'Crystools: Clear Execution Resource Badges',
  icon: 'pi pi-eraser'
})

function readFiniteNumber(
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

function deriveTelemetrySnapshot(
  queue: Readonly<QueueStatusResource>,
  tick: number
): TelemetrySnapshot {
  const loadFactor = queue.isExecuting ? 1 : Math.min(0.6, queue.pending * 0.15)
  const wave = Math.sin(tick * 0.6)
  const cpuPercent = clamp(Math.round(22 + loadFactor * 42 + wave * 8), 5, 98)
  const gpuPercent = clamp(
    Math.round(14 + loadFactor * 74 + Math.cos(tick * 0.5) * 6),
    2,
    99
  )
  const vramPercent = clamp(
    Math.round(34 + loadFactor * 48 + Math.min(10, queue.running * 6)),
    10,
    97
  )
  const ramPercent = clamp(Math.round(44 + loadFactor * 16 + wave * 4), 10, 95)
  const temperature = clamp(Math.round(46 + gpuPercent * 0.34), 32, 90)
  return { cpuPercent, ramPercent, gpuPercent, vramPercent, temperature }
}

function resolveTelemetryTone(
  sample: TelemetrySnapshot
): NonNullable<TopBarBadgeSpec['tone']> {
  if (sample.vramPercent >= 90 || sample.temperature >= 85) return 'error'
  if (sample.vramPercent >= 75 || sample.cpuPercent >= 85) return 'warn'
  return 'info'
}

function buildTopBarBadges(
  queue: Readonly<QueueStatusResource>,
  tick: number
): readonly TopBarBadgeSpec[] {
  const sample = deriveTelemetrySnapshot(queue, tick)
  const tooltip = [
    `CPU ${sample.cpuPercent}% | RAM ${sample.ramPercent}%`,
    `GPU ${sample.gpuPercent}% | VRAM ${sample.vramPercent}% | ${sample.temperature}C`,
    `Queue: ${queue.running} running, ${queue.pending} pending`
  ].join('\n')

  return [
    {
      id: 'crystools-sys-telemetry',
      label: queue.isExecuting ? 'SYS·RUN' : 'SYS',
      text: `CPU ${sample.cpuPercent}% · GPU ${sample.gpuPercent}% · VRAM ${sample.vramPercent}%`,
      tone: resolveTelemetryTone(sample),
      tooltip,
      icon: 'pi pi-microchip'
    },
    {
      id: 'crystools-queue-telemetry',
      label: 'Q',
      text: queue.isExecuting
        ? `Running ${queue.running} (+${queue.pending})`
        : `Idle (${queue.pending})`,
      tone: queue.isExecuting ? 'ok' : 'neutral',
      tooltip: queue.activeNodeId
        ? `Active node: ${queue.activeNodeId}`
        : 'Prompt queue idle'
    }
  ]
}

function formatDurationMs(durationMs: number): string {
  const clamped = Math.max(0, Math.round(durationMs))
  if (clamped < 1000) return `${clamped}ms`
  return `${(clamped / 1000).toFixed(2)}s`
}

function extractReportedMetric(
  output: Readonly<Record<string, unknown>>,
  keys: readonly string[]
): number | undefined {
  for (const key of keys) {
    const raw = output[key]
    if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
      return raw
    }
  }
  return undefined
}

function formatNodeResourceBadge(
  durationMs: number,
  vramPercent: number | undefined
): string {
  const timeText = formatDurationMs(durationMs)
  if (vramPercent === undefined) return timeText
  return `${timeText} · ${Math.round(vramPercent)}% VRAM`
}

function sanitizeImageUrl(url: string | undefined): string | undefined {
  if (!url) return undefined
  const trimmed = url.trim()
  const isSafePrefix =
    trimmed.startsWith('/') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('data:image/')
  return isSafePrefix ? trimmed.replace(/["\\()]/g, '') : undefined
}

function parseCompareState(value: WidgetValue): ImageCompareState {
  if (!isRecord(value)) return DEFAULT_COMPARE_STATE
  return {
    split: clamp(
      Math.round(readFiniteNumber(value, 'split', DEFAULT_COMPARE_STATE.split)),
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

function styleCompareLayer(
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

function createStageTag(text: string, side: 'left' | 'right'): HTMLElement {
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

function buildCompareStage(state: ImageCompareState, theme: ThemeTokens) {
  const stage = document.createElement('div')
  stage.style.position = 'relative'
  stage.style.width = '100%'
  stage.style.height = '112px'
  stage.style.borderRadius = '4px'
  stage.style.overflow = 'hidden'
  stage.style.border = `1px solid ${theme.border}`

  const rightLayer = document.createElement('div')
  const leftLayer = document.createElement('div')
  const divider = document.createElement('div')
  divider.style.position = 'absolute'
  divider.style.top = '0'
  divider.style.bottom = '0'
  divider.style.width = '2px'
  divider.style.background = theme.accent
  divider.style.pointerEvents = 'none'

  const leftTag = createStageTag(state.leftLabel, 'left')
  const rightTag = createStageTag(state.rightLabel, 'right')
  stage.append(rightLayer, leftLayer, divider, leftTag, rightTag)
  return { stage, leftLayer, rightLayer, divider, leftTag, rightTag }
}

function renderImageCompareWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
  signal: AbortSignal
): void {
  let current = parseCompareState(binding.getValue())
  const root = document.createElement('div')
  root.dataset.simulacrumWidget = 'CRYSTOOLS_IMAGE_COMPARE'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.padding = '6px'
  root.style.borderRadius = '6px'
  root.style.border = `1px solid ${binding.theme.border}`
  root.style.background = binding.theme.surface
  root.style.color = binding.theme.text

  const view = buildCompareStage(current, binding.theme)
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
  readout.style.color = binding.theme.textMuted

  const applyState = (next: ImageCompareState) => {
    current = next
    styleCompareLayer(view.leftLayer, next.leftUrl, LEFT_FALLBACK_BG)
    styleCompareLayer(view.rightLayer, next.rightUrl, RIGHT_FALLBACK_BG)
    view.leftLayer.style.clipPath = `inset(0 ${100 - next.split}% 0 0)`
    view.divider.style.left = `${next.split}%`
    view.leftTag.textContent = next.leftLabel
    view.rightTag.textContent = next.rightLabel
    slider.value = String(next.split)
    readout.textContent = `${next.split}%`
  }

  slider.addEventListener(
    'input',
    () => {
      const split = clamp(Number(slider.value), 0, 100)
      const next: ImageCompareState = { ...current, split }
      applyState(next)
      binding.setValue(serializeCompareState(next))
    },
    { signal }
  )

  controls.append(slider, readout)
  root.append(view.stage, controls)
  applyState(current)
  container.append(root)

  const stopChange = binding.onChange((raw) => {
    if (!signal.aborted) applyState(parseCompareState(raw))
  })
  const stopTheme = binding.onThemeChange((nextTheme) => {
    root.style.border = `1px solid ${nextTheme.border}`
    root.style.background = nextTheme.surface
    root.style.color = nextTheme.text
    view.stage.style.border = `1px solid ${nextTheme.border}`
    view.divider.style.background = nextTheme.accent
    readout.style.color = nextTheme.textMuted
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

/** Simulacrum of ComfyUI-Crystools translated to Proposal D (`@comfyorg/ext-ecs`). */
export const crystoolsEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/crystools',
  version: '1.0.0',
  components: [NODE_EXEC_METRICS],
  settings: [LIVE_TELEMETRY_SETTING, SLOW_THRESHOLD_SETTING],
  commands: [
    {
      token: REFRESH_TELEMETRY_CMD,
      run(ctx) {
        const queue = ctx.world.resource(QueueStatus)
        const sample = deriveTelemetrySnapshot(queue, ctx.world.tick)
        ctx.cmd.notify({
          severity: 'info',
          summary: 'Crystools Telemetry Snapshot',
          detail: `CPU ${sample.cpuPercent}% · GPU ${sample.gpuPercent}% · VRAM ${sample.vramPercent}%`
        })
      }
    },
    {
      token: CLEAR_TIMINGS_CMD,
      run(ctx) {
        for (const nodeId of ctx.world.query({ with: [NODE_EXEC_METRICS] })) {
          ctx.cmd.setComponent(nodeId, NODE_EXEC_METRICS, undefined)
        }
        ctx.cmd.notify({
          severity: 'info',
          summary: 'Cleared Crystools execution resource badges'
        })
      }
    }
  ],
  systems: {
    present: [
      {
        id: 'crystools-app-chrome-telemetry',
        run(ctx) {
          const enabled = ctx.setting(LIVE_TELEMETRY_SETTING)
          if (!enabled) {
            ctx.setAppChrome({ topBarBadges: [], actionBarButtons: [] })
            return
          }
          const queue = ctx.resource(QueueStatus)
          ctx.setAppChrome({
            topBarBadges: buildTopBarBadges(queue, ctx.tick),
            actionBarButtons: [
              {
                id: 'crystools-refresh-stats',
                icon: 'pi pi-chart-bar',
                label: 'Stats',
                tooltip: 'Refresh Crystools telemetry snapshot',
                command: REFRESH_TELEMETRY_CMD,
                active: queue.isExecuting
              }
            ]
          })
        }
      }
    ]
  },
  observers: [
    observe('execution:nodeExecuting', (event, ctx) => {
      ctx.set(event.nodeId, NODE_EXEC_METRICS, {
        status: 'executing',
        startedAt: event.at
      })
      ctx.setBadge(event.nodeId, 'crystools-resource', {
        text: 'GPU …',
        tone: 'active',
        slot: 'header',
        tooltip: 'Node is currently executing'
      })
    }),
    observe('execution:nodeExecuted', (event, ctx) => {
      const prev = ctx.get(event.nodeId, NODE_EXEC_METRICS)
      const reportedMs = extractReportedMetric(event.output, [
        'execution_time_ms',
        'duration_ms'
      ])
      const vramPercent = extractReportedMetric(event.output, [
        'vram_used_percent',
        'vram_percent'
      ])
      const now = event.at ?? Date.now()
      const elapsedMs =
        prev?.startedAt !== undefined ? Math.max(0, now - prev.startedAt) : 0
      const durationMs = reportedMs ?? elapsedMs
      const slowThreshold = ctx.setting(SLOW_THRESHOLD_SETTING)
      const isSlow = durationMs >= slowThreshold

      ctx.set(event.nodeId, NODE_EXEC_METRICS, {
        status: 'executed',
        startedAt: prev?.startedAt,
        durationMs,
        vramPercent
      })
      ctx.setBadge(event.nodeId, 'crystools-resource', {
        text: formatNodeResourceBadge(durationMs, vramPercent),
        tone: isSlow ? 'warn' : 'ok',
        slot: 'header',
        tooltip: isSlow
          ? `Slow execution (>= ${slowThreshold}ms)`
          : 'Last node execution metrics'
      })
    })
  ],
  menus: [
    {
      target: 'canvas',
      items: [
        {
          id: 'crystools-refresh-telemetry-menu',
          label: 'Refresh Telemetry Snapshot',
          group: 'Crystools',
          order: 10,
          command: REFRESH_TELEMETRY_CMD
        },
        {
          id: 'crystools-clear-timings-menu',
          label: 'Clear Execution Resource Badges',
          group: 'Crystools',
          order: 20,
          command: CLEAR_TIMINGS_CMD
        }
      ]
    }
  ],
  widgetRenderers: [
    {
      id: 'crystools-image-compare',
      widgetType: 'CRYSTOOLS_IMAGE_COMPARE',
      sizing: { minHeight: 168, grow: true },
      interaction: { captureDrag: true },
      serialize: false,
      defaultValue: serializeCompareState(DEFAULT_COMPARE_STATE),
      render: renderImageCompareWidget
    }
  ]
})
