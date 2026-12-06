import { abortPrompt } from '@/platform/extApiEcs/promptPipeline'
import {
  NodeMeta,
  WidgetMeta,
  Widgets,
  defineComponent,
  defineExtension
} from '@/platform/extApiEcs/tokens'
import type {
  AttachedWidgetBinding,
  EcsExtensionDefinition,
  JsonValue,
  NodeId,
  PresentCtx,
  ThemeTokens,
  WidgetRendererBinding,
  WidgetValue,
  WorldReader
} from '@/platform/extApiEcs/types'

interface KeyframeRow {
  readonly frame: number
  readonly prompt: string
}

interface PromptTravelPreviewState {
  readonly frames: readonly KeyframeRow[]
  readonly error?: string
}

type ScheduleParseOutcome =
  | { readonly ok: true; readonly rows: readonly KeyframeRow[] }
  | { readonly ok: false; readonly error: string }

const SCHEDULE_WIDGET_TYPE = 'FIZZ_PROMPT_SCHEDULE'
const SCHEDULE_NODE_TYPES = [
  'BatchPromptSchedule',
  'PromptTravelSchedule',
  'CLIPTextEncode'
] as const
const FRAME_STEP = 24

const DEFAULT_SCHEDULE: readonly KeyframeRow[] = [
  { frame: 0, prompt: 'sunrise over {snowy|misty} peaks' },
  { frame: 24, prompt: 'golden hour {alpine|forest} valley' },
  { frame: 48, prompt: 'starlit mountain ridge' }
]

const PROMPT_TRAVEL_PREVIEW = defineComponent<PromptTravelPreviewState, false>(
  'promptTravel:preview',
  {
    target: 'node',
    persist: false,
    defaultValue: () => ({ frames: [] })
  }
)

function isJsonObject(
  value: WidgetValue
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseFrameKey(rawKey: string): number | undefined {
  const trimmed = rawKey.trim()
  if (!/^\d+$/.test(trimmed)) return undefined
  const parsed = Number.parseInt(trimmed, 10)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

function validateBraces(text: string): string | undefined {
  let depth = 0
  for (const ch of text) {
    if (ch === '{') {
      if (depth > 0) return 'Nested choice braces are not supported'
      depth += 1
    } else if (ch === '}') {
      if (depth === 0) return 'Unmatched closing brace "}" in prompt'
      depth -= 1
    }
  }
  return depth === 0 ? undefined : 'Unclosed choice brace "{" in prompt'
}

function expandChoiceGroups(
  text: string,
  pickIndex: number
):
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly error: string } {
  const braceErr = validateBraces(text)
  if (braceErr) return { ok: false, error: braceErr }

  let emptyGroupError: string | undefined
  const expanded = text.replace(/\{([^{}]*)\}/g, (_match, body: string) => {
    const options = body
      .split('|')
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
    if (options.length === 0) {
      emptyGroupError = 'Empty choice group "{}" in prompt'
      return ''
    }
    return options[pickIndex % options.length]
  })

  if (emptyGroupError) return { ok: false, error: emptyGroupError }
  return { ok: true, text: expanded }
}

function parseScheduleLine(line: string): KeyframeRow | string {
  const quoted = /^"([^"]+)"\s*:\s*"(.*)"\s*,?$/.exec(line)
  if (quoted) {
    const frame = parseFrameKey(quoted[1])
    if (frame === undefined) return `Invalid frame key "${quoted[1]}"`
    return { frame, prompt: quoted[2] }
  }
  const colonIdx = line.indexOf(':')
  if (colonIdx <= 0) return `Malformed schedule entry: "${line}"`
  const rawFrame = line.slice(0, colonIdx).trim()
  const frame = parseFrameKey(rawFrame)
  if (frame === undefined) return `Invalid frame index "${rawFrame}"`
  const rawPrompt = line
    .slice(colonIdx + 1)
    .trim()
    .replace(/,$/, '')
  const prompt = rawPrompt.replace(/^"(.*)"$/, '$1')
  return { frame, prompt }
}

function parseScheduleString(text: string): ScheduleParseOutcome {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)

  const rows: KeyframeRow[] = []
  for (const line of lines) {
    const parsed = parseScheduleLine(line)
    if (typeof parsed === 'string') return { ok: false, error: parsed }
    rows.push(parsed)
  }
  rows.sort((a, b) => a.frame - b.frame)
  return { ok: true, rows }
}

function parseScheduleObject(
  obj: Readonly<Record<string, JsonValue>>
): ScheduleParseOutcome {
  const rows: KeyframeRow[] = []
  for (const [key, val] of Object.entries(obj)) {
    const frame = parseFrameKey(key)
    if (frame === undefined)
      return { ok: false, error: `Invalid frame key "${key}"` }
    if (typeof val !== 'string') {
      return { ok: false, error: `Frame ${frame} prompt must be a string` }
    }
    rows.push({ frame, prompt: val })
  }
  rows.sort((a, b) => a.frame - b.frame)
  return { ok: true, rows }
}

function isScheduleText(text: string): boolean {
  const trimmed = text.trim()
  return /^"?-?[a-z0-9_]+"?\s*:/im.test(trimmed)
}

function expandScheduleRows(
  rows: readonly KeyframeRow[]
): ScheduleParseOutcome {
  const expanded: KeyframeRow[] = []
  for (const [index, row] of rows.entries()) {
    const res = expandChoiceGroups(row.prompt, index)
    if (!res.ok) return { ok: false, error: `Frame ${row.frame}: ${res.error}` }
    expanded.push({ frame: row.frame, prompt: res.text })
  }
  return { ok: true, rows: expanded }
}

function evaluateScheduleValue(value: WidgetValue): ScheduleParseOutcome {
  if (isJsonObject(value)) {
    const parsed = parseScheduleObject(value)
    return parsed.ok ? expandScheduleRows(parsed.rows) : parsed
  }
  if (typeof value === 'string') {
    if (isScheduleText(value)) {
      const parsed = parseScheduleString(value)
      return parsed.ok ? expandScheduleRows(parsed.rows) : parsed
    }
    const expanded = expandChoiceGroups(value, 0)
    return expanded.ok
      ? { ok: true, rows: [{ frame: 0, prompt: expanded.text }] }
      : { ok: false, error: expanded.error }
  }
  return { ok: true, rows: [] }
}

function formatSchedulePromptString(rows: readonly KeyframeRow[]): string {
  return rows
    .map((row) => `"${row.frame}": ${JSON.stringify(row.prompt)}`)
    .join(',\n')
}

function serializeSchedule(rows: readonly KeyframeRow[]): JsonValue {
  const sorted = [...rows].sort((a, b) => a.frame - b.frame)
  const out: Record<string, JsonValue> = {}
  for (const row of sorted) {
    out[String(Math.max(0, Math.floor(row.frame)))] = row.prompt
  }
  return out
}

function parseEditableRows(value: WidgetValue): KeyframeRow[] {
  if (!isJsonObject(value)) return []
  const parsed = parseScheduleObject(value)
  return parsed.ok ? [...parsed.rows] : []
}

function styleControl(
  el: HTMLElement,
  theme: ThemeTokens,
  padding: string
): void {
  el.style.padding = padding
  el.style.borderRadius = '4px'
  el.style.border = `1px solid ${theme.border}`
  el.style.background = theme.surfaceHover
  el.style.color = theme.text
  el.style.fontSize = '11px'
}

function buildRowElement(
  row: KeyframeRow,
  index: number,
  theme: ThemeTokens,
  handlers: {
    readonly onFrameChange: (index: number, nextFrame: number) => void
    readonly onPromptChange: (index: number, nextPrompt: string) => void
    readonly onRemove: (index: number) => void
  },
  signal: AbortSignal
): HTMLDivElement {
  const rowEl = document.createElement('div')
  rowEl.dataset.keyframeFrame = String(row.frame)
  rowEl.style.display = 'grid'
  rowEl.style.gridTemplateColumns = '56px minmax(0, 1fr) 24px'
  rowEl.style.gap = '4px'
  rowEl.style.alignItems = 'center'

  const frameInput = document.createElement('input')
  frameInput.type = 'number'
  frameInput.min = '0'
  frameInput.step = '1'
  frameInput.value = String(row.frame)
  styleControl(frameInput, theme, '2px 4px')
  frameInput.addEventListener(
    'change',
    () => {
      const parsed = Number.parseInt(frameInput.value, 10)
      handlers.onFrameChange(
        index,
        Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
      )
    },
    { signal }
  )

  const promptInput = document.createElement('input')
  promptInput.type = 'text'
  promptInput.value = row.prompt
  promptInput.placeholder = 'Keyframe prompt (supports {a|b|c})...'
  styleControl(promptInput, theme, '2px 6px')
  promptInput.addEventListener(
    'change',
    () => handlers.onPromptChange(index, promptInput.value),
    { signal }
  )

  const removeBtn = document.createElement('button')
  removeBtn.type = 'button'
  removeBtn.textContent = '×'
  removeBtn.title = 'Remove keyframe'
  styleControl(removeBtn, theme, '2px 0')
  removeBtn.style.cursor = 'pointer'
  removeBtn.addEventListener('click', () => handlers.onRemove(index), {
    signal
  })

  rowEl.append(frameInput, promptInput, removeBtn)
  return rowEl
}

function renderScheduleWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  const root = document.createElement('div')
  root.dataset.simulacrumWidget = SCHEDULE_WIDGET_TYPE
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.padding = '8px'
  root.style.borderRadius = '6px'
  root.style.border = `1px solid ${theme.border}`
  root.style.background = theme.surface
  root.style.color = theme.text
  root.style.fontSize = '11px'

  const header = document.createElement('div')
  header.style.display = 'flex'
  header.style.justifyContent = 'space-between'
  header.style.alignItems = 'center'

  const countLabel = document.createElement('span')
  countLabel.style.color = theme.textMuted

  const addBtn = document.createElement('button')
  addBtn.type = 'button'
  addBtn.textContent = '+ Frame'
  addBtn.style.cursor = 'pointer'
  styleControl(addBtn, theme, '2px 6px')

  const listEl = document.createElement('div')
  listEl.style.display = 'flex'
  listEl.style.flexDirection = 'column'
  listEl.style.gap = '4px'

  header.append(countLabel, addBtn)
  root.append(header, listEl)
  container.append(root)

  let rowAbort = new AbortController()

  const commitRows = (rows: readonly KeyframeRow[]) => {
    const serialized = serializeSchedule(rows)
    binding.setValue(serialized)
    redraw(serialized)
  }

  const redraw = (value: WidgetValue) => {
    if (signal.aborted) return
    rowAbort.abort()
    rowAbort = new AbortController()
    const rows = parseEditableRows(value)
    countLabel.textContent = `${rows.length} keyframes`
    listEl.replaceChildren()

    const handlers = {
      onFrameChange(idx: number, nextFrame: number) {
        commitRows(
          rows.map((r, i) =>
            i === idx ? { frame: nextFrame, prompt: r.prompt } : r
          )
        )
      },
      onPromptChange(idx: number, nextPrompt: string) {
        commitRows(
          rows.map((r, i) =>
            i === idx ? { frame: r.frame, prompt: nextPrompt } : r
          )
        )
      },
      onRemove(idx: number) {
        commitRows(rows.filter((_, i) => i !== idx))
      }
    }

    for (const [idx, row] of rows.entries()) {
      listEl.append(buildRowElement(row, idx, theme, handlers, rowAbort.signal))
    }
  }

  addBtn.addEventListener(
    'click',
    () => {
      const current = parseEditableRows(binding.getValue())
      const last = current.at(-1)
      const nextFrame = last ? last.frame + FRAME_STEP : 0
      commitRows([...current, { frame: nextFrame, prompt: '' }])
    },
    { signal }
  )

  redraw(binding.getValue())
  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    root.style.border = `1px solid ${theme.border}`
    root.style.background = theme.surface
    root.style.color = theme.text
    countLabel.style.color = theme.textMuted
    styleControl(addBtn, theme, '2px 6px')
    redraw(binding.getValue())
  })
  signal.addEventListener(
    'abort',
    () => {
      rowAbort.abort()
      stopChange()
      stopTheme()
      root.remove()
    },
    { once: true }
  )
}

function renderSchedulePreviewCompanion(
  container: HTMLElement,
  binding: AttachedWidgetBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  const root = document.createElement('div')
  root.dataset.attachedWidget = 'prompt-travel-preview'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '4px'
  root.style.padding = '6px 8px'
  root.style.borderRadius = '6px'
  root.style.border = `1px solid ${theme.border}`
  root.style.background = theme.surface
  root.style.color = theme.text
  root.style.fontSize = '11px'

  const redraw = () => {
    if (signal.aborted) return
    const preview = binding.getComponent(PROMPT_TRAVEL_PREVIEW)
    root.replaceChildren()
    if (preview?.error) {
      const err = document.createElement('div')
      err.dataset.role = 'schedule-error'
      err.textContent = `Schedule error: ${preview.error}`
      err.style.color = '#ef4444'
      root.append(err)
      return
    }
    const frames = preview?.frames ?? []
    if (frames.length === 0) {
      const empty = document.createElement('div')
      empty.textContent = 'No expanded schedule frames'
      empty.style.color = theme.textMuted
      root.append(empty)
      return
    }
    for (const item of frames) {
      const line = document.createElement('div')
      line.dataset.previewFrame = String(item.frame)
      line.textContent = `F${item.frame}: ${item.prompt}`
      root.append(line)
    }
  }

  redraw()
  container.append(root)
  const stopWorld = binding.onWorldChange(() => redraw())
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    root.style.border = `1px solid ${theme.border}`
    root.style.background = theme.surface
    root.style.color = theme.text
    redraw()
  })
  signal.addEventListener(
    'abort',
    () => {
      stopWorld()
      stopTheme()
      root.remove()
    },
    { once: true }
  )
}

function findScheduleWidgetName(
  world: WorldReader,
  nodeId: NodeId
): string | undefined {
  const meta = world.get(nodeId, WidgetMeta)
  const typed = meta?.widgets.find((w) => w.type === SCHEDULE_WIDGET_TYPE)
  if (typed) return typed.name
  const widgets = world.get(nodeId, Widgets)
  if (!widgets) return undefined
  if ('prompt_schedule' in widgets) return 'prompt_schedule'
  if ('schedule' in widgets) return 'schedule'
  return undefined
}

function presentScheduleNode(ctx: PresentCtx, nodeId: NodeId): void {
  const widgetName = findScheduleWidgetName(ctx, nodeId)
  if (!widgetName) return
  const raw = ctx.get(nodeId, Widgets)?.[widgetName]
  const outcome = evaluateScheduleValue(raw)
  if (!outcome.ok) {
    ctx.set(nodeId, PROMPT_TRAVEL_PREVIEW, { frames: [], error: outcome.error })
    ctx.setBadge(nodeId, 'prompt-travel-kf', {
      text: 'Schedule Err',
      tone: 'error',
      slot: 'header',
      tooltip: outcome.error
    })
    return
  }
  ctx.set(nodeId, PROMPT_TRAVEL_PREVIEW, { frames: outcome.rows })
  ctx.setBadge(nodeId, 'prompt-travel-kf', {
    text: `${outcome.rows.length} KF`,
    tone: 'info',
    slot: 'header'
  })
}

function shouldTransformInput(
  widgetName: string,
  nodeType: string,
  value: WidgetValue
): boolean {
  if (widgetName === 'prompt_schedule' || widgetName === 'schedule') return true
  if (
    nodeType === 'BatchPromptSchedule' ||
    nodeType === 'PromptTravelSchedule'
  ) {
    return true
  }
  if (typeof value === 'string') {
    return value.includes('{') || value.includes('}') || isScheduleText(value)
  }
  return false
}

/** Simulacrum of FizzNodes / Prompt Travel translated to Proposal D (`@comfyorg/ext-ecs`). */
export const promptTravelEcsExtension: EcsExtensionDefinition = defineExtension(
  {
    id: 'ecs-simulacra/prompt-travel',
    version: '1.0.0',
    components: [PROMPT_TRAVEL_PREVIEW],
    systems: {
      present: [
        {
          id: 'prompt-travel-preview-present',
          run(ctx) {
            for (const nodeId of ctx.query()) {
              const nodeType = ctx.get(nodeId, NodeMeta)?.type ?? ''
              if (
                SCHEDULE_NODE_TYPES.includes(
                  nodeType as (typeof SCHEDULE_NODE_TYPES)[number]
                ) ||
                findScheduleWidgetName(ctx, nodeId) !== undefined
              ) {
                presentScheduleNode(ctx, nodeId)
              }
            }
          }
        }
      ]
    },
    promptTransforms: [
      {
        id: 'prompt-travel-expand',
        stage: 'expand',
        transform(input, ctx) {
          if (
            !shouldTransformInput(input.widgetName, input.nodeType, input.value)
          ) {
            return input.value
          }
          const outcome = evaluateScheduleValue(input.value)
          if (!outcome.ok) {
            ctx.exec.set(input.nodeId, PROMPT_TRAVEL_PREVIEW, {
              frames: [],
              error: outcome.error
            })
            ctx.exec.setBadge(input.nodeId, 'prompt-travel-kf', {
              text: 'Schedule Err',
              tone: 'error',
              slot: 'header',
              tooltip: outcome.error
            })
            return abortPrompt(outcome.error)
          }

          ctx.exec.set(input.nodeId, PROMPT_TRAVEL_PREVIEW, {
            frames: outcome.rows
          })
          const isScheduleInput =
            isJsonObject(input.value) ||
            (typeof input.value === 'string' && isScheduleText(input.value))
          if (isScheduleInput) {
            return formatSchedulePromptString(outcome.rows)
          }
          return outcome.rows[0]?.prompt ?? input.value
        }
      }
    ],
    widgetRenderers: [
      {
        id: 'fizz-prompt-schedule-widget',
        widgetType: SCHEDULE_WIDGET_TYPE,
        sizing: { minHeight: 168, grow: true },
        defaultValue: serializeSchedule(DEFAULT_SCHEDULE),
        render: renderScheduleWidget
      }
    ],
    attachedWidgets: [
      {
        id: 'prompt-travel-schedule-preview',
        nodeTypes: SCHEDULE_NODE_TYPES,
        sizing: { minHeight: 64, maxHeight: 160 },
        serialize: false,
        render: renderSchedulePreviewCompanion
      }
    ]
  }
)
