import type {
  ComfyExtensionContext,
  CompletionItem,
  DocumentReader,
  ExtensionActivate,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

interface TagEntry {
  readonly tag: string
  readonly category: 'danbooru' | 'embedding'
  readonly detail: string
}

interface TextPreset {
  readonly name: string
  readonly text: string
}

interface FeedImageItem {
  readonly filename: string
  readonly subfolder: string
  readonly type: string
  readonly nodeId: NodeId
  readonly url: string
}

const GRID_SIZE_SETTING = 'pysssss.gridSize'
const FEED_MAX_ITEMS_SETTING = 'pysssss.imageFeed.maxItems'
const PRESETS_STORAGE_KEY = 'presets.json'
const DEFAULT_GRID_SIZE = 20
const DEFAULT_FEED_MAX_ITEMS = 24

const TAG_CATALOG: readonly TagEntry[] = [
  { tag: 'masterpiece', category: 'danbooru', detail: 'Danbooru (2.4M)' },
  { tag: 'best_quality', category: 'danbooru', detail: 'Danbooru (2.1M)' },
  {
    tag: 'cinematic_lighting',
    category: 'danbooru',
    detail: 'Danbooru (410k)'
  },
  { tag: 'depth_of_field', category: 'danbooru', detail: 'Danbooru (890k)' },
  {
    tag: 'volumetric_lighting',
    category: 'danbooru',
    detail: 'Danbooru (275k)'
  },
  { tag: 'backlighting', category: 'danbooru', detail: 'Danbooru (615k)' },
  { tag: 'easynegative', category: 'embedding', detail: 'Textual Inversion' },
  { tag: 'bad_hands_5', category: 'embedding', detail: 'Textual Inversion' }
]

const DEFAULT_PRESETS: readonly TextPreset[] = [
  {
    name: 'Quality Boost',
    text: 'masterpiece, best quality, sharp focus, intricate detail'
  },
  {
    name: 'Photoreal Portrait',
    text: 'raw photo, 85mm lens, shallow depth of field, natural skin texture'
  },
  {
    name: 'Clean Negative',
    text: 'lowres, bad anatomy, watermark, blurry, jpeg artifacts'
  },
  {
    name: 'Cinematic Wide',
    text: 'anamorphic lens, volumetric lighting, dramatic shadows, film grain'
  }
]

function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parsePresetEntry(item: JsonValue): TextPreset | undefined {
  if (!isJsonObject(item)) return undefined
  if (typeof item.name !== 'string' || typeof item.text !== 'string') {
    return undefined
  }
  return { name: item.name, text: item.text }
}

function parsePresetsJson(raw: string | undefined): TextPreset[] {
  if (!raw) return [...DEFAULT_PRESETS]
  try {
    const parsed = JSON.parse(raw) as JsonValue
    if (!Array.isArray(parsed)) return [...DEFAULT_PRESETS]
    const valid: TextPreset[] = []
    for (const item of parsed) {
      const entry = parsePresetEntry(item)
      if (entry) valid.push(entry)
    }
    return valid.length > 0 ? valid : [...DEFAULT_PRESETS]
  } catch {
    return [...DEFAULT_PRESETS]
  }
}

function readGridSize(ctx: ComfyExtensionContext): number {
  const value = ctx.settings.get(GRID_SIZE_SETTING)
  if (typeof value === 'number' && Number.isFinite(value) && value >= 5) {
    return Math.round(value)
  }
  return DEFAULT_GRID_SIZE
}

function readFeedLimit(ctx: ComfyExtensionContext): number {
  const value = ctx.settings.get(FEED_MAX_ITEMS_SETTING)
  if (typeof value === 'number' && Number.isFinite(value) && value >= 1) {
    return Math.round(value)
  }
  return DEFAULT_FEED_MAX_ITEMS
}

function snapCoordinate(value: number, gridSize: number): number {
  return Math.round(value / gridSize) * gridSize
}

function findTagCompletions(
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
  const isEmbedding = trigger === 'embedding:'

  return TAG_CATALOG.filter((entry) => {
    const kindMatches = isEmbedding
      ? entry.category === 'embedding'
      : entry.category === 'danbooru'
    return kindMatches && (!needle || entry.tag.toLowerCase().includes(needle))
  }).map((entry) => ({
    label: entry.tag,
    insertText: isEmbedding
      ? `embedding:${entry.tag}`
      : `, ${entry.tag.replace(/_/g, ' ')}, `,
    detail: entry.detail,
    replaceRange: [triggerIndex, cursor] as const
  }))
}

function extractOutputImages(
  output: Readonly<Record<string, JsonValue>>,
  nodeId: NodeId,
  assetUrl: (route: string) => string
): FeedImageItem[] {
  const rawImages = output.images
  if (!Array.isArray(rawImages)) return []
  const items: FeedImageItem[] = []
  for (const raw of rawImages) {
    if (!isJsonObject(raw) || typeof raw.filename !== 'string') continue
    const subfolder = typeof raw.subfolder === 'string' ? raw.subfolder : ''
    const type = typeof raw.type === 'string' ? raw.type : 'output'
    const params = new URLSearchParams({
      filename: raw.filename,
      subfolder,
      type
    })
    items.push({
      filename: raw.filename,
      subfolder,
      type,
      nodeId,
      url: assetUrl(`/view?${params.toString()}`)
    })
  }
  return items
}

function applyWidgetTheme(
  root: HTMLElement,
  select: HTMLSelectElement,
  preview: HTMLElement,
  theme: ThemeTokens
): void {
  root.style.background = theme.surface
  root.style.borderColor = theme.border
  root.style.color = theme.text
  select.style.background = theme.surfaceHover
  select.style.borderColor = theme.border
  select.style.color = theme.text
  preview.style.color = theme.textMuted
}

function populatePresetOptions(
  select: HTMLSelectElement,
  presets: readonly TextPreset[],
  currentText: string
): void {
  select.replaceChildren()
  const placeholder = document.createElement('option')
  placeholder.value = ''
  placeholder.textContent = 'Select preset...'
  select.append(placeholder)

  for (const preset of presets) {
    const opt = document.createElement('option')
    opt.value = preset.text
    opt.textContent = preset.name
    if (preset.text === currentText) opt.selected = true
    select.append(opt)
  }
}

function createPresetWidgetRenderer(
  ctx: ComfyExtensionContext,
  presets: TextPreset[]
): (
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
) => void {
  return (container, binding, signal) => {
    let theme = binding.theme
    const root = document.createElement('div')
    root.dataset.simulacrumWidget = 'PYSSSSS_PRESET_TEXT'
    root.style.display = 'flex'
    root.style.flexDirection = 'column'
    root.style.gap = '6px'
    root.style.padding = '6px'
    root.style.borderRadius = '6px'
    root.style.border = '1px solid'

    const controls = document.createElement('div')
    controls.style.display = 'flex'
    controls.style.gap = '6px'

    const select = document.createElement('select')
    select.setAttribute('aria-label', 'Text preset')
    select.style.flex = '1'
    select.style.fontSize = '11px'
    select.style.borderRadius = '4px'
    select.style.border = '1px solid'
    select.style.padding = '2px 4px'

    const saveBtn = document.createElement('button')
    saveBtn.type = 'button'
    saveBtn.textContent = '+ Save'
    saveBtn.style.fontSize = '11px'
    saveBtn.style.padding = '2px 8px'
    saveBtn.style.borderRadius = '4px'
    saveBtn.style.cursor = 'pointer'

    const preview = document.createElement('div')
    preview.style.fontSize = '11px'
    preview.style.lineHeight = '1.3'
    preview.style.overflow = 'hidden'
    preview.style.textOverflow = 'ellipsis'
    preview.style.whiteSpace = 'nowrap'

    const redraw = (rawValue: JsonValue | undefined) => {
      if (signal.aborted) return
      const currentText = typeof rawValue === 'string' ? rawValue : ''
      populatePresetOptions(select, presets, currentText)
      preview.textContent = currentText || '(empty preset)'
      applyWidgetTheme(root, select, preview, theme)
    }

    select.addEventListener('change', () => {
      if (!select.value) return
      binding.setValue(select.value)
    })

    saveBtn.addEventListener('click', () => {
      void handleSavePreset(ctx, presets, binding, () =>
        redraw(binding.getValue())
      )
    })

    controls.append(select, saveBtn)
    root.append(controls, preview)
    redraw(binding.getValue())
    container.append(root)

    const stopChange = binding.onChange((next) => redraw(next))
    const stopTheme = binding.onThemeChange((nextTheme) => {
      theme = nextTheme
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
}

async function handleSavePreset(
  ctx: ComfyExtensionContext,
  presets: TextPreset[],
  binding: WidgetBinding,
  onSaved: () => void
): Promise<void> {
  const currentValue = binding.getValue()
  const currentText =
    typeof currentValue === 'string' ? currentValue.trim() : ''
  if (!currentText) {
    ctx.ui.notify({
      severity: 'warn',
      summary: 'Preset Text',
      detail: 'Nothing to save while text is empty.'
    })
    return
  }
  const name = await ctx.ui.prompt({
    label: 'Preset name',
    placeholder: 'e.g. Studio Lighting'
  })
  const trimmed = name?.trim()
  if (!trimmed) return
  const existingIdx = presets.findIndex((p) => p.name === trimmed)
  if (existingIdx >= 0) {
    presets[existingIdx] = { name: trimmed, text: currentText }
  } else {
    presets.push({ name: trimmed, text: currentText })
  }
  await ctx.storage.set(PRESETS_STORAGE_KEY, JSON.stringify(presets))
  onSaved()
  ctx.ui.notify({
    severity: 'success',
    summary: 'Preset saved',
    detail: `Saved "${trimmed}"`
  })
}

function buildFeedCard(
  ctx: ComfyExtensionContext,
  item: FeedImageItem
): HTMLElement {
  const card = document.createElement('button')
  card.type = 'button'
  card.style.display = 'flex'
  card.style.flexDirection = 'column'
  card.style.alignItems = 'center'
  card.style.gap = '4px'
  card.style.padding = '4px'
  card.style.borderRadius = '6px'
  card.style.border = '1px solid var(--border, #3f3f46)'
  card.style.background = 'transparent'
  card.style.cursor = 'pointer'
  card.style.minWidth = '88px'

  const img = document.createElement('img')
  img.src = item.url
  img.alt = item.filename
  img.style.width = '76px'
  img.style.height = '76px'
  img.style.objectFit = 'cover'
  img.style.borderRadius = '4px'

  const caption = document.createElement('span')
  caption.textContent = item.filename
  caption.style.fontSize = '10px'
  caption.style.maxWidth = '80px'
  caption.style.overflow = 'hidden'
  caption.style.textOverflow = 'ellipsis'
  caption.style.whiteSpace = 'nowrap'

  card.addEventListener('click', () => {
    ctx.ui.openDialog({
      key: `pysssss-feed-preview-${item.filename}`,
      title: item.filename,
      render(dialogEl, dialogSignal) {
        const previewImg = document.createElement('img')
        previewImg.src = item.url
        previewImg.alt = item.filename
        previewImg.style.maxWidth = '100%'
        previewImg.style.maxHeight = '70vh'
        previewImg.style.borderRadius = '6px'
        dialogEl.append(previewImg)
        dialogSignal.addEventListener('abort', () => previewImg.remove(), {
          once: true
        })
      }
    })
  })

  card.append(img, caption)
  return card
}

function snapSelectedNodes(
  ctx: ComfyExtensionContext,
  doc: DocumentReader,
  selectedNodeIds: readonly NodeId[]
): void {
  const gridSize = readGridSize(ctx)
  const nodes = selectedNodeIds
    .map((id) => doc.getNode(id))
    .filter((node): node is NonNullable<typeof node> => node !== undefined)
  if (nodes.length === 0) return

  const result = doc.edit((tx) => {
    for (const node of nodes) {
      tx.node(node.id).move({
        x: snapCoordinate(node.position.x, gridSize),
        y: snapCoordinate(node.position.y, gridSize)
      })
    }
  })

  if (result.ok) {
    ctx.ui.notify({
      severity: 'info',
      summary: 'Snap to Grid',
      detail: `Snapped ${nodes.length} node(s) to ${gridSize}px grid`
    })
  }
}

function createImageFeedPanelRenderer(
  ctx: ComfyExtensionContext,
  feedItems: FeedImageItem[],
  feedListeners: Set<() => void>
): (el: HTMLElement, signal: AbortSignal) => void {
  return (el, signal) => {
    const root = document.createElement('div')
    root.dataset.simulacrumPanel = 'pysssss-image-feed'
    root.style.display = 'flex'
    root.style.flexDirection = 'column'
    root.style.gap = '8px'
    root.style.padding = '8px'

    const header = document.createElement('div')
    header.style.display = 'flex'
    header.style.alignItems = 'center'
    header.style.justifyContent = 'space-between'

    const countLabel = document.createElement('span')
    countLabel.style.fontSize = '12px'

    const clearBtn = document.createElement('button')
    clearBtn.type = 'button'
    clearBtn.textContent = 'Clear Feed'
    clearBtn.style.fontSize = '11px'
    clearBtn.style.cursor = 'pointer'
    clearBtn.addEventListener('click', () => {
      feedItems.length = 0
      for (const listener of feedListeners) listener()
    })

    const strip = document.createElement('div')
    strip.style.display = 'flex'
    strip.style.gap = '8px'
    strip.style.overflowX = 'auto'

    const redraw = () => {
      if (signal.aborted) return
      countLabel.textContent = `${feedItems.length} image(s)`
      strip.replaceChildren()
      if (feedItems.length === 0) {
        const empty = document.createElement('span')
        empty.textContent = 'Run a workflow to populate the image feed.'
        empty.style.fontSize = '11px'
        empty.style.opacity = '0.7'
        strip.append(empty)
        return
      }
      for (const item of feedItems) {
        strip.append(buildFeedCard(ctx, item))
      }
    }

    header.append(countLabel, clearBtn)
    root.append(header, strip)
    redraw()
    el.append(root)
    feedListeners.add(redraw)

    signal.addEventListener(
      'abort',
      () => {
        feedListeners.delete(redraw)
        root.remove()
      },
      { once: true }
    )
  }
}

/** Simulacrum of ComfyUI-Custom-Scripts (pysssss) built strictly on `@comfyorg/ext`. */
export const activateCustomScriptsSimulacrum: ExtensionActivate = (ctx) => {
  const presets: TextPreset[] = [...DEFAULT_PRESETS]
  const feedItems: FeedImageItem[] = []
  const feedListeners = new Set<() => void>()

  ctx.settings.declare({
    id: GRID_SIZE_SETTING,
    name: 'Snap Grid Size (px)',
    type: 'number',
    defaultValue: DEFAULT_GRID_SIZE,
    category: ['Custom Scripts', 'Canvas'],
    attrs: { min: 5, max: 100, step: 5 }
  })

  ctx.settings.declare({
    id: FEED_MAX_ITEMS_SETTING,
    name: 'Image Feed Max Items',
    type: 'number',
    defaultValue: DEFAULT_FEED_MAX_ITEMS,
    category: ['Custom Scripts', 'Image Feed'],
    attrs: { min: 4, max: 100, step: 4 }
  })

  void ctx.storage.get(PRESETS_STORAGE_KEY).then((raw) => {
    if (ctx.signal.aborted) return
    const loaded = parsePresetsJson(raw)
    presets.splice(0, presets.length, ...loaded)
  })

  ctx.editors.registerCompletionProvider({
    id: 'pysssss-danbooru-tags',
    triggers: [', ', 'embedding:'],
    inputTypes: ['STRING'],
    async provideCompletions(query) {
      return findTagCompletions(query.text, query.cursor, query.trigger)
    }
  })

  ctx.widgets.defineType('PYSSSSS_PRESET_TEXT', {
    sizing: { minHeight: 84, grow: true },
    serialize: true,
    defaultValue: DEFAULT_PRESETS[0]?.text ?? '',
    render: createPresetWidgetRenderer(ctx, presets)
  })

  ctx.queue.onNodeExecuted((event) => {
    const incoming = extractOutputImages(event.output, event.nodeId, (route) =>
      ctx.backend.assetUrl(route)
    )
    if (incoming.length === 0) return
    const limit = readFeedLimit(ctx)
    feedItems.unshift(...incoming)
    if (feedItems.length > limit) {
      feedItems.length = limit
    }
    for (const listener of feedListeners) listener()
  })

  ctx.ui.addBottomPanel({
    id: 'pysssss-image-feed',
    title: 'Image Feed (Sim)',
    render: createImageFeedPanelRenderer(ctx, feedItems, feedListeners)
  })

  ctx.menus.addAction({
    id: 'pysssss-snap-selected-grid',
    target: 'selection',
    group: 'Custom Scripts',
    order: 10,
    label: 'Snap Selected to Grid',
    when: (menuCtx) => menuCtx.selectedNodeIds.length > 0,
    run(menuCtx) {
      snapSelectedNodes(ctx, menuCtx.doc, menuCtx.selectedNodeIds)
    }
  })

  ctx.commands.register({
    id: 'pysssss.snapSelectedToGrid',
    label: 'Custom Scripts: Snap Selected Nodes to Grid',
    scope: 'canvas',
    run() {
      const doc = ctx.documents.active()
      if (!doc) return
      snapSelectedNodes(ctx, doc, doc.getSelection())
    }
  })
}
