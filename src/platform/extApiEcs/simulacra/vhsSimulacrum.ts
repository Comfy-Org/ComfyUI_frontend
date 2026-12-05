import { t } from '@/platform/extApiEcs/schema'
import {
  LegacyProperties,
  Links,
  Slots,
  Widgets,
  defineComponent,
  defineExtension,
  defineNodeSpec,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  EcsExtensionDefinition,
  JsonValue,
  LoadCtx,
  NodeId,
  PresentCtx,
  ThemeTokens,
  WidgetRendererBinding,
  WidgetValue
} from '@/platform/extApiEcs/types'

interface VhsVideoInfo {
  readonly fps: number
  readonly frames: number
  readonly resolution: string
}

interface VhsMetaValue {
  readonly kv: Readonly<Record<string, string>>
}

const VHS_FILENAMES_COLOR = '#22c55e'

const DEFAULT_VIDEO_INFO: VhsVideoInfo = {
  fps: 24,
  frames: 120,
  resolution: '1280x720'
}

const VhsVideoCombineSpec = defineNodeSpec('VHS_VideoCombine', {
  format: t.enum(['video/h264-mp4', 'image/gif', 'image/webp'], {
    default: 'video/h264-mp4'
  }),
  crf: t.number({ min: 0, max: 51, default: 19 }),
  loop_count: t.number({ min: 0, max: 100, default: 0 })
})

function isJsonObject(
  value: WidgetValue
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function extractStringRecord(
  raw: unknown
): Readonly<Record<string, string>> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined
  }
  const out: Record<string, string> = {}
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'string') out[key] = val
  }
  return out
}

function migrateLegacyVhsMeta(
  legacy: Readonly<Record<string, unknown>>
): VhsMetaValue | undefined {
  const kv = extractStringRecord(legacy.vhs_kv)
  return kv ? { kv } : undefined
}

const VhsMeta = defineComponent<VhsMetaValue>('vhs:meta', {
  target: 'node',
  persist: true,
  schema: t.object({
    kv: t.record(t.string())
  }),
  migrateLegacy: migrateLegacyVhsMeta
})

function readVideoInfo(value: WidgetValue): VhsVideoInfo {
  if (!isJsonObject(value)) return DEFAULT_VIDEO_INFO
  return {
    fps: typeof value.fps === 'number' ? value.fps : DEFAULT_VIDEO_INFO.fps,
    frames:
      typeof value.frames === 'number'
        ? value.frames
        : DEFAULT_VIDEO_INFO.frames,
    resolution:
      typeof value.resolution === 'string'
        ? value.resolution
        : DEFAULT_VIDEO_INFO.resolution
  }
}

function createStatCell(
  label: string,
  stat: string,
  theme: ThemeTokens
): HTMLElement {
  const cell = document.createElement('div')
  const title = document.createElement('div')
  title.textContent = label
  title.style.fontSize = '10px'
  title.style.color = theme.textMuted
  const val = document.createElement('div')
  val.textContent = stat
  val.style.fontWeight = '600'
  cell.append(title, val)
  return cell
}

function renderVideoInfoWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  const box = document.createElement('div')
  box.dataset.simulacrumWidget = 'VHS_VIDEO_INFO'
  box.style.display = 'grid'
  box.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))'
  box.style.gap = '6px'
  box.style.padding = '8px'
  box.style.borderRadius = '6px'
  box.style.border = `1px solid ${theme.border}`
  box.style.background = theme.surface
  box.style.color = theme.text
  box.style.fontSize = '11px'

  const redraw = (value: WidgetValue) => {
    if (signal.aborted) return
    const info = readVideoInfo(value)
    box.replaceChildren(
      createStatCell('FPS', String(info.fps), theme),
      createStatCell('Frames', String(info.frames), theme),
      createStatCell('Size', info.resolution, theme)
    )
  }

  redraw(binding.getValue())
  container.append(box)

  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    box.style.border = `1px solid ${theme.border}`
    box.style.background = theme.surface
    box.style.color = theme.text
    redraw(binding.getValue())
  })
  signal.addEventListener(
    'abort',
    () => {
      stopChange()
      stopTheme()
      box.remove()
    },
    { once: true }
  )
}

function isCrfInputConnected(ctx: PresentCtx, nodeId: NodeId): boolean {
  const links = ctx.get(nodeId, Links)
  if (links?.incoming.some((link) => link.targetSlot === 'crf')) {
    return true
  }
  const slots = ctx.get(nodeId, Slots)
  const crfSlotIndex =
    slots?.inputs.findIndex((slot) => slot.name === 'crf') ?? -1
  if (crfSlotIndex < 0) return false
  if (slots?.inputs[crfSlotIndex]?.isConnected) return true
  return (
    links?.incoming.some((link) => link.targetSlot === crfSlotIndex) ?? false
  )
}

function resolveFormatLabel(format: string): string {
  if (format === 'image/gif') return 'GIF'
  if (format === 'image/webp') return 'WEBP'
  return 'MP4'
}

function resolveCombineFormat(ctx: PresentCtx, nodeId: NodeId): string {
  const typed = ctx.get(nodeId, VhsVideoCombineSpec.widgets)
  if (typed) return typed.format
  const rawFormat = ctx.get(nodeId, Widgets)?.format
  return typeof rawFormat === 'string' ? rawFormat : 'video/h264-mp4'
}

function presentVhsCombineNodes(ctx: PresentCtx): void {
  for (const nodeId of ctx.query({ spec: VhsVideoCombineSpec })) {
    const format = resolveCombineFormat(ctx, nodeId)
    const crfConnected = isCrfInputConnected(ctx, nodeId)

    if (format === 'image/gif') {
      ctx.setWidgetUI(
        nodeId,
        'crf',
        crfConnected
          ? {
              state: 'disabled',
              reason: 'CRF input is linked; disconnect before hiding'
            }
          : { state: 'hidden' }
      )
    } else {
      ctx.setWidgetUI(nodeId, 'crf', { state: 'visible' })
    }

    ctx.setWidgetUI(
      nodeId,
      'loop_count',
      format === 'video/h264-mp4'
        ? { state: 'disabled', reason: 'MP4 containers ignore loop_count' }
        : { state: 'visible' }
    )

    ctx.setNodeUI(nodeId, { fitHeight: true })
    ctx.setSlotDecoration(nodeId, {
      direction: 'output',
      name: 'VHS_FILENAMES',
      color: VHS_FILENAMES_COLOR
    })
    ctx.setBadge(nodeId, 'vhs-format', {
      text: resolveFormatLabel(format),
      tone: 'info',
      slot: 'header'
    })
  }
}

function cleanupLegacyVhsProperties(ctx: LoadCtx): void {
  for (const nodeId of ctx.query()) {
    const legacy = ctx.get(nodeId, LegacyProperties)
    if (!legacy || !('vhs_kv' in legacy)) continue
    if (!ctx.has(nodeId, VhsMeta)) {
      const migrated = migrateLegacyVhsMeta(legacy)
      if (migrated) {
        ctx.set(nodeId, VhsMeta, migrated)
      }
    }
    ctx.cmd.deleteLegacyProperty(nodeId, 'vhs_kv')
  }
}

/** Bevy ECS (`@comfyorg/ext-ecs`) simulacrum of ComfyUI-VideoHelperSuite. */
export const vhsEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/vhs',
  version: '0.1.0',
  components: [VhsMeta],
  systems: {
    load: [{ id: 'vhs-legacy-cleanup', run: cleanupLegacyVhsProperties }],
    present: [{ id: 'vhs-combine-present', run: presentVhsCombineNodes }]
  },
  observers: [
    observe('execution:nodeExecuted', (payload, ctx) => {
      const gifs = payload.output.gifs
      if (!Array.isArray(gifs) || gifs.length === 0) return
      ctx.setBadge(payload.nodeId, 'vhs-output', {
        text: `${gifs.length} clip${gifs.length === 1 ? '' : 's'}`,
        tone: 'ok',
        slot: 'header'
      })
    })
  ],
  importHandlers: [
    {
      id: 'vhs-sidecar-json',
      extensions: ['.vhs.json'],
      maxBytes: 1_048_576,
      async parse({ bytes }) {
        try {
          const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<
            string,
            JsonValue
          >
          return isJsonObject(parsed.workflow)
            ? { workflow: parsed.workflow }
            : undefined
        } catch {
          return undefined
        }
      }
    }
  ],
  widgetRenderers: [
    {
      id: 'vhs-video-info-renderer',
      widgetType: 'VHS_VIDEO_INFO',
      sizing: { minHeight: 72 },
      serialize: false,
      defaultValue: {
        fps: DEFAULT_VIDEO_INFO.fps,
        frames: DEFAULT_VIDEO_INFO.frames,
        resolution: DEFAULT_VIDEO_INFO.resolution
      },
      render: renderVideoInfoWidget
    }
  ]
})
