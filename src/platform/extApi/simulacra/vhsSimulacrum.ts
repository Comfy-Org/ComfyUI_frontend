import type {
  ExtensionActivate,
  JsonValue,
  WidgetBinding
} from '@/platform/extApi/types'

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

/** Simulacrum of ComfyUI-VideoHelperSuite built strictly on `@comfyorg/ext`. */
export const activateVhsSimulacrum: ExtensionActivate = (ctx) => {
  const activeAnalyses = new Set<string>()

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

  ctx.components.define({
    key: 'vhs.kvState',
    target: 'node',
    parse: parseKvState,
    migrateLegacy: migrateLegacyKvState,
    persist: true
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
