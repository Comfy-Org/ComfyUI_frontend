import {
  Models,
  NodeMeta,
  Slots,
  WidgetMeta,
  Widgets,
  defineCommand,
  defineExtension
} from '@/platform/extApiEcs/tokens'
import type {
  CompletionItem,
  CompletionRequest,
  EcsExtensionDefinition,
  JsonValue,
  NodeId,
  PresentCtx,
  SidebarTabSpec,
  ThemeTokens,
  WidgetRendererBinding,
  WidgetValue,
  WorldReader
} from '@/platform/extApiEcs/types'

interface LoraEntry {
  readonly name: string
  readonly strength: number
  readonly enabled: boolean
}

interface CatalogLora {
  readonly filename: string
  readonly alias: string
  readonly defaultStrength: number
  readonly baseModel: string
  readonly description: string
}

const LORA_COLOR = '#a855f7'

const CATALOG_LORAS: readonly CatalogLora[] = [
  {
    filename: 'flux_cinematic_v2.safetensors',
    alias: 'flux_cinematic_v2',
    defaultStrength: 0.8,
    baseModel: 'Flux.1 D',
    description: 'Anamorphic lighting and subtle film grain tuned for Flux.'
  },
  {
    filename: 'detail_tweaker_xl.safetensors',
    alias: 'detail_tweaker_xl',
    defaultStrength: 0.6,
    baseModel: 'SDXL 1.0',
    description: 'Adjusts micro-texture density without shifting composition.'
  },
  {
    filename: 'studio_lighting_v1.safetensors',
    alias: 'studio_lighting_v1',
    defaultStrength: 0.75,
    baseModel: 'Flux.1 D',
    description: 'Softbox rim lighting and controlled specular highlights.'
  }
]

const DEFAULT_STACK: readonly LoraEntry[] = [
  { name: 'flux_cinematic_v2', strength: 0.8, enabled: true },
  { name: 'studio_lighting_v1', strength: 0.55, enabled: false }
]

const NOTIFY_CATALOG_CMD = defineCommand('loraManager:notifyCatalog', {
  label: 'LoRA Manager: Notify Active Catalog'
})

function isJsonObject(
  value: WidgetValue
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseEntry(raw: JsonValue): LoraEntry | undefined {
  if (!isJsonObject(raw) || typeof raw.name !== 'string') return undefined
  return {
    name: raw.name,
    strength: typeof raw.strength === 'number' ? raw.strength : 0.8,
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true
  }
}

function readStack(value: WidgetValue): LoraEntry[] {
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

function createStrengthSlider(
  entry: LoraEntry,
  theme: ThemeTokens,
  onWeightChange: (weight: number) => void
): readonly [HTMLInputElement, HTMLSpanElement] {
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
    onWeightChange(weight)
  })
  return [slider, readout] as const
}

function buildLoraRow(
  entry: LoraEntry,
  index: number,
  entries: readonly LoraEntry[],
  binding: WidgetRendererBinding,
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

  const [slider, readout] = createStrengthSlider(entry, theme, (weight) => {
    const next = entries.map((item, i) =>
      i === index ? { ...item, strength: weight } : item
    )
    binding.setValue(serializeStack(next), {
      coalesceKey: `lora-weight:${binding.nodeId}:${index}`
    })
  })

  row.append(toggle, label, slider, readout)
  return row
}

function renderLoraStackWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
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

  const redraw = (rawValue: WidgetValue) => {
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

function stripLoraExtension(filename: string): string {
  const base = filename.replace(/\\/g, '/').split('/').pop() ?? filename
  return base.replace(/\.[^.]+$/, '')
}

async function resolveAvailableLoras(
  world: WorldReader
): Promise<readonly CatalogLora[]> {
  try {
    const listed = await world.resource(Models).list('loras')
    if (listed.length === 0) return CATALOG_LORAS
    const seen = new Set(CATALOG_LORAS.map((item) => item.alias.toLowerCase()))
    const merged: CatalogLora[] = [...CATALOG_LORAS]
    for (const filename of listed) {
      const alias = stripLoraExtension(filename)
      if (seen.has(alias.toLowerCase())) continue
      seen.add(alias.toLowerCase())
      merged.push({
        filename,
        alias,
        defaultStrength: 0.8,
        baseModel: 'Local Model',
        description: `Model file ${filename}`
      })
    }
    return merged
  } catch {
    return CATALOG_LORAS
  }
}

async function provideLoraCompletions(
  request: CompletionRequest,
  world: WorldReader
): Promise<readonly CompletionItem[]> {
  const before = request.text.slice(0, request.cursor)
  const triggerIndex = before.lastIndexOf(request.trigger)
  if (triggerIndex < 0) return []
  const needle = before
    .slice(triggerIndex + request.trigger.length)
    .trim()
    .toLowerCase()

  const catalog = await resolveAvailableLoras(world)
  return catalog
    .filter((item) => !needle || item.alias.toLowerCase().includes(needle))
    .map((item) => ({
      label: item.alias,
      insertText: `<lora:${item.alias}:${item.defaultStrength}>`,
      detail: item.baseModel,
      replaceRange: [triggerIndex, request.cursor] as const
    }))
}

function findLoraStackWidgetName(
  ctx: PresentCtx,
  nodeId: NodeId
): string | undefined {
  const meta = ctx.get(nodeId, WidgetMeta)
  const typed = meta?.widgets.find((w) => w.type === 'LORA_STACK')
  if (typed) return typed.name
  const widgets = ctx.get(nodeId, Widgets)
  return widgets && 'lora_stack' in widgets ? 'lora_stack' : undefined
}

function decorateLoraSlots(ctx: PresentCtx, nodeId: NodeId): void {
  const slots = ctx.get(nodeId, Slots)
  const matchingInput = slots?.inputs.find(
    (s) => s.type === 'LORA_STACK' || s.name === 'lora_stack'
  )
  const matchingOutput = slots?.outputs.find(
    (s) => s.type === 'LORA_STACK' || s.name === 'lora_stack'
  )
  if (matchingInput) {
    ctx.setSlotDecoration(nodeId, {
      direction: 'input',
      name: matchingInput.name,
      color: LORA_COLOR
    })
  }
  ctx.setSlotDecoration(nodeId, {
    direction: 'output',
    name: matchingOutput?.name ?? 'lora_stack',
    color: LORA_COLOR
  })
}

function buildSidebarCard(item: CatalogLora): HTMLElement {
  const card = document.createElement('div')
  card.style.padding = '8px'
  card.style.borderRadius = '6px'
  card.style.border = '1px solid var(--border, #3f3f46)'
  card.style.display = 'flex'
  card.style.flexDirection = 'column'
  card.style.gap = '2px'

  const title = document.createElement('div')
  title.textContent = `${item.alias} (${item.baseModel})`
  title.style.fontWeight = '600'
  title.style.fontSize = '12px'

  const desc = document.createElement('div')
  desc.textContent = item.description
  desc.style.fontSize = '11px'
  desc.style.opacity = '0.75'

  card.append(title, desc)
  return card
}

const LORA_SIDEBAR_TAB: SidebarTabSpec = {
  id: 'ecs-lora-library',
  title: 'LoRA Library (ECS)',
  icon: 'pi pi-sliders-h',
  tooltip: 'Browse catalog LoRA entries',
  render(container, signal) {
    const wrap = document.createElement('div')
    wrap.dataset.simulacrumSidebar = 'ecs-lora-library'
    wrap.style.padding = '12px'
    wrap.style.display = 'flex'
    wrap.style.flexDirection = 'column'
    wrap.style.gap = '8px'
    for (const item of CATALOG_LORAS) {
      wrap.append(buildSidebarCard(item))
    }
    container.append(wrap)
    signal.addEventListener('abort', () => wrap.remove(), { once: true })
  }
}

function presentLoraNodes(ctx: PresentCtx): void {
  for (const nodeId of ctx.query()) {
    const stackName = findLoraStackWidgetName(ctx, nodeId)
    if (!stackName) continue
    const widgets = ctx.get(nodeId, Widgets)
    const activeCount = readStack(widgets?.[stackName]).filter(
      (entry) => entry.enabled
    ).length
    ctx.setBadge(nodeId, 'active-loras', {
      text: `${activeCount} LoRA${activeCount === 1 ? '' : 's'}`,
      tone: activeCount > 0 ? 'info' : 'neutral',
      slot: 'header'
    })
    decorateLoraSlots(ctx, nodeId)
  }

  ctx.setAppChrome({
    sidebarTabs: [LORA_SIDEBAR_TAB],
    topBarBadges: [
      {
        id: 'ecs-lora-manager-count',
        text: `${CATALOG_LORAS.length} LoRAs`,
        label: 'ECS',
        tone: 'info',
        tooltip: 'LoRA Manager ECS simulacrum active'
      }
    ]
  })
}

/** Bevy ECS (`@comfyorg/ext-ecs`) simulacrum of ComfyUI-Lora-Manager. */
export const loraManagerEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/lora-manager',
  version: '0.1.0',
  commands: [
    {
      token: NOTIFY_CATALOG_CMD,
      run({ world, cmd }) {
        const nodeCount = world
          .query()
          .filter((id) => world.get(id, NodeMeta) !== undefined).length
        cmd.notify({
          severity: 'info',
          summary: 'LoRA Manager Catalog',
          detail: `${CATALOG_LORAS.length} catalog LoRAs available across ${nodeCount} node(s) (Ctrl+Shift+L to insert).`
        })
      }
    }
  ],
  systems: {
    present: [
      {
        id: 'lora-manager-present',
        run: presentLoraNodes
      }
    ]
  },
  completions: [
    {
      id: 'lora-tags',
      triggers: ['<lora:'],
      provide(request, world) {
        return provideLoraCompletions(request, world)
      }
    }
  ],
  keybindings: [
    {
      id: 'lora-quick-insert',
      shortcut: 'Ctrl+Shift+L',
      scope: 'editor',
      inputTypes: ['STRING'],
      applyText(input) {
        const first = CATALOG_LORAS[0]
        const tag = `<lora:${first.alias}:${first.defaultStrength}>`
        const next =
          input.text.slice(0, input.selectionStart) +
          tag +
          input.text.slice(input.selectionEnd)
        const caret = input.selectionStart + tag.length
        return { text: next, selectionStart: caret, selectionEnd: caret }
      }
    }
  ],
  widgetRenderers: [
    {
      id: 'lora-stack-renderer',
      widgetType: 'LORA_STACK',
      sizing: { minHeight: 108, grow: true },
      interaction: { captureDrag: true },
      serialize: false,
      defaultValue: serializeStack(DEFAULT_STACK),
      render: renderLoraStackWidget
    }
  ]
})
