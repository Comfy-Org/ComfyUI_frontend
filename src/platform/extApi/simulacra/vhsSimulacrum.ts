import { t } from '@/platform/extApi/schema'
import { defineComponent, defineNodeSpec } from '@/platform/extApi/tokens'
import type { JsonValue, WidgetBinding } from '@/platform/extApi/types'
import type { SimulacrumActivate } from '@/platform/extApi/simulacra/activate'

interface VhsVideoInfo {
  readonly fps: number
  readonly frames: number
  readonly resolution: string
}

const DEFAULT_VIDEO_INFO: VhsVideoInfo = {
  fps: 24,
  frames: 120,
  resolution: '1280x720'
}

function isJsonObject(
  value: JsonValue | undefined
): value is Record<string, JsonValue> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readVideoInfo(value: JsonValue | undefined): VhsVideoInfo {
  if (!isJsonObject(value)) {
    return DEFAULT_VIDEO_INFO
  }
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

function renderVideoInfoWidget(
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  const box = document.createElement('div')
  box.dataset.simulacrumWidget = 'VHS_VIDEO_INFO'
  box.style.display = 'grid'
  box.style.gridTemplateColumns = 'repeat(3, minmax(0, 1fr))'
  box.style.gap = '6px'
  box.style.padding = '8px'
  box.style.borderRadius = '6px'
  box.style.border = `1px solid ${binding.theme.border}`
  box.style.background = binding.theme.surface
  box.style.color = binding.theme.text
  box.style.fontSize = '11px'

  const redraw = (value: JsonValue | undefined) => {
    if (signal.aborted) return
    const info = readVideoInfo(value)
    box.replaceChildren()
    const stats = [
      ['FPS', String(info.fps)],
      ['Frames', String(info.frames)],
      ['Size', info.resolution]
    ] as const
    for (const [label, stat] of stats) {
      const cell = document.createElement('div')
      const title = document.createElement('div')
      title.textContent = label
      title.style.fontSize = '10px'
      title.style.color = binding.theme.textMuted
      const val = document.createElement('div')
      val.textContent = stat
      val.style.fontWeight = '600'
      cell.append(title, val)
      box.append(cell)
    }
  }

  redraw(binding.getValue())
  container.append(box)

  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    box.style.border = `1px solid ${nextTheme.border}`
    box.style.background = nextTheme.surface
    box.style.color = nextTheme.text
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

function parseKvState(raw: unknown): Record<string, string> | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined
  }
  const out: Record<string, string> = {}
  for (const [key, val] of Object.entries(raw)) {
    if (typeof val === 'string') out[key] = val
  }
  return out
}

function migrateLegacyKvState(
  legacy: Readonly<Record<string, unknown>>
): Record<string, string> | undefined {
  return parseKvState(legacy.vhs_kv)
}

const VHS_KV_STATE = defineComponent('vhs.kvState', {
  target: 'node',
  persist: true,
  schema: t.custom<Record<string, string>>(parseKvState),
  migrateLegacy: migrateLegacyKvState
})

const VHS_VIDEO_COMBINE_SPEC = defineNodeSpec('VHS_VideoCombine', {
  widgets: {
    format: t.enum(['video/h264-mp4', 'image/gif', 'image/webp'], {
      default: 'video/h264-mp4'
    }),
    crf: t.number({ min: 0, max: 51, default: 19 }),
    loop_count: t.number({ min: 0, max: 100, default: 0 })
  },
  outputs: ['VHS_FILENAMES']
})

/** Simulacrum of ComfyUI-VideoHelperSuite built on Proposal H (`@comfyorg/ext`). */
export const activateVhsSimulacrum: SimulacrumActivate = (ctx) => {
  const activeAnalyses = new Set<string>()
  ctx.components.register(VHS_KV_STATE)
  ctx.defs.setTypeColor('VHS_FILENAMES', '#22c55e')

  ctx.widgets.defineType('VHS_VIDEO_INFO', {
    sizing: { minHeight: 72 },
    serialize: false,
    defaultValue: {
      fps: DEFAULT_VIDEO_INFO.fps,
      frames: DEFAULT_VIDEO_INFO.frames,
      resolution: DEFAULT_VIDEO_INFO.resolution
    },
    render: renderVideoInfoWidget
  })

  ctx.present.forNode(VHS_VIDEO_COMBINE_SPEC, (node) => {
    const { format } = node.widgets
    return {
      slots: {
        VHS_FILENAMES: { color: '#22c55e', shape: 'box' }
      },
      widgets: {
        crf:
          format === 'image/gif' ? { state: 'hidden' } : { state: 'visible' },
        loop_count:
          format === 'video/h264-mp4'
            ? { state: 'disabled', reason: 'MP4 containers ignore loop_count' }
            : { state: 'visible' }
      }
    }
  })

  ctx.queue.onNodeExecuted((event, present) => {
    const gifs = event.output.gifs
    if (!Array.isArray(gifs) || gifs.length === 0) return
    present.setStatus(event.nodeId, {
      level: 'info',
      text: `${gifs.length} clip${gifs.length === 1 ? '' : 's'}`
    })
  })

  ctx.documents.registerImporter({
    id: 'vhs-sidecar-json',
    extensions: ['.vhs.json'],
    maxBytes: 1_048_576,
    async parse(bytes) {
      try {
        const parsed = JSON.parse(new TextDecoder().decode(bytes)) as Record<
          string,
          JsonValue
        >
        const workflow = parsed.workflow
        if (isJsonObject(workflow)) {
          return { workflow }
        }
        return undefined
      } catch {
        return undefined
      }
    }
  })

  ctx.menus.addAction({
    id: 'vhs-simulate-analysis',
    target: 'node',
    group: 'VHS',
    order: 10,
    label(menuCtx) {
      const key = `${menuCtx.doc.info.uid}:${menuCtx.nodeId ?? ''}`
      return activeAnalyses.has(key)
        ? 'Clear Frame Analysis Overlay'
        : 'Simulate Frame Analysis'
    },
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      const key = `${menuCtx.doc.info.uid}:${menuCtx.nodeId}`
      if (activeAnalyses.has(key)) {
        activeAnalyses.delete(key)
        ctx.nodes.setStatus(menuCtx.doc.info.uid, menuCtx.nodeId, null)
        ctx.nodes.setProgress(menuCtx.doc.info.uid, menuCtx.nodeId, null)
        return
      }
      activeAnalyses.add(key)
      ctx.nodes.setStatus(menuCtx.doc.info.uid, menuCtx.nodeId, {
        level: 'info',
        text: 'Analyzing frames (65%)'
      })
      ctx.nodes.setProgress(menuCtx.doc.info.uid, menuCtx.nodeId, 0.65)
    }
  })
}
