import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { createTestingPinia } from '@pinia/testing'
import { fromAny } from '@total-typescript/shoehorn'
import { isEqual } from 'es-toolkit'
import { setActivePinia } from 'pinia'
import { vi } from 'vitest'

import type {
  ISerialisedGraph,
  ISerialisedNode,
  LGraph,
  LGraphCanvas,
  LGraphNode,
} from '@/lib/litegraph/src/litegraph'
import type { WidgetFormProof } from '@/lib/litegraph/src/widgets/widgetFormProof'
import {
  needsFormButHasNone,
  proveWidgetForm,
} from '@/lib/litegraph/src/widgets/widgetFormProof'
import type { useWidgetValueStore } from '@/stores/widgetValueStore'
import type * as WidgetValuesForm from '@/workbench/extensions/agent/crdt/widgetValuesForm'

import defaultWorkflow from '../../browser_tests/assets/default.json'

const S = (v: unknown) => JSON.stringify(v)
const errMsg = (e: unknown) =>
  (e instanceof Error ? `${e.name}: ${e.message}` : String(e))
    .replace(/\s+/g, ' ')
    .slice(0, 120)
const argText = (a: unknown): string => {
  if (a instanceof Error) return `${a.name}: ${a.message}`
  if (a && typeof a === 'object') {
    const e = (a as { error?: unknown }).error
    if (e instanceof Error) return `${e.name}: ${e.message}`
    try {
      return S(a)
    } catch {
      return '[unserializable]'
    }
  }
  return String(a)
}

let DEPR: string[] = []
let NOTE = ''
let DISPATCHED = true

const UNMEASURED = 'unmeasured'

const MAX_DRIVEN_TYPES_PER_PACK = 64

type WidgetValueStore = ReturnType<typeof useWidgetValueStore>

type ConvertibleWidget = IBaseWidget & {
  origType?: string
  origComputeSize?: IBaseWidget['computeSize']
}

type ExtensionNode = Omit<
  LGraphNode,
  'flags' | 'inputs' | 'outputs' | 'widgets'
> & {
  flags?: LGraphNode['flags'] | null
  inputs?: LGraphNode['inputs'] | null
  outputs?: LGraphNode['outputs'] | null
  widgets?: LGraphNode['widgets'] | null
}

interface SigNode {
  id: LGraphNode['id']
  type: unknown
  widgets: unknown
  r: unknown
  st: unknown
  wn: unknown
}

interface OpRecord {
  err: string
  sig: string
  depr: string
  desync: string
  dispatching: boolean
  note: string
}

type ReloadWidgetPair = [name: string, named: unknown, positional: unknown]

interface ReloadComparisonNode {
  id: ISerialisedNode['id']
  widgets: ReloadWidgetPair[]
  positionalOnly?: unknown[]
}

interface ReloadComparisonGraph {
  nodes: ReloadComparisonNode[]
}

const normalizeReloadGraph = (
  serialized: ISerialisedGraph,
  isMangled: (nodeId: ISerialisedNode['id'], widgetName: string) => boolean,
): ReloadComparisonGraph => ({
  nodes: serialized.nodes.map((node): ReloadComparisonNode => {
    const positional = node.widgets_values ?? []
    if (!node.widgets_values_named)
      return { id: node.id, widgets: [], positionalOnly: positional }
    return {
      id: node.id,
      widgets: Object.entries(node.widgets_values_named ?? {}).flatMap(
        ([name, value], index): ReloadWidgetPair[] =>
          isMangled(node.id, name) ? [] : [[name, value, positional[index]]],
      ),
    }
  }),
})

const reloadGraph = (
  serialized: ISerialisedGraph,
  isMangled: (nodeId: ISerialisedNode['id'], widgetName: string) => boolean,
  pinia: ReturnType<typeof createTestingPinia>,
  LGraphClass: typeof LGraph,
): string => {
  setActivePinia(createTestingPinia({ stubActions: false }))
  try {
    const graph = new LGraphClass()
    graph.configure(structuredClone(serialized))
    const reloaded = graph.serialize()
    if (
      !isEqual(
        normalizeReloadGraph(serialized, isMangled),
        normalizeReloadGraph(reloaded, isMangled),
      )
    ) {
      throw new Error('serialized graph changed after reload')
    }
    return S(reloaded)
  } finally {
    setActivePinia(pinia)
  }
}

type WidgetFormRefusal = NonNullable<WidgetFormProof['refusal']>

type FormVerdict =
  | 'provable'
  | WidgetFormRefusal
  | (typeof HARNESS_VERDICT)[keyof typeof HARNESS_VERDICT]

interface FormProof {
  graph: Record<string, FormVerdict>
  driven: Record<string, FormVerdict>
  needsForm: string[]
  err?: string
}

const NOT_CAPTURED = Symbol('widgets_values not captured')

const HARNESS_VERDICT = {
  threw: '!serialize_threw',
  uncreatable: '!createNode_null',
  removed: '!removed_by_hook',
} as const

function coreIsLastWriter(
  node: LGraphNode,
  pristine: PristineSerialization,
): boolean {
  return (
    node.serializeFromStoreState === pristine.serializeFromStoreState &&
    node.serialize === pristine.serialize
  )
}

interface Capture {
  serialised: ISerialisedNode
  produced: unknown
  captured: boolean
}

function captureSerialization(node: LGraphNode): Capture | null {
  const descriptor = Object.getOwnPropertyDescriptor(node, 'onSerialize')
  const inherited = node.onSerialize
  let produced: unknown = NOT_CAPTURED
  let before: unknown[] | null = null
  let named: Record<string, unknown> = {}
  let orderBefore: string[] = []
  function capture(this: LGraphNode, serialized: ISerialisedNode) {
    produced = serialized.widgets_values
    before = Array.isArray(produced) ? [...produced] : null
    named = { ...serialized.widgets_values_named }
    orderBefore = serializingNames(node.widgets ?? [])
    inherited?.call(this, serialized)
  }
  try {
    const captureDescriptor =
      descriptor &&
      'value' in descriptor &&
      descriptor.configurable === false &&
      descriptor.writable
        ? { ...descriptor, value: capture }
        : { value: capture, writable: true, configurable: true }
    Object.defineProperty(node, 'onSerialize', captureDescriptor)
    const serialized = node.serialize()
    const reordered =
      produced !== NOT_CAPTURED &&
      !emittedValuesMatch(named, before, node.widgets ?? [], orderBefore)
    return {
      serialised: serialized,
      produced:
        reordered || rewrittenInPlace(produced, before)
          ? before
          : produced === NOT_CAPTURED
            ? undefined
            : produced,
      captured: produced !== NOT_CAPTURED,
    }
  } catch {
    return null
  } finally {
    if (descriptor) Object.defineProperty(node, 'onSerialize', descriptor)
    else Reflect.deleteProperty(node, 'onSerialize')
  }
}

/**
 * True when each serializing widget, in its final order, still owns the positional value core
 * wrote at its index. `orderBefore` also catches swaps of widgets holding equal values.
 */
export function emittedValuesMatch(
  named: Record<string, unknown>,
  positional: readonly unknown[] | null,
  widgets: readonly { name: string; serialize?: boolean }[],
  orderBefore?: readonly string[],
): boolean {
  const serializing = serializingNames(widgets)
  if (serializing.length !== Object.keys(named).length) return false
  if (orderBefore && serializing.some((name, i) => name !== orderBefore[i]))
    return false
  return serializing.every(
    (name, index) =>
      Object.hasOwn(named, name) &&
      (positional === null || sameEmittedValue(named[name], positional[index])),
  )
}

function serializingNames(
  widgets: readonly { name: string; serialize?: boolean }[],
): string[] {
  return widgets
    .filter((widget) => widget.serialize !== false)
    .map((widget) => widget.name)
}

function sameEmittedValue(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (typeof a !== 'object' || a === null) return false
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

function rewrittenInPlace(
  produced: unknown,
  before: unknown[] | null,
): boolean {
  if (!before || !Array.isArray(produced)) return false
  return (
    produced.length !== before.length ||
    before.some((value, index) => !Object.is(produced[index], value))
  )
}

function verdictOf(
  widgets: readonly IBaseWidget[] | undefined,
  serialized: { widgets_values?: unknown },
  producedValues: unknown,
  options: {
    serializeWidgets?: boolean
    replayed: boolean
    lastWriter: boolean
  },
): { verdict: FormVerdict; order: string[] | null } {
  const proof = proveWidgetForm(widgets, serialized, producedValues, {
    serializeWidgets: options.serializeWidgets,
    replayed: options.replayed,
    coreIsLastWriter: options.lastWriter,
  })
  return {
    verdict: proof.provable ? 'provable' : proof.refusal,
    order: proof.order,
  }
}

function proveNodeForm(
  node: LGraphNode,
  pristine: PristineSerialization,
): { verdict: FormVerdict; needsForm: boolean } {
  const capture = captureSerialization(node)
  if (!capture) return { verdict: HARNESS_VERDICT.threw, needsForm: false }
  const { verdict } = verdictOf(
    node.widgets,
    capture.serialised,
    capture.captured ? capture.produced : undefined,
    {
      serializeWidgets: node.serialize_widgets,
      replayed: !capture.captured && !!node.last_serialization,
      lastWriter: coreIsLastWriter(node, pristine),
    },
  )
  return { verdict, needsForm: needsFormButHasNone(capture.serialised) }
}

function proveFreshNode(
  graph: LGraph,
  type: string,
  createNode: (type: string) => LGraphNode | null,
  pristine: PristineSerialization,
): { verdict: FormVerdict; needsForm: boolean } {
  try {
    const node = createNode(type)
    if (!node) return { verdict: HARNESS_VERDICT.uncreatable, needsForm: false }
    node.pos = [1400, 100]
    try {
      graph.add(node)
      return proveNodeForm(node, pristine)
    } finally {
      if (graph._nodes.includes(node)) graph.remove(node, { force: true })
    }
  } catch {
    return { verdict: HARNESS_VERDICT.threw, needsForm: false }
  }
}

export function measureFormProof(
  graph: LGraph,
  packTypes: string[],
  createNode: (type: string) => LGraphNode | null,
  pristine: PristineSerialization,
): FormProof {
  const agreement: FormProof = { graph: {}, driven: {}, needsForm: [] }
  try {
    for (const node of graph._nodes.slice()) {
      const key = `${node.type}#${String(node.id)}`
      if (!graph._nodes.includes(node)) {
        agreement.graph[key] = HARNESS_VERDICT.removed
        continue
      }
      const { verdict, needsForm } = proveNodeForm(node, pristine)
      agreement.graph[key] = verdict
      if (needsForm) agreement.needsForm.push(key)
    }
    for (const type of packTypes) {
      const { verdict, needsForm } = proveFreshNode(
        graph,
        type,
        createNode,
        pristine,
      )
      agreement.driven[type] = verdict
      if (needsForm) agreement.needsForm.push(type)
    }
  } catch (e) {
    agreement.err = errMsg(e)
  }
  return agreement
}

const COMBO = (o: string[]): InputSpec => [o, {}]
const DEFS: Record<string, Partial<ComfyNodeDef>> = {
  CheckpointLoaderSimple: {
    input: { required: { ckpt_name: COMBO(['v1-5-pruned.ckpt']) } },
    output: ['MODEL', 'CLIP', 'VAE'],
    output_name: ['MODEL', 'CLIP', 'VAE'],
  },
  CLIPTextEncode: {
    input: {
      required: { text: ['STRING', { multiline: true }], clip: ['CLIP', {}] },
    },
    output: ['CONDITIONING'],
    output_name: ['CONDITIONING'],
  },
  EmptyLatentImage: {
    input: {
      required: {
        width: ['INT', { default: 512 }],
        height: ['INT', { default: 512 }],
        batch_size: ['INT', { default: 1 }],
      },
    },
    output: ['LATENT'],
    output_name: ['LATENT'],
  },
  KSampler: {
    input: {
      required: {
        model: ['MODEL', {}],
        seed: ['INT', { default: 0 }],
        steps: ['INT', { default: 20 }],
        cfg: ['FLOAT', { default: 8 }],
        sampler_name: COMBO(['euler', 'dpmpp_2m']),
        scheduler: COMBO(['normal', 'karras']),
        positive: ['CONDITIONING', {}],
        negative: ['CONDITIONING', {}],
        latent_image: ['LATENT', {}],
        denoise: ['FLOAT', { default: 1 }],
      },
    },
    output: ['LATENT'],
    output_name: ['LATENT'],
  },
  VAEDecode: {
    input: { required: { samples: ['LATENT', {}], vae: ['VAE', {}] } },
    output: ['IMAGE'],
    output_name: ['IMAGE'],
  },
  SaveImage: {
    input: {
      required: {
        images: ['IMAGE', {}],
        filename_prefix: ['STRING', { default: 'ComfyUI' }],
      },
    },
    output: [],
    output_name: [],
  },
}

type ShapeDef = Partial<ComfyNodeDef> & { python_module?: string }

const SHAPE_RELATIVE = 'scripts/registry-census/object_info.shape.json'

export function shapeDefsPath(): string {
  const override = process.env.MATRIX_OBJECT_INFO
  return override ? path.resolve(override) : path.resolve(SHAPE_RELATIVE)
}

export function loadShapeDefs(): Record<string, ShapeDef> {
  const file = shapeDefsPath()
  let parsed: unknown
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (e) {
    throw new Error(
      `object_info shape projection unreadable at ${file}: ${errMsg(e)}`,
      { cause: e },
    )
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`${file} is not an /object_info object`)
  }
  const defs = parsed as Record<string, ShapeDef>
  if (!Object.keys(defs).length) throw new Error(`${file} carries no classes`)
  return defs
}

interface PristineSerialization {
  serialize: unknown
  serializeFromStoreState: unknown
}

export function captureSerializationEntryPoints(
  base: typeof LGraphNode,
): PristineSerialization {
  return {
    serialize: base.prototype.serialize,
    serializeFromStoreState: base.prototype.serializeFromStoreState,
  }
}

interface SubgraphFormProbe {
  scenario: string
  verdict?: FormVerdict
  needsForm?: boolean
  coreIsLastWriter?: boolean
  widgets?: number
  ifAssumedFinal?: FormVerdict
  ifAssumedFinalAtHookSite?: FormVerdict
  wrongOrder?: string[] | null
  finalValues?: unknown
  err?: string
}

export interface RegistryFormCensus {
  source: string
  classes: number
  registered: number
  registerErrors: string[]
  histogram: Record<string, number>
  refusals: Record<string, FormVerdict>
  needsForm: string[]
  byModule: Record<string, [number, number]>
  digest: string
  subgraph: SubgraphFormProbe[]
  prototypePatched: { serialize: boolean; serializeFromStoreState: boolean }
  hookErrors: string[]
  err?: string
}

async function registerShapeDefs(
  defs: Record<string, ShapeDef>,
): Promise<{ registered: number; errors: string[] }> {
  const { useLitegraphService } = await import('@/services/litegraphService')
  const svc = useLitegraphService()
  const errors: string[] = []
  let registered = 0
  for (const [name, def] of Object.entries(defs)) {
    try {
      await svc.registerNodeDef(name, {
        name,
        display_name: name,
        category: def.category ?? 'census',
        python_module: def.python_module ?? 'nodes',
        description: '',
        output_is_list: def.output_is_list ?? [],
        output_node: def.output_node ?? false,
        ...def,
      })
      registered++
    } catch (e) {
      if (errors.length < 40) errors.push(`${name}:${errMsg(e)}`)
    }
  }
  return { registered, errors }
}

async function buildSubgraphHost(
  lg: { LGraph: typeof LGraph },
  createNode: (type: string) => LGraphNode | null,
): Promise<LGraphNode> {
  const graph = new lg.LGraph()
  const { useSubgraphService } = await import('@/services/subgraphService')
  graph.events.addEventListener('subgraph-created', (e) => {
    const { subgraph, data } = e.detail
    useSubgraphService().registerNewSubgraph(subgraph, data)
  })

  const inner = createNode('CLIPTextEncode')
  const source = createNode('PrimitiveString')
  if (!inner || !source) throw new Error('could not create the probe nodes')
  graph.add(inner)
  graph.add(source)
  const textSlot = inner.inputs.findIndex((input) => input.name === 'text')
  if (textSlot < 0) throw new Error('CLIPTextEncode has no text input slot')
  if (!source.connect(0, inner, textSlot))
    throw new Error('could not connect the promotable widget input')
  return graph.convertToSubgraph(new Set([inner])).node
}

async function probeSubgraphForm(
  lg: { LGraph: typeof LGraph; LGraphNode: typeof LGraphNode },
  createNode: (type: string) => LGraphNode | null,
  pristine: PristineSerialization,
  scenario: string,
  dress: (host: LGraphNode) => void,
): Promise<SubgraphFormProbe> {
  try {
    const host = await buildSubgraphHost(lg, createNode)
    dress(host)
    const capture = captureSerialization(host)
    if (!capture) return { scenario, err: 'host serialize threw' }
    const shared = {
      serializeWidgets: host.serialize_widgets,
      replayed: !capture.captured && !!host.last_serialization,
    }
    const produced = capture.captured ? capture.produced : undefined
    const actual = verdictOf(host.widgets, capture.serialised, produced, {
      ...shared,
      lastWriter: coreIsLastWriter(host, pristine),
    })
    const atReturn = verdictOf(host.widgets, capture.serialised, produced, {
      ...shared,
      lastWriter: true,
    })
    const atHook = verdictOf(
      host.widgets,
      { widgets_values: produced },
      produced,
      { ...shared, lastWriter: true },
    )
    return {
      scenario,
      verdict: actual.verdict,
      needsForm: needsFormButHasNone(capture.serialised),
      coreIsLastWriter: coreIsLastWriter(host, pristine),
      widgets: host.widgets?.length ?? 0,
      ifAssumedFinal: atReturn.verdict,
      ifAssumedFinalAtHookSite: atHook.verdict,
      wrongOrder: atHook.order,
      finalValues: capture.serialised.widgets_values,
    }
  } catch (e) {
    return { scenario, err: errMsg(e) }
  }
}

const SUBGRAPH_SCENARIOS: {
  scenario: string
  dress: (host: LGraphNode) => void
}[] = [
  { scenario: 'promoted-only', dress: () => {} },
  {
    scenario: 'plus-custom-widget',
    dress: (host) => {
      host.addCustomWidget({
        name: 'EXTRA',
        type: 'X.EXTRA',
        value: 1,
        options: {},
        y: 0,
        computeSize: () => [100, 20],
      })
    },
  },
]

function emptyCensus(source: string, classes: number): RegistryFormCensus {
  return {
    source,
    classes,
    registered: 0,
    registerErrors: [],
    histogram: {},
    refusals: {},
    needsForm: [],
    byModule: {},
    digest: '',
    subgraph: [],
    prototypePatched: { serialize: false, serializeFromStoreState: false },
    hookErrors: [],
  }
}

function recordVerdict(
  census: RegistryFormCensus,
  name: string,
  module: string,
  verdict: FormVerdict,
  needsForm: boolean,
): void {
  census.histogram[verdict] = (census.histogram[verdict] ?? 0) + 1
  if (verdict !== 'provable') census.refusals[name] = verdict
  if (needsForm) census.needsForm.push(name)
  const rollup = (census.byModule[module] ??= [0, 0])
  rollup[1]++
  if (verdict === 'provable') rollup[0]++
}

export async function censusRegistryForms(options: {
  lg: { LGraph: typeof LGraph; LGraphNode: typeof LGraphNode }
  createNode: (type: string) => LGraphNode | null
  seedRootGraph: (graph: LGraph) => void
  pristine: PristineSerialization
  drainHookErrors: () => string[]
}): Promise<RegistryFormCensus> {
  const { lg, createNode, seedRootGraph, pristine, drainHookErrors } = options
  let census = emptyCensus(shapeDefsPath(), 0)
  try {
    const defs = loadShapeDefs()
    census = emptyCensus(shapeDefsPath(), Object.keys(defs).length)
    drainHookErrors()
    const { registered, errors } = await registerShapeDefs(defs)
    census.registered = registered
    census.registerErrors = errors

    const graph = new lg.LGraph()
    seedRootGraph(graph)
    const verdicts: string[] = []
    for (const name of Object.keys(defs).sort()) {
      const { verdict, needsForm } = proveFreshNode(
        graph,
        name,
        createNode,
        pristine,
      )
      recordVerdict(
        census,
        name,
        defs[name].python_module ?? 'unknown',
        verdict,
        needsForm,
      )
      verdicts.push(`${name}=${verdict}`)
    }
    census.digest = crypto
      .createHash('sha256')
      .update(verdicts.join('\n'))
      .digest('hex')
    for (const { scenario, dress } of SUBGRAPH_SCENARIOS) {
      census.subgraph.push(
        await probeSubgraphForm(lg, createNode, pristine, scenario, dress),
      )
    }
    census.prototypePatched = {
      serialize: lg.LGraphNode.prototype.serialize !== pristine.serialize,
      serializeFromStoreState:
        lg.LGraphNode.prototype.serializeFromStoreState !==
        pristine.serializeFromStoreState,
    }
    census.hookErrors = [...new Set(drainHookErrors())].slice(0, 20)
  } catch (e) {
    census.err = errMsg(e)
  }
  return census
}

async function installGlobals() {
  const lg = await import('@/lib/litegraph/src/litegraph')
  const appMod = await import('@/scripts/app')
  const uiMod = await import('@/scripts/ui')
  const apiMod = await import('@/scripts/api')
  const widgetsMod = await import('@/scripts/widgets')
  const utilsMod = await import('@/scripts/utils')
  const domWidgetMod = await import('@/scripts/domWidget')
  lg.LiteGraph.alwaysRepeatWarnings = true
  lg.LiteGraph.vueNodesMode = process.env.MATRIX_VUE === '1'
  lg.LiteGraph.onDeprecationWarning = [
    (m: string) => {
      const st = new Error().stack ?? ''
      const frame = st
        .split('\n')
        .find((l) => l.includes('__ecs_matrix__/packs'))
      DEPR.push(m.slice(0, 30) + (frame ? ' @pack' : ' @core'))
    },
  ]
  const globals = {
    comfyAPI: {
      app: appMod,
      api: apiMod,
      ui: uiMod,
      widgets: widgetsMod,
      utils: utilsMod,
      domWidget: domWidgetMod,
    },
    app: appMod.app,
    api: apiMod.api,
    LiteGraph: lg.LiteGraph,
    LGraphNode: lg.LGraphNode,
    LGraph: lg.LGraph,
    LGraphCanvas: lg.LGraphCanvas,
    LLink: lg.LLink,
  }
  Object.assign(globalThis, globals)
  if (typeof window !== 'undefined') Object.assign(window, globals)
  return { lg, app: appMod.app }
}

type MatrixApp = Awaited<ReturnType<typeof installGlobals>>['app']
type Op = (
  name: string,
  fn: () => unknown,
  dispatching?: boolean,
  measured?: LGraph,
) => Promise<void>

const LIFECYCLE_HOOK_TIMEOUT_MS = 10_000

function settleWithin<T>(work: Promise<T>, method: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          new Error(
            `${method} did not settle within ${LIFECYCLE_HOOK_TIMEOUT_MS} ms`,
          ),
        ),
      LIFECYCLE_HOOK_TIMEOUT_MS,
    )
  })
  return Promise.race([work, expiry]).finally(() => clearTimeout(timer))
}

async function createLifecycle(app: MatrixApp, GraphClass: new () => LGraph) {
  const { useExtensionService } =
    await import('@/platform/extensions/services/extensionService')
  const service = useExtensionService()
  const invokeAsync = service.invokeExtensionsAsync as (
    method: string,
    ...args: unknown[]
  ) => Promise<unknown>
  const invoke = (method: string, ...args: unknown[]) =>
    settleWithin(invokeAsync(method, ...args), method)
  const createRootGraph: unknown = Reflect.get(app, 'createRootGraph')
  const perWorkflowRoots = typeof createRootGraph === 'function'
  const record: Record<string, string> = {}
  return {
    service,
    invoke,
    perWorkflowRoots,
    record,
    newRootGraph: (): LGraph =>
      typeof createRootGraph === 'function'
        ? Reflect.apply(createRootGraph, app, [])
        : new GraphClass(),
    configureArgs: (target: LGraph): unknown[] =>
      perWorkflowRoots ? [{ graph: target, workflow: null }] : [],
    async run(method: string, ...args: unknown[]) {
      try {
        await invoke(method, ...args)
        record[method] = 'OK'
      } catch (e) {
        record[method] = errMsg(e)
      }
    },
  }
}

type Lifecycle = Awaited<ReturnType<typeof createLifecycle>>

function defaultGraphData() {
  return fromAny<Parameters<LGraph['configure']>[0], unknown>(
    structuredClone(defaultWorkflow),
  )
}

async function loadWithHooks(
  lifecycle: Lifecycle,
  op: Op,
  target: LGraph,
  phase: string,
) {
  const { invoke, configureArgs, service } = lifecycle
  await op(`${phase}:beforeLoadGraph`, () => invoke('beforeLoadGraph'))
  const data = defaultGraphData()
  await op(`${phase}:beforeConfigureGraph`, () =>
    invoke('beforeConfigureGraph', data, [], ...configureArgs(target)),
  )
  await op(phase, () => target.configure(data))
  await op(`${phase}:loadedGraphNode`, () => {
    for (const node of target._nodes)
      service.invokeExtensions('loadedGraphNode', node)
  })
  await op(`${phase}:afterConfigureGraph`, () =>
    invoke('afterConfigureGraph', [], ...configureArgs(target)),
  )
  await op(`${phase}:afterLoadGraph`, () => invoke('afterLoadGraph'))
}

type SnapshotRead = { ok: true; text: string } | { ok: false; text: string }

async function snapshotLoad(app: MatrixApp, target: LGraph) {
  const capture = async (read: () => unknown): Promise<SnapshotRead> => {
    try {
      return { ok: true, text: S(await read()) }
    } catch (e) {
      return { ok: false, text: 'THREW ' + errMsg(e) }
    }
  }
  return {
    serialised: await capture(() => ({ ...target.serialize(), id: undefined })),
    prompt: await capture(async () => (await app.graphToPrompt(target)).output),
  }
}

type LoadSnapshot = Awaited<ReturnType<typeof snapshotLoad>>

function readsMatch(first: SnapshotRead, second: SnapshotRead) {
  return first.ok && second.ok && first.text === second.text
}

function compareLoads(first: LoadSnapshot, second: LoadSnapshot) {
  const serializationMatches = readsMatch(first.serialised, second.serialised)
  const promptMatches = readsMatch(first.prompt, second.prompt)
  return {
    serialisationMatches: serializationMatches,
    promptMatches,
    ...(serializationMatches
      ? {}
      : {
          firstSerialised: first.serialised.text,
          secondSerialised: second.serialised.text,
        }),
    ...(promptMatches
      ? {}
      : { firstPrompt: first.prompt.text, secondPrompt: second.prompt.text }),
  }
}

async function loadSecondWorkflow(
  lifecycle: Lifecycle,
  op: Op,
  app: MatrixApp,
  firstRoot: LGraph,
  firstLoad: LoadSnapshot,
  createNode: (type: string) => LGraphNode | null,
) {
  const secondRoot = lifecycle.perWorkflowRoots
    ? lifecycle.newRootGraph()
    : firstRoot
  const opOnSecondRoot: Op = (name, fn) => op(name, fn, true, secondRoot)
  Reflect.set(app, 'rootGraphInternal', secondRoot)
  await loadWithHooks(lifecycle, opOnSecondRoot, secondRoot, 'secondRoot')
  const secondLoad = await snapshotLoad(app, secondRoot)
  await opOnSecondRoot('secondRoot:addRemove', () => {
    const node = createNode('EmptyLatentImage')
    if (!node) return
    secondRoot.add(node)
    secondRoot.remove(node)
  })
  if (lifecycle.perWorkflowRoots) {
    await op('switchBack:beforeLoadGraph', () =>
      lifecycle.invoke('beforeLoadGraph'),
    )
    Reflect.set(app, 'rootGraphInternal', firstRoot)
    await op('switchBack:afterLoadGraph', () =>
      lifecycle.invoke('afterLoadGraph'),
    )
  }
  return compareLoads(firstLoad, secondLoad)
}

interface FormRow {
  t: string
  v: string
  o: number
  k: number
  w: number
  a: number | string
  src: string
}

type FormProducer = typeof WidgetValuesForm

function positionalShape(positional: unknown): number | string {
  if (Array.isArray(positional)) return positional.length
  return positional == null ? 'absent' : 'dict'
}

function sameOrder(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, i) => name === b[i])
}

function agreementVerdict(a: number | string, serializable: number): string {
  if (a === 'dict') return 'emitAgree:dictValues'
  if (a === 'absent') return 'emitAgree:noPositional'
  return a === serializable ? 'emitAgree' : 'emitAgree:positionalSkew'
}

function declineVerdict(reason: string): string {
  return `decline:${reason}`
}

function emittedFormVerdict(
  order: readonly string[],
  keyOrder: string[],
  a: number | string,
  serializable: number,
): string {
  const canonicalOrder = Object.keys(
    Object.fromEntries(order.map((n) => [n, true])),
  )
  if (!sameOrder(keyOrder, canonicalOrder)) return 'emitDisagree:keyOrder'
  return agreementVerdict(a, serializable)
}

function classifyFormNode(
  node: LGraphNode,
  sn: ISerialisedNode | undefined,
  producer: FormProducer,
  src: string,
): FormRow {
  const live = node.widgets ?? []
  const positional: unknown = sn?.widgets_values
  const a = positionalShape(positional)
  const at = (v: string, o = 0, k = 0): FormRow => ({
    t: node.type,
    v,
    o,
    k,
    w: live.length,
    a,
    src,
  })

  if (!sn) return at('noSerialisedNode')
  const named = sn.widgets_values_named
  if (named == null || typeof named !== 'object')
    return at(positional == null ? 'absent' : 'noNamed')
  if (node.isVirtualNode) return at('decline:virtual_node')

  const values = producer.valueWidgetsOnly(node, named)
  const keyOrder = Object.keys(values)
  const verdict = producer.classifyWidgetValuesForm(node, values, sn)
  if (!verdict.declared)
    return at(declineVerdict(verdict.reason), 0, keyOrder.length)

  const { order } = verdict.form
  const serializable = live.filter((w) => w.serialize !== false).length
  return at(
    emittedFormVerdict(order, keyOrder, a, serializable),
    order.length,
    keyOrder.length,
  )
}

function measureFormAgreement(
  nodes: LGraphNode[],
  byId: Map<string, ISerialisedNode>,
  producer: FormProducer,
  src: string,
): FormRow[] {
  return nodes.map((node) =>
    classifyFormNode(node, byId.get(String(node.id)), producer, src),
  )
}

function recordFormAgreement(
  row: Record<string, unknown>,
  nodes: LGraphNode[],
  serialized: { nodes: ISerialisedNode[] },
  producer: FormProducer,
  driven: FormRow[],
  measurementErrors: string[],
): void {
  try {
    const byId = new Map<string, ISerialisedNode>()
    for (const sn of serialized.nodes) byId.set(String(sn.id), sn)
    const formNodes = [
      ...measureFormAgreement(nodes, byId, producer, 'battery'),
      ...driven,
    ]
    row.formNodes = formNodes
    const counts: Record<string, number> = {}
    for (const r of formNodes) counts[r.v] = (counts[r.v] ?? 0) + 1
    row.formAgreement = measurementErrors.length
      ? { ...counts, harnessError: measurementErrors.join(' | ') }
      : counts
  } catch (e) {
    row.formAgreement = {
      harnessError: [...measurementErrors, errMsg(e)].join(' | '),
    }
    row.formNodes = driven
  }
}

function signature(graph: LGraph, store: WidgetValueStore | undefined) {
  const extensionNodes: ExtensionNode[] = graph._nodes
  const nodes = [...extensionNodes]
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((n) => {
      let r: number | string = UNMEASURED
      let st = UNMEASURED
      if (store) {
        try {
          const states = store.getNodeWidgets(graph.rootGraph.id, n.id)
          const liveNames = new Set((n.widgets ?? []).map((w) => w.name))
          r = states.filter((s) => liveNames.has(s.name)).length
          st = states.map((s) => `${s.name}=${s.type}`).join(',')
        } catch {
          r = 'err'
          st = 'err'
        }
      }
      return {
        id: n.id,
        type: n.type,
        mode: n.mode,
        collapsed: !!n.flags?.collapsed,
        widgets: n.widgets?.length ?? 0,
        wn: (n.widgets ?? []).map((w) => `${w.name}=${w.type}`).join(','),
        r,
        st,
        in: (n.inputs ?? []).map((_, i: number) => {
          try {
            return n.isInputConnected(i) ? 1 : 0
          } catch {
            return 'e'
          }
        }),
        out: (n.outputs ?? []).map((_, i: number) => {
          try {
            return n.isOutputConnected(i) ? 1 : 0
          } catch {
            return 'e'
          }
        }),
      }
    })
  return S({ n: graph._nodes.length, l: graph.links.size, nodes })
}

export async function runPack(
  pack: string,
  loaders: Partial<Record<string, () => Promise<unknown>>>,
  entries: string[],
  safe: string,
) {
  const dir = process.env.MATRIX_OUT ?? '/tmp/matrix'
  fs.mkdirSync(dir, { recursive: true })
  const rowPath = `${dir}/${safe}.json`
  fs.writeFileSync(rowPath, JSON.stringify({ pack, safe, incomplete: true }))
  const hookErrors: string[] = []
  const hookErrorMethods = new Set<string>()
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const text = args.map(argText).join(' ').replace(/\s+/g, ' ')
    if (!text.includes('Error calling extension')) return
    hookErrors.push(text.slice(0, 200))
    hookErrorMethods.add(/ method '([^']+)'/.exec(text)?.[1] ?? 'unattributed')
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  const pinia = createTestingPinia({ stubActions: false })
  setActivePinia(pinia)

  const row: Record<string, unknown> = { pack, safe }
  const ops: Record<string, OpRecord> = {}
  let storeReadErrors = 0
  const { lg, app } = await installGlobals()
  const { LGraph, LiteGraph } = lg
  const pristine = captureSerializationEntryPoints(lg.LGraphNode)

  const typesBefore = new Set(Object.keys(LiteGraph.registered_node_types))
  const load: Record<string, string> = {}
  for (const key of entries) {
    const fn = loaders[key]
    if (!fn) {
      load[key] = 'NO-GLOB'
      continue
    }
    try {
      await fn()
      load[key] = 'OK'
    } catch (e) {
      load[key] = errMsg(e)
    }
  }
  row.load = load
  row.loadedOk = Object.values(load).filter((v) => v === 'OK').length

  const lifecycle = await createLifecycle(app, LGraph)
  const graph = lifecycle.newRootGraph()
  Reflect.set(app, 'rootGraphInternal', graph)
  row.perWorkflowRoots = lifecycle.perWorkflowRoots

  await lifecycle.run('init')

  const { useLitegraphService } = await import('@/services/litegraphService')
  const svc = useLitegraphService()
  const regErrs: string[] = []
  const batteryDefs = Object.entries(DEFS).map(([name, d]) => ({
    name,
    display_name: name,
    category: 't',
    python_module: 'nodes',
    description: '',
    output_is_list: [],
    output_node: name === 'SaveImage',
    ...d,
  }))
  const defsByName: Record<string, (typeof batteryDefs)[number]> =
    Object.fromEntries(batteryDefs.map((d) => [d.name, d]))
  await lifecycle.run('addCustomNodeDefs', defsByName)
  const effectiveBatteryDefs = batteryDefs.map((d) => defsByName[d.name] ?? d)
  for (const nodeDef of effectiveBatteryDefs) {
    try {
      await svc.registerNodeDef(nodeDef.name, nodeDef)
    } catch (e) {
      regErrs.push(`${nodeDef.name}:${errMsg(e)}`)
    }
  }
  const { useNodeDefStore } = await import('@/stores/nodeDefStore')
  useNodeDefStore().updateNodeDefs(effectiveBatteryDefs)
  row.registerNodeDef = regErrs.join('|') || 'OK'

  try {
    await lifecycle.service.invokeExtensionsAsync('registerCustomNodes')
    row.registerCustomNodes = 'OK'
  } catch (e) {
    row.registerCustomNodes = errMsg(e)
  }
  const newTypes = Object.keys(LiteGraph.registered_node_types)
    .filter((t) => !typesBefore.has(t) && !(t in DEFS))
    .sort()
  row.newTypes = newTypes
  try {
    const { useExtensionStore } =
      await import('@/platform/extensions/stores/extensionStore')
    const st = useExtensionStore()
    row.extTotal = st.extensions.length
    row.extEnabled = st.enabledExtensions.length
    row.typesTotal = Object.keys(LiteGraph.registered_node_types).length
  } catch (e) {
    row.extTotal = errMsg(e)
  }

  await lifecycle.run('setup')

  const byType = (t: string) => graph._nodes.find((n) => n.type === t)

  let wvStore: WidgetValueStore | undefined
  try {
    const { useWidgetValueStore } = await import('@/stores/widgetValueStore')
    wvStore = useWidgetValueStore()
  } catch {
    wvStore = undefined
  }
  row.storeMeasured = !!wvStore

  const formProducer =
    await import('@/workbench/extensions/agent/crdt/widgetValuesForm')

  const canvas: LGraphCanvas = Object.assign(
    Object.create(lg.LGraphCanvas.prototype) as LGraphCanvas,
    { graph_mouse: [0, 0] as Point, graph },
  )
  const pointerEvent: CanvasPointerEvent = Object.assign(
    new PointerEvent('pointerdown'),
    {
      canvasX: 0,
      canvasY: 0,
      deltaX: 0,
      deltaY: 0,
      safeOffsetX: 0,
      safeOffsetY: 0,
    },
  )

  const editWidgetValue = (
    node: LGraphNode | undefined,
    name: string,
    value: number | string,
  ) => {
    const widget = node?.widgets?.find((w) => w.name === name)
    if (!node || !widget) {
      NOTE = 'no target widget'
      DISPATCHED = false
      return
    }
    if (widget instanceof lg.BaseWidget) {
      widget.setValue(value, { e: pointerEvent, node, canvas })
      return
    }
    widget.value = value
    NOTE = 'plain-object widget: assigned, setValue unavailable'
    DISPATCHED = false
  }

  const mangled = new WeakMap<LGraphNode, Set<string>>()
  function markMangled(node: LGraphNode, widgetName: string) {
    mangled.set(node, (mangled.get(node) ?? new Set()).add(widgetName))
  }
  function isMangled(node: LGraphNode | null | undefined, widgetName: string) {
    return !!node && !!mangled.get(node)?.has(widgetName)
  }

  async function op(
    name: string,
    fn: () => unknown,
    dispatching = true,
    measured: LGraph = graph,
  ) {
    DEPR = []
    NOTE = ''
    DISPATCHED = dispatching
    let err = ''
    try {
      await fn()
    } catch (e) {
      err = errMsg(e)
    }
    let sig: string
    try {
      sig = signature(measured, wvStore)
    } catch (e) {
      sig = 'SIGFAIL ' + errMsg(e)
    }
    let desync = ''
    try {
      const d = JSON.parse(sig) as { nodes?: SigNode[] }
      storeReadErrors += (d.nodes ?? []).filter((n) => n.r === 'err').length
      const bad = (d.nodes ?? []).filter((n) => {
        if (n.r === 'err') return true
        if (typeof n.r !== 'number') return false
        const rows = (csv: unknown) =>
          String(csv ?? '')
            .split(',')
            .filter(
              (e) =>
                e && !isMangled(measured.getNodeById(n.id), e.split('=')[0]),
            )
        const live = rows(n.wn).sort()
        const stored = rows(n.st).sort()
        const liveNames = new Set(live.map((e) => e.split('=')[0]))
        const backed = stored.filter((e) => liveNames.has(e.split('=')[0]))
        return (
          backed.length !== live.length || stored.join(',') !== live.join(',')
        )
      })
      if (bad.length)
        desync = bad
          .map((n) => `${n.type}#${n.id}(w${n.widgets}/r${n.r})`)
          .join(';')
    } catch {
      desync = ''
    }
    ops[name] = {
      err,
      sig,
      depr: [...new Set(DEPR)].sort().join('|'),
      desync,
      dispatching: DISPATCHED,
      note: NOTE,
    }
  }

  await loadWithHooks(lifecycle, op, graph, 'load')
  const firstRootLoad = await snapshotLoad(app, graph)
  const kAfterLoad = byType('KSampler')
  row.selfCheck =
    graph._nodes.length >= 6 && (kAfterLoad?.widgets?.length ?? 0) >= 6
      ? 'OK'
      : `default workflow degraded: nodes=${graph._nodes.length}` +
        ` kSamplerWidgets=${kAfterLoad?.widgets?.length ?? 0}`
  await op('editWidget', () => {
    editWidgetValue(byType('KSampler'), 'seed', 123456)
  })
  await op('editText', () => {
    editWidgetValue(byType('CLIPTextEncode'), 'text', 'a cat wearing a hat')
  })
  await op(
    'mute',
    () => {
      const n = byType('SaveImage')
      if (n) n.mode = 2
    },
    false,
  )
  await op(
    'bypass',
    () => {
      const n = byType('VAEDecode')
      if (n) n.mode = 4
    },
    false,
  )
  await op('collapse', () => {
    byType('EmptyLatentImage')?.collapse()
  })
  await op('move', () => {
    const n = byType('KSampler')
    if (n) n.setPos(n.pos[0] + 40, n.pos[1] + 25)
  })
  await op('resize', () => {
    const n = byType('CLIPTextEncode')
    if (n) n.setSize([n.size[0], n.size[1] + 60])
  })
  await op('disconnect', () => {
    byType('KSampler')?.disconnectInput(0)
  })
  await op('reconnect', () => {
    const k = byType('KSampler')
    const ck = byType('CheckpointLoaderSimple')
    if (k && ck) ck.connect(0, k, 0)
  })
  await op(
    'wSplice',
    () => {
      const k = byType('KSampler')
      const removed = k?.widgets?.splice(0, 1)[0]
      if (k && removed) markMangled(k, removed.name)
    },
    false,
  )
  await op(
    'wReorder',
    () => {
      const k = byType('KSampler')
      const w = k?.widgets
      if (k && w && w.length > 1) {
        const moved = w.splice(w.length - 1, 1)[0]
        w.splice(0, 0, moved)
        markMangled(k, moved.name)
      }
    },
    false,
  )
  await op(
    'wConvert',
    () => {
      const k = byType('KSampler')
      const w: ConvertibleWidget | undefined = k?.widgets?.find(
        (x) => x.name === 'steps',
      )
      if (k && w) {
        w.origType = w.type
        w.origComputeSize = w.computeSize
        w.computeSize = () => [0, -4]
        w.type = 'converted-widget'
        markMangled(k, w.name)
      }
    },
    false,
  )
  await op(
    'wPushPojo',
    () => {
      const k = byType('KSampler')
      k?.widgets?.push({
        name: 'XPOJO',
        type: 'X.CUSTOM',
        value: 1,
        options: {},
        y: 0,
        computeSize: () => [100, 20],
      })
      if (k) markMangled(k, 'XPOJO')
    },
    false,
  )
  await op('wPushForeignClass', () => {
    class ForeignWidget {
      [symbol: symbol]: boolean
      name = 'XFOREIGN'
      type = 'X.FOREIGN'
      value = 1
      options = {}
      y = 0

      draw() {
        return 'draw'
      }

      mouse() {
        return true
      }

      computeSize() {
        return [101, 21] as [number, number]
      }
    }

    const k = byType('KSampler')
    if (!k) return
    const foreignWidget = new ForeignWidget()
    const expectedWidget = new ForeignWidget()
    const widgetMethods = ['draw', 'mouse', 'computeSize'] as const
    k.addCustomWidget(foreignWidget)
    markMangled(k, 'XFOREIGN')

    const widget = k.widgets?.find((item) => item.name === 'XFOREIGN')
    const prototypeMethods = widgetMethods.filter(
      (method) => widget?.[method] !== expectedWidget[method],
    )
    if (prototypeMethods.length)
      throw new Error(
        `foreign widget prototype methods lost: ${prototypeMethods.join(',')}`,
      )
  })
  await op('addNode', () => {
    const n = LiteGraph.createNode('EmptyLatentImage')
    if (n) {
      n.pos = [900, 900]
      graph.add(n)
    }
  })
  await op('deleteNode', () => {
    const extra = [...graph._nodes]
      .reverse()
      .find((n) => n.type === 'EmptyLatentImage')
    if (extra) graph.remove(extra)
  })
  await op('addReroute', () => {
    const link = [...graph.links.values()].at(0)
    if (link) graph.createReroute([500, 500], link)
  })

  const driven: Record<string, string> = {}
  const formDriven: FormRow[] = []
  const formMeasurementErrors: string[] = []
  const selectedTypes = newTypes.slice(0, MAX_DRIVEN_TYPES_PER_PACK)
  row.driveTypesOmitted = newTypes.length - selectedTypes.length
  for (const t of selectedTypes) {
    DEPR = []
    try {
      const n = LiteGraph.createNode(t)
      if (!n) {
        driven[t] = 'createNode null'
        formDriven.push({
          t,
          v: 'noSerialisedNode',
          o: 0,
          k: 0,
          w: 0,
          a: 'absent',
          src: 'driven',
        })
        continue
      }
      n.pos = [1200, 100]
      graph.add(n)
      const extensionNode: ExtensionNode = n
      const [inputCount, outputCount, widgetCount] = [
        extensionNode.inputs,
        extensionNode.outputs,
        extensionNode.widgets,
      ].map((slots) => slots?.length ?? 0)
      const parts = [
        `in=${inputCount}`,
        `out=${outputCount}`,
        `w=${widgetCount}`,
      ]
      if (inputCount) {
        const ck = byType('CheckpointLoaderSimple')
        try {
          const r = ck?.connect(0, n, 0)
          parts.push(`conn=${r ? 'ok' : 'null'}`)
          parts.push(`in0type=${n.inputs[0]?.type}`)
          if (r) n.disconnectInput(0)
        } catch (e) {
          parts.push(`conn=THREW ${errMsg(e).slice(0, 40)}`)
        }
      }
      const sn = n.serialize()
      try {
        formDriven.push(
          ...measureFormAgreement(
            [n],
            new Map([[String(n.id), sn]]),
            formProducer,
            'driven',
          ),
        )
      } catch (e) {
        const message = errMsg(e)
        parts.push(`form=THREW ${message.slice(0, 40)}`)
        formMeasurementErrors.push(`${t}: ${message}`)
      }
      graph.remove(n)
      if (DEPR.length)
        parts.push(`depr=${[...new Set(DEPR)].join(';').slice(0, 60)}`)
      driven[t] = parts.join(' ')
    } catch (e) {
      driven[t] = 'THREW ' + errMsg(e)
    }
  }
  row.driveTypes = driven

  let serialized: ISerialisedGraph | undefined
  await op('serialize', () => {
    serialized = graph.serialize()
    row.serialized = S(serialized)
    recordFormAgreement(
      row,
      graph._nodes,
      serialized,
      formProducer,
      formDriven,
      formMeasurementErrors,
    )
  })
  row.formAgreement ??= {
    harnessError: 'serialize threw before the form could be measured',
  }
  await op('reload', () => {
    if (!serialized) throw new Error('serialize threw before reload')
    row.reloadedSerialized = reloadGraph(
      serialized,
      (nodeId, widgetName) =>
        isMangled(graph.getNodeById(toNodeId(nodeId)), widgetName),
      pinia,
      LGraph,
    )
  })
  await op('graphToPrompt', async () => {
    const p = await app.graphToPrompt(graph)
    const output: unknown = p.output
    row.prompt = S(output ?? {})
  })

  row.secondRoot = await loadSecondWorkflow(
    lifecycle,
    op,
    app,
    graph,
    firstRootLoad,
    (type) => LiteGraph.createNode(type),
  )
  row.lifecycle = lifecycle.record

  row.ops = ops
  row.storeReadErrors = storeReadErrors
  row.hookErrors = [...new Set(hookErrors)].slice(0, 20)
  row.hookErrorMethods = [...hookErrorMethods].sort()
  row.vueNodesMode = LiteGraph.vueNodesMode

  row.formProof = measureFormProof(
    graph,
    selectedTypes,
    (t) => LiteGraph.createNode(t),
    pristine,
  )
  fs.writeFileSync(rowPath, JSON.stringify(row))
  if (process.env.MATRIX_REGISTRY_FORMS === '1') {
    row.registryForms = await censusRegistryForms({
      lg,
      createNode: (t) => LiteGraph.createNode(t),
      seedRootGraph: (g) => Reflect.set(app, 'rootGraphInternal', g),
      pristine,
      drainHookErrors: () => hookErrors.splice(0, hookErrors.length),
    })
  }

  fs.writeFileSync(rowPath, JSON.stringify(row))
}

export async function runRegistryCensus(outPath: string): Promise<void> {
  const hookErrors: string[] = []
  vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
    const text = args.map(argText).join(' ').replace(/\s+/g, ' ')
    if (text.includes('Error calling extension'))
      hookErrors.push(text.slice(0, 200))
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'info').mockImplementation(() => {})
  setActivePinia(createTestingPinia({ stubActions: false }))

  const { lg, app } = await installGlobals()
  const pristine = captureSerializationEntryPoints(lg.LGraphNode)
  const census = await censusRegistryForms({
    lg,
    createNode: (t) => lg.LiteGraph.createNode(t),
    seedRootGraph: (g) => Reflect.set(app, 'rootGraphInternal', g),
    pristine,
    drainHookErrors: () => hookErrors.splice(0, hookErrors.length),
  })
  fs.mkdirSync(path.dirname(outPath), { recursive: true })
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      { pack: BASELINE_PACK, safe: BASELINE_PACK, registryForms: census },
      null,
      1,
    ),
  )
}

export const BASELINE_PACK = '_registry-baseline'
