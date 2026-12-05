import {
  NodeBounds,
  NodeMeta,
  WidgetMeta,
  Widgets,
  defineCommand,
  defineComponent,
  defineExtension,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  AttachedWidgetBinding,
  CommandRunCtx,
  DeferredCommandBuffer,
  EcsExtensionDefinition,
  JsonValue,
  NodeId,
  PresentCtx,
  ThemeTokens,
  WidgetRendererBinding,
  WidgetValue,
  WorldReader
} from '@/platform/extApiEcs/types'

const X_AXIS_PARAMS = ['cfg', 'steps', 'denoise', 'sampler'] as const
const Y_AXIS_PARAMS = ['steps', 'cfg', 'scheduler', 'denoise'] as const

const PARAM_PRESETS: Readonly<Record<string, readonly string[]>> = {
  cfg: ['4.5', '7.0', '9.5'],
  steps: ['15', '25', '35'],
  denoise: ['0.5', '0.75', '1.0'],
  sampler: ['euler', 'dpmpp_2m', 'uni_pc'],
  scheduler: ['normal', 'karras', 'sgm_uniform']
}

const EFFICIENT_SAMPLER_TYPE = 'KSampler (Efficient)'
const XY_PLOT_NODE_TYPE = 'XY Plot'
const XY_WIDGET_TYPE = 'EFF_XY_PLOT_MATRIX'

interface EffXyAxisSpec {
  readonly param: string
  readonly values: readonly string[]
}

interface EffXyPlotSpec {
  readonly xAxis: EffXyAxisSpec
  readonly yAxis: EffXyAxisSpec
  readonly enabledCells: readonly string[]
}

interface EffPreviewSummaryState {
  readonly previewMethod: string
  readonly vaeDecode: string
  readonly activeCells: number
  readonly totalCells: number
  readonly lastReadout?: string
}

const DEFAULT_SPEC: EffXyPlotSpec = {
  xAxis: { param: 'cfg', values: PARAM_PRESETS.cfg },
  yAxis: { param: 'steps', values: PARAM_PRESETS.steps },
  enabledCells: ['0:0', '0:1', '0:2', '1:0', '1:1', '1:2', '2:0', '2:1', '2:2']
}

const EFF_PREVIEW_SUMMARY = defineComponent<EffPreviewSummaryState, false>(
  'eff:previewSummary',
  {
    target: 'node',
    persist: false,
    defaultValue: () => ({
      previewMethod: 'auto',
      vaeDecode: 'true',
      activeCells: 0,
      totalCells: 0
    })
  }
)

const RUN_XY_BATCH_CMD = defineCommand('eff.runXyPlotBatch', {
  label: 'Efficiency: Queue XY Plot Batch',
  icon: 'pi pi-th-large'
})

const SPAWN_PIPELINE_CMD = defineCommand('eff.spawnLoaderKSampler', {
  label: 'Efficiency: Quick-Spawn Loader + KSampler',
  icon: 'pi pi-bolt'
})

function isJsonObject(
  value: WidgetValue
): value is Readonly<Record<string, JsonValue>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStringArray(value: JsonValue | undefined): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const items = value.filter(
    (item): item is string => typeof item === 'string' && item.length > 0
  )
  return items.length > 0 ? items : undefined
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

function getParamPreset(param: string): readonly string[] | undefined {
  return Object.prototype.hasOwnProperty.call(PARAM_PRESETS, param)
    ? PARAM_PRESETS[param]
    : undefined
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

function parsePlotSpec(value: WidgetValue): EffXyPlotSpec {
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
  const updated: EffXyPlotSpec =
    axis === 'xAxis'
      ? { ...spec, xAxis: { param: nextParam, values: nextValues } }
      : { ...spec, yAxis: { param: nextParam, values: nextValues } }
  return {
    ...updated,
    enabledCells: buildAllCells(
      updated.yAxis.values.length,
      updated.xAxis.values.length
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

function appendMatrixRow(
  grid: HTMLElement,
  spec: EffXyPlotSpec,
  rowIndex: number,
  yVal: string,
  enabled: ReadonlySet<string>,
  theme: ThemeTokens,
  onToggle: (cellKey: string) => void
): void {
  const rowLabel = document.createElement('div')
  rowLabel.textContent = yVal
  rowLabel.style.fontSize = '10px'
  rowLabel.style.color = theme.textMuted
  rowLabel.style.alignSelf = 'center'
  grid.append(rowLabel)

  for (const [colIndex, xVal] of spec.xAxis.values.entries()) {
    const key = `${rowIndex}:${colIndex}`
    const label = `${spec.yAxis.param}=${yVal}, ${spec.xAxis.param}=${xVal}`
    grid.append(
      createMatrixCellButton(enabled.has(key), label, theme, () =>
        onToggle(key)
      )
    )
  }
}

function renderMatrixGrid(
  grid: HTMLElement,
  spec: EffXyPlotSpec,
  theme: ThemeTokens,
  onToggle: (cellKey: string) => void
): void {
  grid.replaceChildren()
  grid.style.gridTemplateColumns = `56px repeat(${spec.xAxis.values.length}, minmax(0, 1fr))`

  const corner = document.createElement('div')
  corner.textContent = `${spec.yAxis.param}\\${spec.xAxis.param}`
  corner.style.fontSize = '9px'
  corner.style.color = theme.textMuted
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
  for (const [rowIndex, yVal] of spec.yAxis.values.entries()) {
    appendMatrixRow(grid, spec, rowIndex, yVal, enabled, theme, onToggle)
  }
}

function applyBoxTheme(el: HTMLElement, theme: ThemeTokens): void {
  el.style.border = `1px solid ${theme.border}`
  el.style.background = theme.surface
  el.style.color = theme.text
}

function renderXyPlotMatrixWidget(
  container: HTMLElement,
  binding: WidgetRendererBinding,
  signal: AbortSignal
): void {
  let theme = binding.theme
  const root = document.createElement('div')
  root.dataset.simulacrumWidget = XY_WIDGET_TYPE
  root.style.display = 'flex'
  root.style.flexDirection = 'column'
  root.style.gap = '6px'
  root.style.padding = '8px'
  root.style.borderRadius = '6px'
  applyBoxTheme(root, theme)

  const controls = document.createElement('div')
  controls.style.display = 'flex'
  controls.style.justifyContent = 'space-between'
  controls.style.gap = '6px'

  const grid = document.createElement('div')
  grid.style.display = 'grid'
  grid.style.gap = '4px'

  const footer = document.createElement('div')
  footer.style.fontSize = '10px'

  root.append(controls, grid, footer)

  const commitSpec = (next: EffXyPlotSpec) => {
    binding.setValue(serializePlotSpec(next))
  }

  const redraw = (value: WidgetValue) => {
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
    applyBoxTheme(root, theme)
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

function formatCompanionSummary(summary: EffPreviewSummaryState): string {
  if (summary.totalCells > 0) {
    const base = `XY Batch: ${summary.activeCells}/${summary.totalCells} cells`
    return summary.lastReadout ? `${base} · ${summary.lastReadout}` : base
  }
  const base = `Preview: ${summary.previewMethod} · VAE: ${summary.vaeDecode}`
  return summary.lastReadout ? `${base} · ${summary.lastReadout}` : base
}

function renderPreviewCompanionWidget(
  container: HTMLElement,
  binding: AttachedWidgetBinding,
  signal: AbortSignal
): void {
  const root = document.createElement('div')
  root.dataset.attachedWidget = 'eff-preview-companion'
  root.style.display = 'flex'
  root.style.alignItems = 'center'
  root.style.justifyContent = 'space-between'
  root.style.gap = '8px'
  root.style.padding = '6px 8px'
  root.style.borderRadius = '6px'
  root.style.fontSize = '11px'
  applyBoxTheme(root, binding.theme)

  const label = document.createElement('span')
  label.dataset.role = 'eff-summary-text'
  label.style.color = binding.theme.textMuted

  const pill = document.createElement('span')
  pill.dataset.role = 'eff-summary-status'
  pill.style.fontWeight = '600'

  root.append(label, pill)

  const redraw = () => {
    if (signal.aborted) return
    const summary = binding.getComponent(EFF_PREVIEW_SUMMARY)
    if (!summary) {
      label.textContent = 'Efficiency preview ready'
      pill.textContent = 'IDLE'
      return
    }
    label.textContent = formatCompanionSummary(summary)
    pill.textContent = summary.previewMethod === 'none' ? 'HIDDEN' : 'LIVE'
  }

  redraw()
  container.append(root)

  const stopWorld = binding.onWorldChange(() => redraw())
  const stopTheme = binding.onThemeChange((nextTheme) => {
    applyBoxTheme(root, nextTheme)
    label.style.color = nextTheme.textMuted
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

function findSpawnOrigin(
  world: WorldReader,
  anchorNodeId?: NodeId
): readonly [number, number] {
  if (anchorNodeId) {
    const anchor = world.get(anchorNodeId, NodeBounds)
    if (anchor) {
      return [Math.round(anchor.x + anchor.width + 64), Math.round(anchor.y)]
    }
  }
  const nodeIds = world.query()
  let maxRight = 56
  let firstY = 120
  for (const [idx, id] of nodeIds.entries()) {
    const bounds = world.get(id, NodeBounds)
    if (!bounds) continue
    if (idx === 0) firstY = bounds.y
    maxRight = Math.max(maxRight, bounds.x + bounds.width)
  }
  return [Math.round(maxRight + 64), Math.round(firstY)]
}

function spawnLoaderAndKSampler(
  world: WorldReader,
  cmd: DeferredCommandBuffer,
  anchorNodeId?: NodeId
): void {
  const [x, y] = findSpawnOrigin(world, anchorNodeId)
  const loader = cmd.spawnNode('Efficient Loader', {
    position: [x, y],
    widgets: { empty_latent_width: 1024, empty_latent_height: 1024 }
  })
  const sampler = cmd.spawnNode(EFFICIENT_SAMPLER_TYPE, {
    position: [x + 360, y],
    widgets: { steps: 25, cfg: 7.0, preview_method: 'auto' }
  })

  cmd.connect(
    { nodeId: loader, slot: 'MODEL' },
    { nodeId: sampler, slot: 'model' }
  )
  cmd.connect(
    { nodeId: loader, slot: 'CONDITIONING+' },
    { nodeId: sampler, slot: 'positive' }
  )
  cmd.connect(
    { nodeId: loader, slot: 'CONDITIONING-' },
    { nodeId: sampler, slot: 'negative' }
  )
  cmd.connect(
    { nodeId: loader, slot: 'LATENT' },
    { nodeId: sampler, slot: 'latent_image' }
  )
  cmd.connect(
    { nodeId: loader, slot: 'VAE' },
    { nodeId: sampler, slot: 'optional_vae' }
  )

  cmd.notify({
    severity: 'success',
    summary: 'Spawned Efficient Loader + KSampler',
    detail: 'Wired MODEL, CONDITIONING, LATENT, and VAE in one undo step.'
  })
}

function findXyWidgetName(
  world: WorldReader,
  nodeId: NodeId
): string | undefined {
  const meta = world.get(nodeId, WidgetMeta)
  const match = meta?.widgets.find((w) => w.type === XY_WIDGET_TYPE)
  if (match) return match.name
  const widgets = world.get(nodeId, Widgets)
  if (widgets && 'xy_plot' in widgets) return 'xy_plot'
  return undefined
}

function collectBatchTargets(
  world: WorldReader,
  nodeId?: NodeId
): { readonly targetIds: readonly NodeId[]; readonly cellCount: number } {
  const candidates = nodeId ? [nodeId] : world.query()
  const targetIds: NodeId[] = []
  let cellCount = 0

  for (const id of candidates) {
    const meta = world.get(id, NodeMeta)
    const widgetName = findXyWidgetName(world, id)
    if (!widgetName && meta?.type !== XY_PLOT_NODE_TYPE) continue
    const raw = widgetName ? world.get(id, Widgets)?.[widgetName] : undefined
    const spec = parsePlotSpec(raw)
    if (spec.enabledCells.length > 0) {
      targetIds.push(id)
      cellCount += spec.enabledCells.length
    }
  }

  return { targetIds, cellCount }
}

function runXyPlotBatch(
  world: WorldReader,
  cmd: DeferredCommandBuffer,
  nodeId?: NodeId
): void {
  const { targetIds, cellCount } = collectBatchTargets(world, nodeId)
  if (targetIds.length === 0 || cellCount === 0) {
    cmd.notify({
      severity: 'warn',
      summary: 'No active XY Plot cells to queue',
      detail: 'Enable at least one XY cell before queueing a batch.'
    })
    return
  }

  cmd.queuePrompt({ targetNodeIds: targetIds })
  cmd.notify({
    severity: 'success',
    summary: `Queued XY Plot batch (${cellCount} cells)`,
    detail: `Targeting ${targetIds.length} XY Plot node(s).`
  })
}

function readStringWidget(
  widgets: Readonly<Record<string, WidgetValue>> | undefined,
  name: string,
  fallback: string
): string {
  const raw = widgets?.[name]
  return typeof raw === 'string' && raw.length > 0 ? raw : fallback
}

const DEFAULT_PREVIEW_SUMMARY: EffPreviewSummaryState = {
  previewMethod: 'auto',
  vaeDecode: 'true',
  activeCells: 0,
  totalCells: 0
}

function mergePreviewSummary(
  prev: Readonly<EffPreviewSummaryState> | undefined,
  patch: Partial<EffPreviewSummaryState>
): EffPreviewSummaryState {
  return { ...(prev ?? DEFAULT_PREVIEW_SUMMARY), ...patch }
}

function presentSamplerNode(ctx: PresentCtx, nodeId: NodeId): void {
  const widgets = ctx.get(nodeId, Widgets)
  const previewMethod = readStringWidget(widgets, 'preview_method', 'auto')
  const vaeDecode = readStringWidget(widgets, 'vae_decode', 'true')
  const hidePreview = previewMethod === 'none'
  const isTiled = vaeDecode === 'true (tiled)'

  ctx.setNodeUI(nodeId, { hideOutputImages: hidePreview })
  ctx.setWidgetUI(nodeId, 'preview_scale', {
    state: hidePreview ? 'hidden' : 'visible',
    reason: hidePreview ? 'Preview method is set to none' : undefined
  })
  ctx.setWidgetUI(nodeId, 'tile_size', {
    state: isTiled ? 'visible' : 'disabled',
    reason: isTiled ? undefined : 'Requires tiled VAE decode'
  })

  ctx.set(
    nodeId,
    EFF_PREVIEW_SUMMARY,
    mergePreviewSummary(ctx.get(nodeId, EFF_PREVIEW_SUMMARY), {
      previewMethod,
      vaeDecode
    })
  )
}

function presentXyPlotNode(ctx: PresentCtx, nodeId: NodeId): void {
  const widgetName = findXyWidgetName(ctx, nodeId)
  const raw = widgetName ? ctx.get(nodeId, Widgets)?.[widgetName] : undefined
  const spec = parsePlotSpec(raw)
  const totalCells = spec.xAxis.values.length * spec.yAxis.values.length
  const activeCells = spec.enabledCells.length

  ctx.set(
    nodeId,
    EFF_PREVIEW_SUMMARY,
    mergePreviewSummary(ctx.get(nodeId, EFF_PREVIEW_SUMMARY), {
      activeCells,
      totalCells
    })
  )
  ctx.setBadge(nodeId, 'eff-xy-cells', {
    text: `XY ${activeCells}/${totalCells}`,
    tone: activeCells > 0 ? 'info' : 'warn',
    slot: 'header'
  })
}

function extractReadoutText(
  output: Readonly<Record<string, unknown>>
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

/** Simulacrum of efficiency-nodes-comfyui translated to Proposal D (`@comfyorg/ext-ecs`). */
export const efficiencyNodesEcsExtension: EcsExtensionDefinition =
  defineExtension({
    id: 'ecs-simulacra/efficiency-nodes',
    version: '1.0.0',
    components: [EFF_PREVIEW_SUMMARY],
    commands: [
      {
        token: RUN_XY_BATCH_CMD,
        run(ctx: CommandRunCtx) {
          runXyPlotBatch(ctx.world, ctx.cmd)
        }
      },
      {
        token: SPAWN_PIPELINE_CMD,
        run(ctx: CommandRunCtx) {
          spawnLoaderAndKSampler(ctx.world, ctx.cmd)
        }
      }
    ],
    systems: {
      present: [
        {
          id: 'efficiency-nodes-present',
          run(ctx) {
            for (const nodeId of ctx.query({ type: EFFICIENT_SAMPLER_TYPE })) {
              presentSamplerNode(ctx, nodeId)
            }
            for (const nodeId of ctx.query()) {
              const meta = ctx.get(nodeId, NodeMeta)
              if (
                meta?.type === XY_PLOT_NODE_TYPE ||
                findXyWidgetName(ctx, nodeId) !== undefined
              ) {
                presentXyPlotNode(ctx, nodeId)
              }
            }
          }
        }
      ]
    },
    observers: [
      observe('execution:nodeExecuted', (event, ctx) => {
        const readout = extractReadoutText(event.output)
        if (!readout) return
        ctx.set(
          event.nodeId,
          EFF_PREVIEW_SUMMARY,
          mergePreviewSummary(ctx.get(event.nodeId, EFF_PREVIEW_SUMMARY), {
            lastReadout: readout
          })
        )
        ctx.setPreview(event.nodeId, { text: readout })
        ctx.setBadge(event.nodeId, 'xy-readout', {
          text: readout.slice(0, 24),
          tone: 'info',
          slot: 'header'
        })
      })
    ],
    menus: [
      {
        target: 'canvas',
        items: [
          {
            id: 'eff-queue-xy-batch-canvas',
            label: 'Queue XY Plot Batch',
            group: 'Efficiency Nodes',
            order: 10,
            command: RUN_XY_BATCH_CMD
          },
          {
            id: 'eff-quick-spawn-pipeline-canvas',
            label: 'Quick-Spawn Loader + KSampler',
            group: 'Efficiency Nodes',
            order: 20,
            command: SPAWN_PIPELINE_CMD
          }
        ]
      },
      {
        target: 'node',
        items: [
          {
            id: 'eff-queue-xy-batch-node',
            label: 'Queue XY Plot Batch',
            group: 'Efficiency Nodes',
            order: 10,
            when: (menuCtx) =>
              menuCtx.nodeId !== undefined &&
              (menuCtx.world.get(menuCtx.nodeId, NodeMeta)?.type ===
                XY_PLOT_NODE_TYPE ||
                findXyWidgetName(menuCtx.world, menuCtx.nodeId) !== undefined),
            run(menuCtx) {
              runXyPlotBatch(menuCtx.world, menuCtx.cmd, menuCtx.nodeId)
            }
          },
          {
            id: 'eff-quick-spawn-pipeline-node',
            label: 'Quick-Spawn Loader + KSampler Nearby',
            group: 'Efficiency Nodes',
            order: 20,
            when: (menuCtx) => menuCtx.nodeId !== undefined,
            run(menuCtx) {
              spawnLoaderAndKSampler(menuCtx.world, menuCtx.cmd, menuCtx.nodeId)
            }
          }
        ]
      }
    ],
    widgetRenderers: [
      {
        id: 'eff-xy-plot-matrix',
        widgetType: XY_WIDGET_TYPE,
        sizing: { minHeight: 168, grow: true },
        defaultValue: serializePlotSpec(DEFAULT_SPEC),
        render: renderXyPlotMatrixWidget
      }
    ],
    attachedWidgets: [
      {
        id: 'eff-preview-companion',
        nodeTypes: [EFFICIENT_SAMPLER_TYPE, XY_PLOT_NODE_TYPE],
        sizing: { minHeight: 40, maxHeight: 72 },
        serialize: false,
        render: renderPreviewCompanionWidget
      }
    ]
  })
