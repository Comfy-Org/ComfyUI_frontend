import { defineCommand } from '@/platform/extApi/tokens'
import type {
  ComfyExtensionContext,
  CompletionItem,
  DocumentUid,
  ExtensionActivate,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

interface WildcardCatalogEntry {
  readonly name: string
  readonly sample: string
  readonly entryCount: number
}

const DEFAULT_WILDCARDS: readonly WildcardCatalogEntry[] = [
  {
    name: 'hair_color',
    sample: 'silver, auburn, midnight blue',
    entryCount: 18
  },
  {
    name: 'lighting_mood',
    sample: 'golden hour, neon rim, overcast',
    entryCount: 14
  },
  { name: 'camera_lens', sample: '35mm, 85mm f/1.4, macro', entryCount: 12 },
  {
    name: 'outfit_style',
    sample: 'techwear, trench coat, linen suit',
    entryCount: 26
  },
  {
    name: 'art_medium',
    sample: 'oil impasto, gouache, 35mm film',
    entryCount: 16
  }
]

const PROMPT_WIDGET_CANDIDATES = ['wildcard_text', 'prompt', 'text'] as const

function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function findWildcardCompletions(
  catalog: readonly WildcardCatalogEntry[],
  text: string,
  cursor: number,
  trigger: string
): readonly CompletionItem[] {
  const before = text.slice(0, cursor)
  const triggerIndex = before.lastIndexOf(trigger)
  if (triggerIndex < 0) return []
  const needle = before
    .slice(triggerIndex + trigger.length)
    .trim()
    .toLowerCase()
  if (needle.includes('__')) return []

  return catalog
    .filter((entry) => !needle || entry.name.toLowerCase().includes(needle))
    .map((entry) => ({
      label: `__${entry.name}__`,
      insertText: `__${entry.name}__`,
      detail: `${entry.entryCount} entries · ${entry.sample}`,
      replaceRange: [triggerIndex, cursor] as const
    }))
}

function findPromptWidgetName(
  ctx: ComfyExtensionContext,
  docUid: DocumentUid,
  nodeId: NodeId
): string | undefined {
  const doc = ctx.documents.get(docUid)
  const node = doc?.getNode(nodeId)
  if (!node) return undefined
  for (const candidate of PROMPT_WIDGET_CANDIDATES) {
    if (node.widgets.some((w) => w.name === candidate)) {
      return candidate
    }
  }
  const firstString = node.widgets.find((w) => w.type === 'STRING')
  return firstString?.name
}

function formatWildcardAppend(currentText: string, token: string): string {
  if (currentText.length === 0) return token
  if (currentText.endsWith(',')) return `${currentText} ${token}`
  return `${currentText}, ${token}`
}

function appendWildcardToNode(
  ctx: ComfyExtensionContext,
  binding: WidgetBinding,
  wildcardName: string
): void {
  const token = `__${wildcardName}__`
  binding.setValue(token)

  const doc = ctx.documents.get(binding.documentUid)
  if (!doc) return
  const targetWidget = findPromptWidgetName(
    ctx,
    binding.documentUid,
    binding.nodeId
  )
  if (!targetWidget) return

  const existing = doc.getWidgetValue(binding.nodeId, targetWidget)
  const currentText = typeof existing === 'string' ? existing.trimEnd() : ''
  const nextText = formatWildcardAppend(currentText, token)
  doc.edit((tx) => {
    tx.node(binding.nodeId).widgets({ [targetWidget]: nextText })
  })
}

function readSegsCount(
  output: Readonly<Record<string, JsonValue>>
): number | undefined {
  if (
    typeof output.segs_count === 'number' &&
    Number.isFinite(output.segs_count)
  ) {
    return Math.max(0, Math.round(output.segs_count))
  }
  if (Array.isArray(output.segs)) {
    return output.segs.length
  }
  return undefined
}

function applyPickerTheme(
  root: HTMLElement,
  input: HTMLInputElement,
  theme: ThemeTokens
): void {
  root.style.background = theme.surface
  root.style.borderColor = theme.border
  root.style.color = theme.text
  input.style.background = theme.surfaceHover
  input.style.borderColor = theme.border
  input.style.color = theme.text
}

function buildWildcardChip(
  entry: WildcardCatalogEntry,
  theme: ThemeTokens,
  onPick: () => void
): HTMLElement {
  const chip = document.createElement('button')
  chip.type = 'button'
  chip.textContent = `__${entry.name}__`
  chip.title = `${entry.entryCount} entries: ${entry.sample}`
  chip.style.fontSize = '10px'
  chip.style.padding = '2px 6px'
  chip.style.borderRadius = '4px'
  chip.style.border = `1px solid ${theme.border}`
  chip.style.background = theme.surfaceHover
  chip.style.color = theme.text
  chip.style.cursor = 'pointer'
  chip.addEventListener('click', onPick)
  return chip
}

function createWildcardPickerRenderer(
  ctx: ComfyExtensionContext,
  catalog: readonly WildcardCatalogEntry[],
  onRefreshRequested: () => Promise<void>
): (
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
) => void {
  return (container, binding, signal) => {
    let theme = binding.theme
    let filterText = ''

    const root = document.createElement('div')
    root.dataset.simulacrumWidget = 'IMPACT_WILDCARD_PICKER'
    root.style.display = 'flex'
    root.style.flexDirection = 'column'
    root.style.gap = '6px'
    root.style.padding = '6px'
    root.style.borderRadius = '6px'
    root.style.border = '1px solid'

    const toolbar = document.createElement('div')
    toolbar.style.display = 'flex'
    toolbar.style.gap = '4px'

    const search = document.createElement('input')
    search.type = 'search'
    search.placeholder = 'Filter wildcards...'
    search.setAttribute('aria-label', 'Filter wildcards')
    search.style.flex = '1'
    search.style.fontSize = '11px'
    search.style.padding = '2px 6px'
    search.style.borderRadius = '4px'
    search.style.border = '1px solid'

    const refreshBtn = document.createElement('button')
    refreshBtn.type = 'button'
    refreshBtn.textContent = 'Refresh'
    refreshBtn.style.fontSize = '10px'
    refreshBtn.style.padding = '2px 6px'
    refreshBtn.style.borderRadius = '4px'
    refreshBtn.style.cursor = 'pointer'

    const list = document.createElement('div')
    list.style.display = 'flex'
    list.style.flexWrap = 'wrap'
    list.style.gap = '4px'

    const redraw = () => {
      if (signal.aborted) return
      applyPickerTheme(root, search, theme)
      list.replaceChildren()
      const needle = filterText.trim().toLowerCase()
      const matches = catalog.filter(
        (entry) => !needle || entry.name.toLowerCase().includes(needle)
      )
      for (const entry of matches) {
        list.append(
          buildWildcardChip(entry, theme, () =>
            appendWildcardToNode(ctx, binding, entry.name)
          )
        )
      }
    }

    search.addEventListener('input', () => {
      filterText = search.value
      redraw()
    })

    refreshBtn.addEventListener('click', () => {
      void onRefreshRequested()
    })

    toolbar.append(search, refreshBtn)
    root.append(toolbar, list)
    redraw()
    container.append(root)

    const stopChange = binding.onChange(() => redraw())
    const stopTheme = binding.onThemeChange((nextTheme) => {
      theme = nextTheme
      redraw()
    })
    const stopDefs = ctx.defs.onRefreshed(() => redraw())

    signal.addEventListener(
      'abort',
      () => {
        stopChange()
        stopTheme()
        stopDefs()
        root.remove()
      },
      { once: true }
    )
  }
}

function handleDetectorProgressPayload(
  ctx: ComfyExtensionContext,
  payload: JsonValue
): void {
  if (!isJsonObject(payload)) return
  const doc = ctx.documents.active()
  if (!doc) return
  const rawNodeId = payload.nodeId
  const fraction = payload.fraction
  const label = payload.label
  if (typeof rawNodeId !== 'string') return

  const nodeId = rawNodeId as NodeId
  if (typeof fraction === 'number' && Number.isFinite(fraction)) {
    const clamped = Math.max(0, Math.min(1, fraction))
    ctx.nodes.setProgress(doc.info.uid, nodeId, clamped >= 1 ? null : clamped)
  }
  if (typeof label === 'string') {
    ctx.nodes.setStatus(doc.info.uid, nodeId, { level: 'info', text: label })
  }
}

const REFRESH_WILDCARDS_CMD = defineCommand('impact.refreshWildcards', {
  label: 'Impact Pack: Refresh Wildcards',
  scope: 'global'
})

function expandWildcardTokens(
  text: string,
  catalog: readonly WildcardCatalogEntry[]
): string {
  return text.replace(/__([a-z0-9_-]+)__/gi, (full, name: string) => {
    const match = catalog.find(
      (entry) => entry.name.toLowerCase() === name.toLowerCase()
    )
    if (!match) return full
    const firstChoice = match.sample.split(',')[0]?.trim()
    return firstChoice || full
  })
}

/** Simulacrum of ComfyUI-Impact-Pack built on Proposal H (`@comfyorg/ext`). */
export const activateImpactPackSimulacrum: ExtensionActivate = (ctx) => {
  const catalog: WildcardCatalogEntry[] = [...DEFAULT_WILDCARDS]
  ctx.defs.setTypeColor('SEGS', '#f97316')

  async function refreshWildcards(): Promise<void> {
    const refreshed = await ctx.defs.refresh()
    ctx.ui.notify({
      severity: refreshed ? 'success' : 'warn',
      summary: 'Impact Wildcards',
      detail: refreshed
        ? `Refreshed node definitions and ${catalog.length} wildcard lists.`
        : 'Definition refresh was declined by the host.'
    })
  }

  ctx.editors.registerCompletionProvider({
    id: 'impact-wildcards',
    triggers: ['__'],
    inputTypes: ['STRING'],
    async provideCompletions(query) {
      return findWildcardCompletions(
        catalog,
        query.text,
        query.cursor,
        query.trigger
      )
    }
  })

  ctx.queue.registerPromptTransform({
    id: 'impact-wildcard-expand',
    stage: 'expand',
    transform({ value }) {
      if (typeof value !== 'string' || !value.includes('__')) return value
      return expandWildcardTokens(value, catalog)
    }
  })

  ctx.widgets.defineType('IMPACT_WILDCARD_PICKER', {
    sizing: { minHeight: 96, grow: true },
    serialize: false,
    defaultValue: '',
    render: createWildcardPickerRenderer(ctx, catalog, refreshWildcards)
  })

  ctx.commands.register(REFRESH_WILDCARDS_CMD, refreshWildcards)

  ctx.menus.addAction({
    id: 'impact-refresh-wildcards',
    target: 'canvas',
    group: 'Impact Pack',
    order: 10,
    label: 'Refresh Wildcards',
    run: refreshWildcards
  })

  ctx.menus.addAction({
    id: 'impact-clear-segs-status',
    target: 'node',
    group: 'Impact Pack',
    order: 20,
    label: 'Clear Detector/SEGS Status',
    when: (menuCtx) => menuCtx.nodeId !== undefined,
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      ctx.nodes.setStatus(menuCtx.doc.info.uid, menuCtx.nodeId, null)
      ctx.nodes.setProgress(menuCtx.doc.info.uid, menuCtx.nodeId, null)
    }
  })

  ctx.queue.onNodeExecuted((event, present) => {
    const count = readSegsCount(event.output)
    if (count === undefined) return
    const label = count === 1 ? '1 SEGS detected' : `${count} SEGS detected`
    present.setProgress(event.nodeId, null)
    present.setStatus(event.nodeId, {
      level: count > 0 ? 'info' : 'warning',
      text: label
    })
    present.setBadge(event.nodeId, 'segs-count', {
      text: `${count} SEGS`,
      tone: count > 0 ? 'ok' : 'warn',
      slot: 'header'
    })
  })

  ctx.backend.on('impact-detector-progress', (payload) => {
    handleDetectorProgressPayload(ctx, payload)
  })
}
