import type {
  ComfyExtensionContext,
  DocumentReader,
  DocumentUid,
  ExtensionActivate,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

interface KeyframeRow {
  readonly frame: number
  readonly prompt: string
}

const DEFAULT_SCHEDULE: readonly KeyframeRow[] = [
  { frame: 0, prompt: 'sunrise over snowy peaks' },
  { frame: 24, prompt: 'golden hour alpine valley' },
  { frame: 48, prompt: 'starlit mountain ridge' }
]
const FRAME_STEP = 24
const MAX_OVERLAY_PROMPT_LEN = 36

function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseFrameKey(rawKey: string): number | undefined {
  if (!/^\d+$/.test(rawKey.trim())) return undefined
  const parsed = Number.parseInt(rawKey.trim(), 10)
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : undefined
}

function parseSchedule(value: JsonValue | undefined): KeyframeRow[] {
  if (!isJsonObject(value)) return []
  const rows: KeyframeRow[] = []
  for (const [key, val] of Object.entries(value)) {
    const frame = parseFrameKey(key)
    if (frame === undefined || typeof val !== 'string') continue
    rows.push({ frame, prompt: val })
  }
  return rows.sort((a, b) => a.frame - b.frame)
}

function serializeSchedule(rows: readonly KeyframeRow[]): JsonValue {
  const sorted = [...rows].sort((a, b) => a.frame - b.frame)
  const out: Record<string, JsonValue> = {}
  for (const row of sorted) {
    out[String(Math.max(0, Math.floor(row.frame)))] = row.prompt
  }
  return out
}

function truncatePrompt(text: string): string {
  const trimmed = text.trim()
  if (trimmed.length === 0) return '(empty)'
  if (trimmed.length <= MAX_OVERLAY_PROMPT_LEN) return trimmed
  return `${trimmed.slice(0, MAX_OVERLAY_PROMPT_LEN - 1)}…`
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
  frameInput.dataset.field = 'frame'
  frameInput.value = String(row.frame)
  styleControl(frameInput, theme, '2px 4px')
  frameInput.addEventListener(
    'change',
    () => {
      const parsed = Number.parseInt(frameInput.value, 10)
      const safeFrame = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
      handlers.onFrameChange(index, safeFrame)
    },
    { signal }
  )

  const promptInput = document.createElement('input')
  promptInput.type = 'text'
  promptInput.dataset.field = 'prompt'
  promptInput.value = row.prompt
  promptInput.placeholder = 'Keyframe prompt...'
  styleControl(promptInput, theme, '2px 6px')
  promptInput.addEventListener(
    'change',
    () => {
      handlers.onPromptChange(index, promptInput.value)
    },
    { signal }
  )

  const removeBtn = document.createElement('button')
  removeBtn.type = 'button'
  removeBtn.dataset.action = 'remove'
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

function nextFrameIndex(rows: readonly KeyframeRow[]): number {
  const last = rows.at(-1)
  return last ? last.frame + FRAME_STEP : 0
}

function applyKeyframeStepOverlay(
  ctx: ComfyExtensionContext,
  stepCursors: Map<string, number>,
  docUid: DocumentUid,
  nodeId: NodeId,
  rows: readonly KeyframeRow[]
): void {
  const key = `${docUid}:${nodeId}`
  if (rows.length === 0) {
    stepCursors.delete(key)
    ctx.nodes.setStatus(docUid, nodeId, {
      level: 'warning',
      text: 'No keyframes scheduled'
    })
    ctx.nodes.setProgress(docUid, nodeId, null)
    return
  }

  const prev = stepCursors.get(key)
  const nextIndex = prev === undefined ? 0 : (prev + 1) % rows.length
  stepCursors.set(key, nextIndex)
  const active = rows[nextIndex]
  const progress = rows.length > 1 ? nextIndex / (rows.length - 1) : 1
  ctx.nodes.setStatus(docUid, nodeId, {
    level: 'info',
    text: `Frame ${active.frame} (${nextIndex + 1}/${rows.length}): ${truncatePrompt(active.prompt)}`
  })
  ctx.nodes.setProgress(docUid, nodeId, progress)
}

function resolveScheduleRows(
  doc: DocumentReader,
  nodeId: NodeId
): KeyframeRow[] {
  const node = doc.getNode(nodeId)
  const widget = node?.widgets.find((w) => w.type === 'FIZZ_PROMPT_SCHEDULE')
  const raw = widget
    ? doc.getWidgetValue(nodeId, widget.name)
    : doc.getWidgetValue(nodeId, 'prompt_schedule')
  const parsed = parseSchedule(raw)
  return parsed.length > 0 ? parsed : [...DEFAULT_SCHEDULE]
}

function renderScheduleWidget(
  ctx: ComfyExtensionContext,
  stepCursors: Map<string, number>,
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme

  const root = document.createElement('div')
  root.dataset.simulacrumWidget = 'FIZZ_PROMPT_SCHEDULE'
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
  header.style.alignItems = 'center'
  header.style.justifyContent = 'space-between'
  header.style.gap = '6px'

  const countLabel = document.createElement('span')
  countLabel.dataset.role = 'count'
  countLabel.style.color = theme.textMuted

  const toolbar = document.createElement('div')
  toolbar.style.display = 'flex'
  toolbar.style.gap = '4px'

  const stepBtn = document.createElement('button')
  stepBtn.type = 'button'
  stepBtn.dataset.action = 'step'
  stepBtn.textContent = 'Step Keyframes'
  stepBtn.style.cursor = 'pointer'
  styleControl(stepBtn, theme, '2px 6px')

  const addBtn = document.createElement('button')
  addBtn.type = 'button'
  addBtn.dataset.action = 'add'
  addBtn.textContent = '+ Frame'
  addBtn.style.cursor = 'pointer'
  styleControl(addBtn, theme, '2px 6px')

  toolbar.append(stepBtn, addBtn)
  header.append(countLabel, toolbar)

  const listEl = document.createElement('div')
  listEl.dataset.role = 'rows'
  listEl.style.display = 'flex'
  listEl.style.flexDirection = 'column'
  listEl.style.gap = '4px'

  root.append(header, listEl)
  container.append(root)

  let rowAbort = new AbortController()

  const renderRows = (
    value: JsonValue | undefined,
    onCommit: (rows: readonly KeyframeRow[]) => void
  ) => {
    if (signal.aborted) return
    rowAbort.abort()
    rowAbort = new AbortController()
    const rows = parseSchedule(value)
    countLabel.textContent = `${rows.length} keyframes`
    listEl.replaceChildren()

    const handlers = {
      onFrameChange(index: number, nextFrame: number) {
        const next = rows.map((row, idx) =>
          idx === index ? { frame: nextFrame, prompt: row.prompt } : row
        )
        onCommit(next)
      },
      onPromptChange(index: number, nextPrompt: string) {
        const next = rows.map((row, idx) =>
          idx === index ? { frame: row.frame, prompt: nextPrompt } : row
        )
        onCommit(next)
      },
      onRemove(index: number) {
        onCommit(rows.filter((_, idx) => idx !== index))
      }
    }

    for (const [index, row] of rows.entries()) {
      listEl.append(
        buildRowElement(row, index, theme, handlers, rowAbort.signal)
      )
    }
  }

  const commitRows = (rows: readonly KeyframeRow[]) => {
    const serialized = serializeSchedule(rows)
    binding.setValue(serialized)
    renderRows(serialized, commitRows)
  }

  const redraw = (value: JsonValue | undefined) => {
    renderRows(value, commitRows)
  }

  addBtn.addEventListener(
    'click',
    () => {
      const current = parseSchedule(binding.getValue())
      const frame = nextFrameIndex(current)
      commitRows([...current, { frame, prompt: '' }])
    },
    { signal }
  )

  stepBtn.addEventListener(
    'click',
    () => {
      const rows = parseSchedule(binding.getValue())
      applyKeyframeStepOverlay(
        ctx,
        stepCursors,
        binding.documentUid,
        binding.nodeId,
        rows
      )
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
    styleControl(stepBtn, theme, '2px 6px')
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

function formatSchedulePromptString(rows: readonly KeyframeRow[]): string {
  return rows
    .map((row) => `"${row.frame}": ${JSON.stringify(row.prompt)}`)
    .join(',\n')
}

/** Simulacrum of FizzNodes / AnimateDiff prompt-travel schedule editor on Proposal H (`@comfyorg/ext`). */
export const activatePromptTravelSimulacrum: ExtensionActivate = (ctx) => {
  const stepCursors = new Map<string, number>()

  ctx.widgets.defineType('FIZZ_PROMPT_SCHEDULE', {
    sizing: { minHeight: 168, grow: true },
    defaultValue: serializeSchedule(DEFAULT_SCHEDULE),
    render(container, binding, signal) {
      renderScheduleWidget(ctx, stepCursors, container, binding, signal)
    }
  })

  ctx.present.forAllNodes((node) => {
    const scheduleWidget = node.widgets.find(
      (w) => w.type === 'FIZZ_PROMPT_SCHEDULE'
    )
    if (!scheduleWidget) return undefined
    const rows = parseSchedule(scheduleWidget.value)
    return {
      badges: [
        {
          id: 'keyframe-count',
          text: `${rows.length} KF`,
          tone: 'info',
          slot: 'header'
        }
      ]
    }
  })

  ctx.queue.registerPromptTransform({
    id: 'fizz-schedule-serialize',
    stage: 'template',
    transform({ widget, value }) {
      if (widget.type !== 'FIZZ_PROMPT_SCHEDULE') return value
      const rows = parseSchedule(value)
      return rows.length > 0 ? formatSchedulePromptString(rows) : value
    }
  })

  ctx.rules.onNodeDoubleClick(({ doc, nodeId }) => {
    const node = doc.getNode(nodeId)
    if (!node?.widgets.some((w) => w.type === 'FIZZ_PROMPT_SCHEDULE')) return
    const rows = resolveScheduleRows(doc, nodeId)
    applyKeyframeStepOverlay(ctx, stepCursors, doc.info.uid, nodeId, rows)
  })

  ctx.menus.addAction({
    id: 'fizz-step-keyframes',
    target: 'node',
    group: 'FizzNodes',
    order: 10,
    label: 'Step Keyframes',
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      const rows = resolveScheduleRows(menuCtx.doc, menuCtx.nodeId)
      applyKeyframeStepOverlay(
        ctx,
        stepCursors,
        menuCtx.doc.info.uid,
        menuCtx.nodeId,
        rows
      )
    }
  })

  ctx.menus.addAction({
    id: 'fizz-clear-keyframe-overlay',
    target: 'node',
    group: 'FizzNodes',
    order: 20,
    label: 'Clear Keyframe Overlay',
    when(menuCtx) {
      if (!menuCtx.nodeId) return false
      return stepCursors.has(`${menuCtx.doc.info.uid}:${menuCtx.nodeId}`)
    },
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      stepCursors.delete(`${menuCtx.doc.info.uid}:${menuCtx.nodeId}`)
      ctx.nodes.setStatus(menuCtx.doc.info.uid, menuCtx.nodeId, null)
      ctx.nodes.setProgress(menuCtx.doc.info.uid, menuCtx.nodeId, null)
    }
  })
}
