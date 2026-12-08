import type {
  ExtensionActivate,
  JsonValue,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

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

const DEFAULT_COLOR_GRADE: ColorGradeValue = {
  exposure: 0,
  contrast: 1,
  saturation: 1,
  tint: '#ff9e44'
}

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i

function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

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

function readColorGrade(value: JsonValue | undefined): ColorGradeValue {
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
): {
  readonly row: HTMLElement
  readonly label: HTMLSpanElement
  readonly input: HTMLInputElement
  readonly readout: HTMLSpanElement
} {
  const row = document.createElement('label')
  row.style.display = 'flex'
  row.style.alignItems = 'center'
  row.style.gap = '6px'
  row.style.fontSize = '11px'

  const label = document.createElement('span')
  label.textContent = labelText
  label.style.minWidth = '60px'
  label.style.color = theme.textMuted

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

function createTintRow(theme: ThemeTokens): {
  readonly row: HTMLElement
  readonly label: HTMLSpanElement
  readonly picker: HTMLInputElement
  readonly hexLabel: HTMLSpanElement
  readonly resetBtn: HTMLButtonElement
} {
  const row = document.createElement('div')
  row.style.display = 'flex'
  row.style.alignItems = 'center'
  row.style.gap = '6px'
  row.style.fontSize = '11px'

  const label = document.createElement('span')
  label.textContent = 'Tint'
  label.style.minWidth = '60px'
  label.style.color = theme.textMuted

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

function applyThemeToGradeWidget(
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

function renderColorGradeWidget(
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme

  const root = document.createElement('div')
  root.dataset.simulacrumWidget = 'LAYERSTYLE_COLOR_GRADE'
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

  const redraw = (raw: JsonValue | undefined) => {
    if (signal.aborted) return
    const grade = readColorGrade(raw)
    applySwatchStyle(swatch, grade)
    exposureRow.input.value = String(grade.exposure)
    exposureRow.readout.textContent = `${grade.exposure >= 0 ? '+' : ''}${grade.exposure.toFixed(2)}`
    contrastRow.input.value = String(grade.contrast)
    contrastRow.readout.textContent = grade.contrast.toFixed(2)
    saturationRow.input.value = String(grade.saturation)
    saturationRow.readout.textContent = grade.saturation.toFixed(2)
    tintRow.picker.value = grade.tint
    tintRow.hexLabel.textContent = grade.tint.toUpperCase()
  }

  const updateGrade = (patch: Partial<ColorGradeValue>) => {
    const current = readColorGrade(binding.getValue())
    const serialized = serializeColorGrade({ ...current, ...patch })
    binding.setValue(serialized)
    redraw(serialized)
  }

  exposureRow.input.addEventListener('input', () => {
    updateGrade({ exposure: roundHundredth(Number(exposureRow.input.value)) })
  })
  contrastRow.input.addEventListener('input', () => {
    updateGrade({ contrast: roundHundredth(Number(contrastRow.input.value)) })
  })
  saturationRow.input.addEventListener('input', () => {
    updateGrade({
      saturation: roundHundredth(Number(saturationRow.input.value))
    })
  })
  tintRow.picker.addEventListener('input', () => {
    updateGrade({
      tint: normalizeHex(tintRow.picker.value, DEFAULT_COLOR_GRADE.tint)
    })
  })
  tintRow.resetBtn.addEventListener('click', () => {
    const serialized = serializeColorGrade(DEFAULT_COLOR_GRADE)
    binding.setValue(serialized)
    redraw(serialized)
  })

  applyThemeToGradeWidget(root, swatch, tintRow.resetBtn, mutedLabels, theme)
  root.append(
    swatch,
    exposureRow.row,
    contrastRow.row,
    saturationRow.row,
    tintRow.row
  )
  redraw(binding.getValue())
  container.append(root)

  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    applyThemeToGradeWidget(root, swatch, tintRow.resetBtn, mutedLabels, theme)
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
  const width = clamp(Number(match[1]), 64, 4096)
  const height = clamp(Number(match[2]), 64, 4096)
  return [width, height]
}

function parsePositiveInt(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseInt(raw ?? '', 10)
  return Number.isFinite(parsed) ? clamp(parsed, min, max) : fallback
}

function parsePositiveFloat(
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number
): number {
  const parsed = Number.parseFloat(raw ?? '')
  return Number.isFinite(parsed) ? clamp(parsed, min, max) : fallback
}

function hasA1111Signature(fields: ReadonlyMap<string, string>): boolean {
  if (!fields.has('steps')) return false
  return fields.has('sampler') || fields.has('cfg scale') || fields.has('seed')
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
  if (!hasA1111Signature(fields)) return undefined

  const [positive, negative] = splitPromptBlock(
    lines.slice(0, paramsIdx).join('\n')
  )
  const [width, height] = parseSizeField(fields.get('size'))
  return {
    positive,
    negative,
    steps: parsePositiveInt(fields.get('steps'), 20, 1, 200),
    sampler: fields.get('sampler') ?? 'euler',
    cfg: parsePositiveFloat(fields.get('cfg scale'), 7, 1, 30),
    seed: parsePositiveInt(fields.get('seed'), 0, 0, Number.MAX_SAFE_INTEGER),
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

/** Simulacrum of LayerStyle color grading & A1111 import on Proposal H (`@comfyorg/ext`). */
export const activateLayerStyleSimulacrum: ExtensionActivate = (ctx) => {
  ctx.defs.setTypeColor('LAYER_STYLE', '#f43f5e')

  ctx.widgets.defineType('LAYERSTYLE_COLOR_GRADE', {
    sizing: { minHeight: 168, grow: true },
    interaction: { captureDrag: true },
    defaultValue: serializeColorGrade(DEFAULT_COLOR_GRADE),
    render: renderColorGradeWidget
  })

  ctx.rules.registerWidgetNormalizer(({ value }) => {
    if (!isJsonObject(value)) return undefined
    if (
      !('exposure' in value) &&
      !('contrast' in value) &&
      !('saturation' in value) &&
      !('tint' in value)
    ) {
      return undefined
    }
    return serializeColorGrade(readColorGrade(value))
  })

  ctx.present.forAllNodes((node) => {
    const gradeWidget = node.widgets.find(
      (w) => w.type === 'LAYERSTYLE_COLOR_GRADE'
    )
    if (!gradeWidget) return undefined
    const grade = readColorGrade(gradeWidget.value)
    return {
      badges: [
        {
          id: 'grade-summary',
          text: `EV ${grade.exposure >= 0 ? '+' : ''}${grade.exposure.toFixed(1)}`,
          tone: 'info',
          slot: 'header'
        }
      ]
    }
  })

  ctx.documents.registerImporter({
    id: 'layerstyle-a1111-params',
    extensions: ['.a1111.txt', '.txt'],
    mimeTypes: ['text/plain'],
    maxBytes: 262_144,
    async parse(bytes) {
      const text = new TextDecoder().decode(bytes)
      const parsed = parseA1111Text(text)
      if (!parsed) return undefined
      return { prompt: buildComfyPromptFromA1111(parsed) }
    }
  })
}
