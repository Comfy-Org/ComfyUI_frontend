import { t } from '@/platform/extApi/schema'
import { defineNodeSpec } from '@/platform/extApi/tokens'
import type {
  DocumentReader,
  ExtensionActivate,
  JsonValue,
  NodeId,
  ThemeTokens,
  WidgetBinding
} from '@/platform/extApi/types'

const X_AXIS_PARAMS = ['cfg', 'steps', 'denoise', 'sampler'] as const
const Y_AXIS_PARAMS = ['steps', 'cfg', 'scheduler', 'denoise'] as const

const PARAM_PRESETS = {
  cfg: ['4.5', '7.0', '9.5'],
  steps: ['15', '25', '35'],
  denoise: ['0.5', '0.75', '1.0'],
  sampler: ['euler', 'dpmpp_2m', 'uni_pc'],
  scheduler: ['normal', 'karras', 'sgm_uniform']
} as const satisfies Readonly<Record<string, readonly string[]>>

function getParamPreset(param: string): readonly string[] | undefined {
  return (PARAM_PRESETS as Readonly<Record<string, readonly string[]>>)[param]
}

type EffXyAxisSpec = {
  readonly param: string
  readonly values: readonly string[]
}

type EffXyPlotSpec = {
  readonly xAxis: EffXyAxisSpec
  readonly yAxis: EffXyAxisSpec
  readonly enabledCells: readonly string[]
}

const DEFAULT_SPEC: EffXyPlotSpec = {
  xAxis: { param: 'cfg', values: PARAM_PRESETS.cfg },
  yAxis: { param: 'steps', values: PARAM_PRESETS.steps },
  enabledCells: ['0:0', '0:1', '0:2', '1:0', '1:1', '1:2', '2:0', '2:1', '2:2']
}

function isJsonObject(
  value: JsonValue | undefined
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStringArray(value: JsonValue | undefined): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items: string[] = []
  for (const item of value) {
    if (typeof item === 'string' && item.length > 0) {
      items.push(item)
    }
  }
  return items.length > 0 ? items : undefined
}

function parseAxis(
  value: JsonValue | undefined,
  fallback: EffXyAxisSpec
): EffXyAxisSpec {
  if (!isJsonObject(value)) return fallback
  const param = typeof value.param === 'string' ? value.param : fallback.param
  const values =
    readStringArray(value.values) ?? getParamPreset(param) ?? fallback.values
  return { param, values }
}

function buildAllCells(rows: number, cols: number): string[] {
  const keys: string[] = []
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      keys.push(`${r}:${c}`)
    }
  }
  return keys
}

function parsePlotSpec(value: JsonValue | undefined): EffXyPlotSpec {
  if (!isJsonObject(value)) return DEFAULT_SPEC
  const xAxis = parseAxis(value.xAxis, DEFAULT_SPEC.xAxis)
  const yAxis = parseAxis(value.yAxis, DEFAULT_SPEC.yAxis)
  const rawCells = Array.isArray(value.enabledCells)
    ? value.enabledCells.filter(
        (item): item is string => typeof item === 'string'
      )
    : buildAllCells(yAxis.values.length, xAxis.values.length)
  return { xAxis, yAxis, enabledCells: rawCells }
}

function serializePlotSpec(spec: EffXyPlotSpec): JsonValue {
  return {
    xAxis: { param: spec.xAxis.param, values: [...spec.xAxis.values] },
    yAxis: { param: spec.yAxis.param, values: [...spec.yAxis.values] },
    enabledCells: [...spec.enabledCells]
  }
}

function toggleCellKey(spec: EffXyPlotSpec, cellKey: string): EffXyPlotSpec {
  const next = new Set(spec.enabledCells)
  if (next.has(cellKey)) {
    next.delete(cellKey)
  } else {
    next.add(cellKey)
  }
  return { ...spec, enabledCells: [...next] }
}

function changeAxisParam(
  spec: EffXyPlotSpec,
  axis: 'xAxis' | 'yAxis',
  nextParam: string
): EffXyPlotSpec {
  const nextValues = getParamPreset(nextParam) ?? ['1', '2', '3']
  const nextSpec: EffXyPlotSpec =
    axis === 'xAxis'
      ? { ...spec, xAxis: { param: nextParam, values: nextValues } }
      : { ...spec, yAxis: { param: nextParam, values: nextValues } }
  return {
    ...nextSpec,
    enabledCells: buildAllCells(
      nextSpec.yAxis.values.length,
      nextSpec.xAxis.values.length
    )
  }
}

function createParamSelect(
  labelText: string,
  options: readonly string[],
  current: string,
  theme: ThemeTokens,
  onSelect: (next: string) => void
): HTMLLabelElement {
  const wrapper = document.createElement('label')
  wrapper.style.display = 'flex'
  wrapper.style.alignItems = 'center'
  wrapper.style.gap = '4px'
  wrapper.style.fontSize = '10px'
  wrapper.style.color = theme.textMuted

  const label = document.createElement('span')
  label.textContent = labelText

  const select = document.createElement('select')
  select.style.background = theme.surfaceHover
  select.style.color = theme.text
  select.style.border = `1px solid ${theme.border}`
  select.style.borderRadius = '4px'
  select.style.fontSize = '10px'
  select.style.padding = '1px 4px'

  for (const opt of options) {
    const el = document.createElement('option')
    el.value = opt
    el.textContent = opt
    el.selected = opt === current
    select.append(el)
  }

  select.addEventListener('change', () => onSelect(select.value))
  wrapper.append(label, select)
  return wrapper
}

function createMatrixCellButton(
  active: boolean,
  cellLabel: string,
  theme: ThemeTokens,
  onClick: () => void
): HTMLButtonElement {
  const btn = document.createElement('button')
  btn.type = 'button'
  btn.textContent = active ? '●' : '○'
  btn.title = cellLabel
  btn.style.height = '22px'
  btn.style.borderRadius = '4px'
  btn.style.border = `1px solid ${active ? theme.accent : theme.border}`
  btn.style.background = active ? theme.accent : theme.surfaceHover
  btn.style.color = active ? theme.surface : theme.textMuted
  btn.style.cursor = 'pointer'
  btn.style.fontSize = '10px'
  btn.style.padding = '0'
  btn.addEventListener('click', onClick)
  return btn
}

function renderMatrixGrid(
  grid: HTMLElement,
  spec: EffXyPlotSpec,
  theme: ThemeTokens,
  onToggle: (cellKey: string) => void
): void {
  grid.replaceChildren()
  const colCount = spec.xAxis.values.length
  grid.style.gridTemplateColumns = `56px repeat(${colCount}, minmax(0, 1fr))`

  const corner = document.createElement('div')
  corner.textContent = `${spec.yAxis.param}\\${spec.xAxis.param}`
  corner.style.fontSize = '9px'
  corner.style.color = theme.textMuted
  corner.style.overflow = 'hidden'
  corner.style.textOverflow = 'ellipsis'
  grid.append(corner)

  for (const xVal of spec.xAxis.values) {
    const header = document.createElement('div')
    header.textContent = xVal
    header.style.fontSize = '10px'
    header.style.textAlign = 'center'
    header.style.color = theme.textMuted
    grid.append(header)
  }

  const enabled = new Set(spec.enabledCells)
  for (const [r, yVal] of spec.yAxis.values.entries()) {
    const rowLabel = document.createElement('div')
    rowLabel.textContent = yVal
    rowLabel.style.fontSize = '10px'
    rowLabel.style.color = theme.textMuted
    rowLabel.style.alignSelf = 'center'
    grid.append(rowLabel)

    for (const [c, xVal] of spec.xAxis.values.entries()) {
      const key = `${r}:${c}`
      const cellLabel = `${spec.yAxis.param}=${yVal}, ${spec.xAxis.param}=${xVal}`
      const btn = createMatrixCellButton(
        enabled.has(key),
        cellLabel,
        theme,
        () => onToggle(key)
      )
      grid.append(btn)
    }
  }
}

function renderXyPlotMatrixWidget(
  container: HTMLElement,
  binding: WidgetBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  const root = document.createElement('div')
  root.dataset.simulacrumWidget = 'EFF_XY_PLOT_MATRIX'
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.padding = '8px'
  root.style.borderRadius = '6px'
  root.style.border = `1px solid ${theme.border}`
  root.style.background = theme.surface
  root.style.color = theme.text

  const controls = document.createElement('div')
  controls.style.display = 'flex'
  controls.style.justifyContent = 'space-between'
  controls.style.gap = '6px'

  const grid = document.createElement('div')
  grid.style.display = 'grid'
  grid.style.gap = '4px'

  const footer = document.createElement('div')
  footer.style.fontSize = '10px'
  footer.style.color = theme.textMuted

  root.append(controls, grid, footer)

  const commitSpec = (next: EffXyPlotSpec) => {
    binding.setValue(serializePlotSpec(next))
  }

  const redraw = (value: JsonValue | undefined) => {
    if (signal.aborted) return
    const spec = parsePlotSpec(value)
    controls.replaceChildren(
      createParamSelect('X', X_AXIS_PARAMS, spec.xAxis.param, theme, (param) =>
        commitSpec(changeAxisParam(spec, 'xAxis', param))
      ),
      createParamSelect('Y', Y_AXIS_PARAMS, spec.yAxis.param, theme, (param) =>
        commitSpec(changeAxisParam(spec, 'yAxis', param))
      )
    )
    renderMatrixGrid(grid, spec, theme, (key) =>
      commitSpec(toggleCellKey(spec, key))
    )
    const total = spec.xAxis.values.length * spec.yAxis.values.length
    footer.textContent = `${spec.enabledCells.length}/${total} cells active`
    footer.style.color = theme.textMuted
  }

  redraw(binding.getValue())
  container.append(root)

  const stopChange = binding.onChange((next) => redraw(next))
  const stopTheme = binding.onThemeChange((nextTheme) => {
    theme = nextTheme
    root.style.border = `1px solid ${theme.border}`
    root.style.background = theme.surface
    root.style.color = theme.text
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

function findSpawnOrigin(
  doc: DocumentReader,
  anchorNodeId?: NodeId
): {
  readonly x: number
  readonly y: number
} {
  if (anchorNodeId) {
    const anchor = doc.getNode(anchorNodeId)
    if (anchor) {
      return {
        x: Math.round(anchor.position.x + anchor.size.width + 64),
        y: Math.round(anchor.position.y)
      }
    }
  }
  const nodes = doc.queryNodes({ scope: 'active' })
  if (nodes.length === 0) return { x: 120, y: 120 }
  const firstNode = nodes[0]
  const maxX = Math.max(...nodes.map((n) => n.position.x + n.size.width))
  return { x: Math.round(maxX + 64), y: Math.round(firstNode.position.y) }
}

function spawnLoaderAndKSampler(
  doc: DocumentReader,
  anchorNodeId?: NodeId
): boolean {
  const origin = findSpawnOrigin(doc, anchorNodeId)
  const result = doc.edit((tx) => {
    const loader = tx
      .addNode('Efficient Loader', {
        position: { x: origin.x, y: origin.y }
      })
      .widgets({ empty_latent_width: 1024, empty_latent_height: 1024 })
    const sampler = tx
      .addNode('KSampler (Efficient)', {
        position: { x: origin.x + 360, y: origin.y }
      })
      .widgets({ steps: 25, cfg: 7.0, preview_method: 'auto' })

    tx.connect(
      { nodeId: loader.id, slot: { slot: 'MODEL' } },
      { nodeId: sampler.id, slot: { slot: 'model' } }
    )
    tx.connect(
      { nodeId: loader.id, slot: { slot: 'CONDITIONING+' } },
      { nodeId: sampler.id, slot: { slot: 'positive' } }
    )
    tx.connect(
      { nodeId: loader.id, slot: { slot: 'CONDITIONING-' } },
      { nodeId: sampler.id, slot: { slot: 'negative' } }
    )
    tx.connect(
      { nodeId: loader.id, slot: { slot: 'LATENT' } },
      { nodeId: sampler.id, slot: { slot: 'latent_image' } }
    )
    tx.connect(
      { nodeId: loader.id, slot: { slot: 'VAE' } },
      { nodeId: sampler.id, slot: { slot: 'optional_vae' } }
    )
  })
  return result.ok
}

function extractReadoutText(
  output: Readonly<Record<string, JsonValue>>
): string | undefined {
  const textValue = output.text ?? output.xy_summary
  if (typeof textValue === 'string' && textValue.trim().length > 0) {
    return textValue.trim().slice(0, 72)
  }
  if (Array.isArray(textValue) && typeof textValue[0] === 'string') {
    const first = textValue[0].trim()
    return first.length > 0 ? first.slice(0, 72) : undefined
  }
  return undefined
}

const EFFICIENT_SAMPLER_SPEC = defineNodeSpec('KSampler (Efficient)', {
  widgets: {
    preview_method: t.enum(['auto', 'latent2rgb', 'taesd', 'none'], {
      default: 'auto'
    })
  }
})

/** Simulacrum of efficiency-nodes-comfyui built on Proposal H (`@comfyorg/ext`). */
export const activateEfficiencyNodesSimulacrum: ExtensionActivate = (ctx) => {
  ctx.defs.setTypeColor('XY', '#eab308')

  ctx.widgets.defineType('EFF_XY_PLOT_MATRIX', {
    sizing: { minHeight: 168, grow: true },
    defaultValue: serializePlotSpec(DEFAULT_SPEC),
    render: renderXyPlotMatrixWidget
  })

  ctx.present.forNode(EFFICIENT_SAMPLER_SPEC, (node) => ({
    node: {
      hideOutputImages: node.widgets.preview_method === 'none'
    }
  }))

  ctx.menus.addAction({
    id: 'eff-quick-spawn-pipeline-canvas',
    target: 'canvas',
    group: 'Efficiency Nodes',
    order: 10,
    label: 'Quick-Spawn Loader + KSampler',
    run(menuCtx) {
      const ok = spawnLoaderAndKSampler(menuCtx.doc)
      ctx.ui.notify({
        severity: ok ? 'success' : 'warn',
        summary: ok
          ? 'Spawned Efficient Loader + KSampler'
          : 'Could not spawn Loader + KSampler',
        detail: ok
          ? 'Wired MODEL, CONDITIONING, LATENT, and VAE in one undo step.'
          : 'Ensure Efficient Loader and KSampler (Efficient) defs exist.'
      })
    }
  })

  ctx.menus.addAction({
    id: 'eff-quick-spawn-pipeline-node',
    target: 'node',
    group: 'Efficiency Nodes',
    order: 20,
    label: 'Quick-Spawn Loader + KSampler Nearby',
    when: (menuCtx) =>
      menuCtx.nodeId !== undefined &&
      menuCtx.doc.getNode(menuCtx.nodeId) !== undefined,
    run(menuCtx) {
      if (!menuCtx.nodeId) return
      const ok = spawnLoaderAndKSampler(menuCtx.doc, menuCtx.nodeId)
      ctx.ui.notify({
        severity: ok ? 'success' : 'warn',
        summary: ok
          ? 'Spawned Loader + KSampler next to node'
          : 'Could not spawn Loader + KSampler'
      })
    }
  })

  ctx.queue.onNodeExecuted((event, present) => {
    const readout = extractReadoutText(event.output)
    if (!readout) return
    present.setStatus(event.nodeId, {
      level: 'info',
      text: readout
    })
    present.setBadge(event.nodeId, 'xy-readout', {
      text: readout.slice(0, 24),
      tone: 'info',
      slot: 'header'
    })
  })
}
