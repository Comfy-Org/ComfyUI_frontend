import {
  NodeMeta,
  Slots,
  WidgetMeta,
  Widgets,
  defineExtension
} from '@/platform/extApiEcs/tokens'
import type {
  EcsExtensionDefinition,
  JsonValue,
  NodeId,
  PresentCtx,
  ThemeTokens,
  WidgetRendererBinding,
  WidgetValue,
  WorldReader
} from '@/platform/extApiEcs/types'

import {
  clampNumber as clamp,
  createLabeledControlRow,
  isJsonObjectValue as isJsonObject
} from './simulacraHelpers'

interface ColorGradeValue {
  readonly exposure: number
  readonly contrast: number
  readonly saturation: number
  readonly tint: string
}

interface ParsedA1111Params {
  readonly positive: string
  readonly negative: string
  readonly steps: number
  readonly sampler: string
  readonly cfg: number
  readonly seed: number
  readonly width: number
  readonly height: number
  readonly model: string
}

const LAYER_STYLE_COLOR = '#f43f5e'
const COLOR_GRADE_WIDGET_TYPE = 'LAYERSTYLE_COLOR_GRADE'
const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i

const DEFAULT_COLOR_GRADE: ColorGradeValue = {
  exposure: 0,
  contrast: 1,
  saturation: 1,
  tint: '#ff9e44'
}

const LEGACY_BLEND_MODES: Readonly<Record<string, string>> = {
  normal_legacy: 'normal',
  multiply_v1: 'multiply',
  screen_v1: 'screen',
  overlay_v1: 'overlay'
}

const DROP_EXTENSIONS = ['.cube', '.lut', '.json']

function roundHundredth(value: number): number {
  return Math.round(value * 100) / 100
}

function normalizeHex(raw: JsonValue | undefined, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const trimmed = raw.trim()
  return HEX_COLOR_RE.test(trimmed) ? trimmed.toLowerCase() : fallback
}

function readClampedNumber(
  raw: JsonValue | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback
  return roundHundredth(clamp(raw, min, max))
}

function readColorGrade(value: WidgetValue): ColorGradeValue {
  if (!isJsonObject(value)) return DEFAULT_COLOR_GRADE
  return {
    exposure: readClampedNumber(
      value.exposure,
      DEFAULT_COLOR_GRADE.exposure,
      -2,
      2
    ),
    contrast: readClampedNumber(
      value.contrast,
      DEFAULT_COLOR_GRADE.contrast,
      0.2,
      2
    ),
    saturation: readClampedNumber(
      value.saturation,
      DEFAULT_COLOR_GRADE.saturation,
      0,
      2
    ),
    tint: normalizeHex(value.tint, DEFAULT_COLOR_GRADE.tint)
  }
}

function serializeColorGrade(grade: ColorGradeValue): JsonValue {
  return {
    exposure: grade.exposure,
    contrast: grade.contrast,
    saturation: grade.saturation,
    tint: grade.tint
  }
}

function normalizeColorGradeValue(raw: WidgetValue): WidgetValue {
  return serializeColorGrade(readColorGrade(raw))
}

function normalizeBlendModeValue(raw: WidgetValue): WidgetValue {
  if (typeof raw !== 'string') return 'normal'
  const key = raw.trim().toLowerCase()
  return LEGACY_BLEND_MODES[key] ?? (key || 'normal')
}

function applySwatchStyle(swatch: HTMLElement, grade: ColorGradeValue): void {
  const brightness = clamp(Math.pow(2, grade.exposure * 0.5), 0.25, 2.5)
  swatch.style.background = `linear-gradient(90deg, #18181b 0%, ${grade.tint} 52%, #f8fafc 100%)`
  swatch.style.filter = `brightness(${brightness.toFixed(2)}) contrast(${grade.contrast.toFixed(2)}) saturate(${grade.saturation.toFixed(2)})`
}

function createGradeSlider(
  labelText: string,
  min: number,
  max: number,
  step: number,
  theme: ThemeTokens
) {
  const { row, label } = createLabeledControlRow(
    'label',
    labelText,
    '60px',
    theme
  )

  const input = document.createElement('input')
  input.type = 'range'
  input.min = String(min)
  input.max = String(max)
  input.step = String(step)
  input.style.flex = '1'
  input.setAttribute('aria-label', `Color grade ${labelText.toLowerCase()}`)

  const readout = document.createElement('span')
  readout.style.minWidth = '38px'
  readout.style.textAlign = 'right'
  readout.style.fontVariantNumeric = 'tabular-nums'

  row.append(label, input, readout)
  return { row, label, input, readout }
}

function createTintRow(theme: ThemeTokens) {
  const { row, label } = createLabeledControlRow('div', 'Tint', '60px', theme)

  const picker = document.createElement('input')
  picker.type = 'color'
  picker.style.width = '28px'
  picker.style.height = '20px'
  picker.style.padding = '0'
  picker.style.border = 'none'
  picker.style.background = 'transparent'
  picker.style.cursor = 'pointer'
  picker.setAttribute('aria-label', 'Color grade tint')

  const hexLabel = document.createElement('span')
  hexLabel.style.flex = '1'
  hexLabel.style.fontFamily = 'monospace'
  hexLabel.style.fontSize = '10px'

  const resetBtn = document.createElement('button')
  resetBtn.type = 'button'
  resetBtn.textContent = 'Reset'
  resetBtn.style.fontSize = '10px'
  resetBtn.style.padding = '2px 6px'
  resetBtn.style.borderRadius = '4px'
  resetBtn.style.border = '1px solid'
  resetBtn.style.cursor = 'pointer'

  row.append(label, picker, hexLabel, resetBtn)
  return { row, label, picker, hexLabel, resetBtn }
}

function applyGradeTheme(
  root: HTMLElement,
  swatch: HTMLElement,
  resetBtn: HTMLButtonElement,
  mutedLabels: readonly HTMLSpanElement[],
  theme: ThemeTokens
): void {
  root.style.background = theme.surface
  root.style.borderColor = theme.border
  root.style.color = theme.text
  swatch.style.borderColor = theme.border
  resetBtn.style.background = theme.surfaceHover
  resetBtn.style.borderColor = theme.border
  resetBtn.style.color = theme.text
  for (const label of mutedLabels) {
    label.style.color = theme.textMuted
  }
}

function buildColorGradeDom(theme: ThemeTokens) {
  const root = document.createElement('div')
  root.dataset.simulacrumWidget = COLOR_GRADE_WIDGET_TYPE
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.padding = '8px'
  root.style.borderRadius = '6px'
  root.style.border = '1px solid'

  const swatch = document.createElement('div')
  swatch.dataset.role = 'color-swatch-gradient'
  swatch.style.height = '26px'
  swatch.style.borderRadius = '4px'
  swatch.style.border = '1px solid'

  const exposureRow = createGradeSlider('Exposure', -2, 2, 0.05, theme)
  const contrastRow = createGradeSlider('Contrast', 0.2, 2, 0.05, theme)
  const saturationRow = createGradeSlider('Saturation', 0, 2, 0.05, theme)
  const tintRow = createTintRow(theme)
  const mutedLabels = [
    exposureRow.label,
    contrastRow.label,
    saturationRow.label,
    tintRow.label,
    tintRow.hexLabel
  ]

  applyGradeTheme(root, swatch, tintRow.resetBtn, mutedLabels, theme)
  root.append(
    swatch,
    exposureRow.row,
    contrastRow.row,
    saturationRow.row,
    tintRow.row
  )
  return {
    root,
    swatch,
    exposureRow,
    contrastRow,
    saturationRow,
    tintRow,
    mutedLabels
  }
}

function wireColorGradeInputs(
  dom: ReturnType<typeof buildColorGradeDom>,
  updateGrade: (patch: Partial<ColorGradeValue>) => void,
  onReset: () => void,
  signal: AbortSignal
): void {
  dom.exposureRow.input.addEventListener(
    'input',
    () =>
      updateGrade({
        exposure: roundHundredth(Number(dom.exposureRow.input.value))
      }),
    { signal }
  )
  dom.contrastRow.input.addEventListener(
    'input',
    () =>
      updateGrade({
        contrast: roundHundredth(Number(dom.contrastRow.input.value))
      }),
    { signal }
  )
  dom.saturationRow.input.addEventListener(
    'input',
    () =>
      updateGrade({
        saturation: roundHundredth(Number(dom.saturationRow.input.value))
      }),
    { signal }
  )
  dom.tintRow.picker.addEventListener(
    'input',
    () =>
      updateGrade({
        tint: normalizeHex(dom.tintRow.picker.value, DEFAULT_COLOR_GRADE.tint)
      }),
    { signal }
  )
  dom.tintRow.resetBtn.addEventListener('click', onReset, { signal })
}

function renderColorGradeWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
  signal: AbortSignal
): void {
  const dom = buildColorGradeDom(binding.theme)

  const redraw = (raw: WidgetValue) => {
    if (signal.aborted) return
    const grade = readColorGrade(raw)
    applySwatchStyle(dom.swatch, grade)
    dom.exposureRow.input.value = String(grade.exposure)
    dom.exposureRow.readout.textContent = `${grade.exposure >= 0 ? '+' : ''}${grade.exposure.toFixed(2)}`
    dom.contrastRow.input.value = String(grade.contrast)
    dom.contrastRow.readout.textContent = grade.contrast.toFixed(2)
    dom.saturationRow.input.value = String(grade.saturation)
    dom.saturationRow.readout.textContent = grade.saturation.toFixed(2)
    dom.tintRow.picker.value = grade.tint
    dom.tintRow.hexLabel.textContent = grade.tint.toUpperCase()
  }

  const updateGrade = (patch: Partial<ColorGradeValue>) => {
    const current = readColorGrade(binding.getValue())
    const serialized = serializeColorGrade({ ...current, ...patch })
    binding.setValue(serialized)
    redraw(serialized)
  }

  wireColorGradeInputs(
    dom,
    updateGrade,
    () => {
      const serialized = serializeColorGrade(DEFAULT_COLOR_GRADE)
      binding.setValue(serialized)
      redraw(serialized)
    },
    signal
  )

  redraw(binding.getValue())
  container.append(dom.root)

  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    applyGradeTheme(
      dom.root,
      dom.swatch,
      dom.tintRow.resetBtn,
      dom.mutedLabels,
      nextTheme
    )
    redraw(binding.getValue())
  })
  signal.addEventListener(
    'abort',
    () => {
      stopChange()
      stopTheme()
      dom.root.remove()
    },
    { once: true }
  )
}

function parseKeyValueLine(line: string): ReadonlyMap<string, string> {
  const fields = new Map<string, string>()
  for (const part of line.split(',')) {
    const colonIdx = part.indexOf(':')
    if (colonIdx <= 0) continue
    const key = part.slice(0, colonIdx).trim().toLowerCase()
    const val = part.slice(colonIdx + 1).trim()
    if (key && val) fields.set(key, val)
  }
  return fields
}

function parseSizeField(
  rawSize: string | undefined
): readonly [number, number] {
  if (!rawSize) return [1024, 1024]
  const match = /^(\d+)\s*x\s*(\d+)$/i.exec(rawSize.trim())
  if (!match) return [1024, 1024]
  return [clamp(Number(match[1]), 64, 4096), clamp(Number(match[2]), 64, 4096)]
}

function parseBoundedNumber(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
  integer: boolean
): number {
  const parsed = integer
    ? Number.parseInt(raw ?? '', 10)
    : Number.parseFloat(raw ?? '')
  return Number.isFinite(parsed) ? clamp(parsed, min, max) : fallback
}

function splitPromptBlock(
  promptBlock: string
): readonly [positive: string, negative: string] {
  const negMarker = 'Negative prompt:'
  const negIdx = promptBlock.indexOf(negMarker)
  if (negIdx < 0) return [promptBlock.trim(), '']
  return [
    promptBlock.slice(0, negIdx).trim(),
    promptBlock.slice(negIdx + negMarker.length).trim()
  ]
}

function parseA1111Text(text: string): ParsedA1111Params | undefined {
  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
  const paramsIdx = lines.findIndex((line) => /^steps:\s*\d+/i.test(line))
  if (paramsIdx < 0) return undefined

  const fields = parseKeyValueLine(lines[paramsIdx])
  const hasSig =
    fields.has('steps') &&
    (fields.has('sampler') || fields.has('cfg scale') || fields.has('seed'))
  if (!hasSig) return undefined

  const [positive, negative] = splitPromptBlock(
    lines.slice(0, paramsIdx).join('\n')
  )
  const [width, height] = parseSizeField(fields.get('size'))
  return {
    positive,
    negative,
    steps: parseBoundedNumber(fields.get('steps'), 20, 1, 200, true),
    sampler: fields.get('sampler') ?? 'euler',
    cfg: parseBoundedNumber(fields.get('cfg scale'), 7, 1, 30, false),
    seed: parseBoundedNumber(
      fields.get('seed'),
      0,
      0,
      Number.MAX_SAFE_INTEGER,
      true
    ),
    width,
    height,
    model: fields.get('model') ?? 'sd_xl_base_1.0.safetensors'
  }
}

function buildComfyPromptFromA1111(
  params: ParsedA1111Params
): Record<string, JsonValue> {
  return {
    '1': {
      class_type: 'CheckpointLoaderSimple',
      inputs: { ckpt_name: params.model }
    },
    '2': {
      class_type: 'CLIPTextEncode',
      inputs: { text: params.positive, clip: ['1', 1] }
    },
    '3': {
      class_type: 'CLIPTextEncode',
      inputs: { text: params.negative, clip: ['1', 1] }
    },
    '4': {
      class_type: 'EmptyLatentImage',
      inputs: { width: params.width, height: params.height, batch_size: 1 }
    },
    '5': {
      class_type: 'KSampler',
      inputs: {
        seed: params.seed,
        steps: params.steps,
        cfg: params.cfg,
        sampler_name: params.sampler,
        scheduler: 'normal',
        denoise: 1,
        model: ['1', 0],
        positive: ['2', 0],
        negative: ['3', 0],
        latent_image: ['4', 0]
      }
    },
    '6': {
      class_type: 'VAEDecode',
      inputs: { samples: ['5', 0], vae: ['1', 2] }
    },
    '7': {
      class_type: 'SaveImage',
      inputs: { filename_prefix: 'a1111_import', images: ['6', 0] }
    }
  }
}

function findGradeWidgetName(
  world: WorldReader,
  nodeId: NodeId
): string | undefined {
  const meta = world.get(nodeId, WidgetMeta)
  const typed = meta?.widgets.find((w) => w.type === COLOR_GRADE_WIDGET_TYPE)
  if (typed) return typed.name
  const widgets = world.get(nodeId, Widgets)
  if (widgets && 'color_grade' in widgets) return 'color_grade'
  return undefined
}

function isLayerStyleNode(world: WorldReader, nodeId: NodeId): boolean {
  const nodeType = world.get(nodeId, NodeMeta)?.type ?? ''
  if (nodeType.startsWith('LayerStyle')) return true
  return findGradeWidgetName(world, nodeId) !== undefined
}

function decorateSlotList(
  ctx: PresentCtx,
  nodeId: NodeId,
  direction: 'input' | 'output',
  slots: readonly { readonly name: string; readonly type: string }[]
): void {
  for (const slot of slots) {
    if (slot.type !== 'LAYER_STYLE' && slot.type !== 'IMAGE') continue
    ctx.setSlotDecoration(nodeId, {
      direction,
      name: slot.name,
      color: LAYER_STYLE_COLOR,
      badge: slot.type === 'LAYER_STYLE' ? 'LS' : undefined,
      tooltip: `LayerStyle ${slot.type} ${direction}`
    })
  }
}

function decorateLayerStyleSlots(ctx: PresentCtx, nodeId: NodeId): void {
  const slots = ctx.get(nodeId, Slots)
  if (!slots) return
  decorateSlotList(ctx, nodeId, 'input', slots.inputs)
  decorateSlotList(ctx, nodeId, 'output', slots.outputs)
}

function presentLayerStyleNode(ctx: PresentCtx, nodeId: NodeId): void {
  ctx.setNodeUI(nodeId, {
    minSize: [300, 400],
    resizable: true,
    fitHeight: true
  })
  decorateLayerStyleSlots(ctx, nodeId)

  const widgets = ctx.get(nodeId, Widgets)
  if (widgets && 'blend_mode' in widgets) {
    ctx.setWidgetUI(nodeId, 'blend_mode', {
      normalize: normalizeBlendModeValue
    })
  }

  const gradeWidgetName = findGradeWidgetName(ctx, nodeId)
  if (!gradeWidgetName) return
  ctx.setWidgetUI(nodeId, gradeWidgetName, {
    normalize: normalizeColorGradeValue
  })

  const grade = readColorGrade(widgets?.[gradeWidgetName])
  ctx.setBadge(nodeId, 'grade-summary', {
    text: `EV ${grade.exposure >= 0 ? '+' : ''}${grade.exposure.toFixed(1)}`,
    tone: 'info',
    slot: 'header'
  })
}

function acceptsLayerStyleDrop(file: {
  readonly name?: string
  readonly type: string
}): boolean {
  if (file.type.startsWith('image/') || file.type === 'application/json') {
    return true
  }
  const lower = (file.name ?? '').toLowerCase()
  return DROP_EXTENSIONS.some((ext) => lower.endsWith(ext))
}

async function parseDroppedPreset(
  file: File
): Promise<ColorGradeValue | undefined> {
  if (!file.name.toLowerCase().endsWith('.json')) return undefined
  try {
    const raw: unknown = JSON.parse(await file.text())
    return isJsonObject(raw as WidgetValue)
      ? readColorGrade(raw as WidgetValue)
      : undefined
  } catch {
    return undefined
  }
}

/** Simulacrum of LayerStyle color grading, LUT drop, and A1111 import translated to Proposal D (`@comfyorg/ext-ecs`). */
export const layerStyleEcsExtension: EcsExtensionDefinition = defineExtension({
  id: 'ecs-simulacra/layer-style',
  version: '1.0.0',
  systems: {
    present: [
      {
        id: 'layer-style-presentation',
        run(ctx) {
          for (const nodeId of ctx.query()) {
            if (!isLayerStyleNode(ctx, nodeId)) continue
            presentLayerStyleNode(ctx, nodeId)
          }
        }
      }
    ]
  },
  dropHandlers: [
    {
      id: 'layer-style-asset-drop',
      accept: acceptsLayerStyleDrop,
      async onDrop({ world, cmd, nodeId, file }) {
        if (!isLayerStyleNode(world, nodeId)) return false
        const patch: Record<string, JsonValue> = {}
        const gradeWidgetName = findGradeWidgetName(world, nodeId)
        const preset = await parseDroppedPreset(file)
        if (preset && gradeWidgetName) {
          patch[gradeWidgetName] = serializeColorGrade(preset)
        }
        const widgets = world.get(nodeId, Widgets)
        if (widgets && 'lut_file' in widgets) patch.lut_file = file.name
        if (widgets && 'image' in widgets) patch.image = file.name
        if (Object.keys(patch).length > 0) {
          cmd.setWidgets(nodeId, patch)
        }
        cmd.notify({
          severity: 'info',
          summary: `LayerStyle asset applied: ${file.name}`
        })
        return true
      }
    }
  ],
  importHandlers: [
    {
      id: 'layerstyle-a1111-params',
      extensions: ['.a1111.txt', '.txt'],
      mimeTypes: ['text/plain'],
      maxBytes: 262_144,
      async parse(payload) {
        const text = new TextDecoder().decode(payload.bytes)
        const parsed = parseA1111Text(text)
        if (!parsed) return undefined
        return { prompt: buildComfyPromptFromA1111(parsed) }
      }
    }
  ],
  widgetRenderers: [
    {
      id: 'layerstyle-color-grade',
      widgetType: COLOR_GRADE_WIDGET_TYPE,
      sizing: { minHeight: 168, grow: true },
      interaction: { captureDrag: true },
      defaultValue: serializeColorGrade(DEFAULT_COLOR_GRADE),
      render: renderColorGradeWidget
    }
  ]
})
