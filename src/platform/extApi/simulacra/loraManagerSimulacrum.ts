import { defineCommand } from '@/platform/extApi/tokens'
import type {
  AssetMetadata,
  CompletionItem,
  ExtensionActivate,
  JsonValue,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

interface LoraEntry {
  readonly name: string
  readonly strength: number
  readonly enabled: boolean
}

const CATALOG_LORAS: readonly {
  readonly filename: string
  readonly alias: string
  readonly defaultStrength: number
  readonly metadata: AssetMetadata
}[] = [
  {
    filename: 'flux_cinematic_v2.safetensors',
    alias: 'flux_cinematic_v2',
    defaultStrength: 0.8,
    metadata: {
      baseModel: 'Flux.1 D',
      badges: ['Style', 'v2'],
      description: 'Anamorphic lighting and subtle film grain tuned for Flux.',
      triggerWords: ['cinematic_still', '35mm_anamorphic']
    }
  },
  {
    filename: 'detail_tweaker_xl.safetensors',
    alias: 'detail_tweaker_xl',
    defaultStrength: 0.6,
    metadata: {
      baseModel: 'SDXL 1.0',
      badges: ['Utility'],
      description:
        'Adjusts micro-texture density without shifting composition.',
      triggerWords: ['micro_detail']
    }
  },
  {
    filename: 'studio_lighting_v1.safetensors',
    alias: 'studio_lighting_v1',
    defaultStrength: 0.75,
    metadata: {
      baseModel: 'Flux.1 D',
      badges: ['Lighting'],
      description: 'Softbox rim lighting and controlled specular highlights.',
      triggerWords: ['studio_rim', 'softbox_key']
    }
  }
]

const DEFAULT_STACK: readonly LoraEntry[] = [
  { name: 'flux_cinematic_v2', strength: 0.8, enabled: true },
  { name: 'studio_lighting_v1', strength: 0.55, enabled: false }
]

function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseEntry(raw: JsonValue): LoraEntry | undefined {
  if (!isJsonObject(raw)) return undefined
  if (typeof raw.name !== 'string') return undefined
  const strength = typeof raw.strength === 'number' ? raw.strength : 0.8
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true
  return { name: raw.name, strength, enabled }
}

function readStack(value: JsonValue | undefined): LoraEntry[] {
  if (!Array.isArray(value)) return [...DEFAULT_STACK]
  const parsed: LoraEntry[] = []
  for (const item of value) {
    const entry = parseEntry(item)
    if (entry) parsed.push(entry)
  }
  return parsed
}

function serializeStack(entries: readonly LoraEntry[]): JsonValue {
  return entries.map((entry) => ({
    name: entry.name,
    strength: Number(entry.strength.toFixed(2)),
    enabled: entry.enabled
  }))
}

function applySurfaceStyle(el: HTMLElement, theme: ThemeTokens): void {
  el.style.background = theme.surface
  el.style.borderColor = theme.border
  el.style.color = theme.text
}

function buildLoraRow(
  entry: LoraEntry,
  index: number,
  entries: readonly LoraEntry[],
  binding: WidgetBinding,
  theme: ThemeTokens
): HTMLElement {
  const row = document.createElement('div')
  row.style.display = 'flex'
  row.style.alignItems = 'center'
  row.style.gap = '6px'
  row.style.padding = '3px 6px'
  row.style.borderRadius = '4px'
  row.style.border = `1px solid ${theme.border}`

  const toggle = document.createElement('input')
  toggle.type = 'checkbox'
  toggle.checked = entry.enabled
  toggle.setAttribute('aria-label', `Toggle ${entry.name}`)
  toggle.addEventListener('change', () => {
    const next = entries.map((item, i) =>
      i === index ? { ...item, enabled: toggle.checked } : item
    )
    binding.setValue(serializeStack(next))
  })

  const label = document.createElement('span')
  label.textContent = entry.name
  label.style.flex = '1'
  label.style.fontSize = '11px'
  label.style.overflow = 'hidden'
  label.style.textOverflow = 'ellipsis'
  label.style.whiteSpace = 'nowrap'
  label.style.opacity = entry.enabled ? '1' : '0.5'

  const slider = document.createElement('input')
  slider.type = 'range'
  slider.min = '0'
  slider.max = '1.5'
  slider.step = '0.05'
  slider.value = String(entry.strength)
  slider.style.width = '56px'
  slider.setAttribute('aria-label', `${entry.name} weight`)

  const readout = document.createElement('span')
  readout.textContent = entry.strength.toFixed(2)
  readout.style.fontSize = '10px'
  readout.style.color = theme.textMuted
  readout.style.minWidth = '28px'
  readout.style.textAlign = 'right'

  slider.addEventListener('input', () => {
    const weight = Number(slider.value)
    readout.textContent = weight.toFixed(2)
    const next = entries.map((item, i) =>
      i === index ? { ...item, strength: weight } : item
    )
    binding.setValue(serializeStack(next))
  })

  row.append(toggle, label, slider, readout)
  return row
}

function renderLoraStackWidget(
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  const root = document.createElement('div')
  root.dataset.simulacrumWidget = 'LORA_STACK'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '4px'
  root.style.padding = '6px'
  root.style.borderRadius = '6px'
  root.style.border = '1px solid'
  applySurfaceStyle(root, theme)

  const redraw = (rawValue: JsonValue | undefined) => {
    if (signal.aborted) return
    const entries = readStack(rawValue)
    root.replaceChildren()
    for (const [index, entry] of entries.entries()) {
      root.append(buildLoraRow(entry, index, entries, binding, theme))
    }
  }

  redraw(binding.getValue())
  container.append(root)

  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    applySurfaceStyle(root, theme)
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

function findCompletions(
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

  return CATALOG_LORAS.filter(
    (item) => !needle || item.alias.toLowerCase().includes(needle)
  ).map((item) => ({
    label: item.alias,
    insertText: `<lora:${item.alias}:${item.defaultStrength}>`,
    detail: item.metadata.baseModel,
    replaceRange: [triggerIndex, cursor] as const
  }))
}

function resolveCatalogMetadata(filename: string): AssetMetadata | undefined {
  const normalized = filename.replace(/\\/g, '/').toLowerCase()
  const exact = CATALOG_LORAS.find(
    (entry) =>
      normalized.endsWith(entry.filename.toLowerCase()) ||
      normalized.includes(entry.alias.toLowerCase())
  )
  if (exact) return exact.metadata
  if (!normalized.endsWith('.safetensors')) return undefined
  return {
    baseModel: 'Simulacrum',
    badges: ['Local'],
    description: `Simulated LoRA metadata for ${filename}`
  }
}

const INSERT_DEFAULT_LORA_CMD = defineCommand('loraManager.insertDefault', {
  label: 'LoRA Manager: Notify Active Catalog'
})

/** Simulacrum of ComfyUI-Lora-Manager built on Proposal H (`@comfyorg/ext`). */
export const activateLoraManagerSimulacrum: ExtensionActivate = (ctx) => {
  ctx.defs.setTypeColor('LORA_STACK', '#a855f7')

  ctx.widgets.defineType('LORA_STACK', {
    sizing: { minHeight: 108, grow: true },
    interaction: { captureDrag: true },
    serialize: false,
    defaultValue: serializeStack(DEFAULT_STACK),
    render: renderLoraStackWidget
  })

  ctx.present.forAllNodes((node) => {
    const stackWidget = node.widgets.find((w) => w.type === 'LORA_STACK')
    if (!stackWidget) return undefined
    const activeCount = readStack(stackWidget.value).filter(
      (entry) => entry.enabled
    ).length
    return {
      slots: {
        lora_stack: { color: '#a855f7', shape: 'box' }
      },
      badges: [
        {
          id: 'active-loras',
          text: `${activeCount} LoRA${activeCount === 1 ? '' : 's'}`,
          tone: activeCount > 0 ? 'info' : 'neutral',
          slot: 'header'
        }
      ]
    }
  })

  ctx.editors.registerCompletionProvider({
    id: 'lora-tags',
    triggers: ['<lora:'],
    async provideCompletions(query) {
      return findCompletions(query.text, query.cursor, query.trigger)
    }
  })

  ctx.editors.registerTextCommand({
    id: 'lora-quick-insert',
    keybinding: 'Ctrl+Shift+L',
    inputTypes: ['STRING'],
    apply(input) {
      const first = CATALOG_LORAS[0]
      const tag = `<lora:${first.alias}:${first.defaultStrength}>`
      const next =
        input.text.slice(0, input.selectionStart) +
        tag +
        input.text.slice(input.selectionEnd)
      const caret = input.selectionStart + tag.length
      return { text: next, selectionStart: caret, selectionEnd: caret }
    }
  })

  ctx.assets.registerMetadataProvider({
    id: 'lora-metadata',
    folders: ['loras', 'checkpoints'],
    async getMetadata(_folder, filename) {
      return resolveCatalogMetadata(filename)
    }
  })

  ctx.commands.register(INSERT_DEFAULT_LORA_CMD, () => {
    ctx.ui.notify({
      severity: 'info',
      summary: 'LoRA Manager Catalog',
      detail: `${CATALOG_LORAS.length} catalog LoRAs available (Ctrl+Shift+L to insert).`
    })
  })

  ctx.ui.addSidebarTab({
    id: 'lora-library-sim',
    title: 'LoRA Library (Sim)',
    icon: 'pi pi-sliders-h',
    render(el, signal) {
      const wrap = document.createElement('div')
      wrap.style.padding = '12px'
      wrap.style.display = 'flex'
      wrap.style.flexDirection = 'column'
      wrap.style.gap = '8px'
      for (const item of CATALOG_LORAS) {
        const card = document.createElement('div')
        card.style.padding = '8px'
        card.style.borderRadius = '6px'
        card.style.border = '1px solid var(--border, #3f3f46)'
        card.style.cursor = 'pointer'
        card.textContent = `${item.alias} (${item.metadata.baseModel ?? ''})`
        card.addEventListener('click', () => {
          ctx.ui.notify({
            severity: 'info',
            summary: item.alias,
            detail: item.metadata.description
          })
        })
        wrap.append(card)
      }
      el.append(wrap)
      signal.addEventListener('abort', () => wrap.remove(), { once: true })
    }
  })

  ctx.present.appChrome(() => ({
    topBarBadges: [
      {
        id: 'lora-manager-chrome',
        text: `${CATALOG_LORAS.length} LoRAs`,
        tone: 'info',
        tooltip: 'LoRA Manager Proposal H presentation chrome'
      }
    ]
  }))

  ctx.ui.addTopBarBadge({
    id: 'lora-manager-sim',
    text: `${CATALOG_LORAS.length} LoRAs`,
    label: 'Sim',
    variant: 'info',
    tooltip: 'ComfyUI-Lora-Manager simulacrum active'
  })
}
