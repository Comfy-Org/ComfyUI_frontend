import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import type { ExtApiHost, HostDocumentBackend } from './host'
import { activateBenCorpusHardeningHybrid } from './simulacra/hybrid/benCorpusHardeningHybrid'
import {
  activateCloudChromeHybrid,
  activateDynamicPromptsHybrid,
  activateEditAttentionHybrid,
  activateGroupOptionsHybrid,
  activateImageCompositorHybrid,
  activateNodeTemplatesHybrid,
  activatePreviewAnyHybrid,
  activateSaveImageTemplatesHybrid,
  AttentionDeltaSetting,
  createWebcamCaptureHybrid,
  NodeTemplatesStorage,
  PreviewTextComponent,
  SrAliasComponent
} from './simulacra/hybrid/coreExtensionsHybrid'
import { activateSmartSwitchHybrid } from './simulacra/hybrid/smartSwitchHybrid'
import {
  activateVideoExportHybrid,
  VideoExportEnabled,
  VideoExportPreset,
  VideoExportSpec
} from './simulacra/hybrid/videoExportHybrid'
import { createExtensionRuntime } from './runtime'
import { isSavableJsonValue, t, toFrozenSavable } from './schema'
import { defineComponent } from './tokens'
import { fakeSlotRecords } from './__tests__/testing'
import { nodeIn, widgetValueIn } from './simulacra/readerNodes'
import { STABLE } from './types'
import type {
  CommitEvent,
  CommitSource,
  DocumentInfo,
  DocumentUid,
  GraphOp,
  GraphScopeId,
  GroupId,
  GroupRecord,
  JsonValue,
  LinkId,
  LinkRecord,
  NodeDefInfo,
  NodeExecutedEvent,
  NodeExecutingEvent,
  NodeId,
  NodeRecord,
  PackId,
  WidgetId
} from './types'
import { activateSimulacrum } from '@/platform/extApi/simulacra/activate'

interface MutableNode {
  id: NodeId
  graphId: GraphScopeId
  type: string
  title: string
  mode: 'always' | 'never' | 'bypass'
  collapsed: boolean
  pinned: boolean
  color: string | undefined
  bgColor: string | undefined
  position: { x: number; y: number }
  size: { width: number; height: number }
  inputs: { name: string; type: string; isConnected: boolean }[]
  outputs: { name: string; type: string; isConnected: boolean }[]
  widgets: { name: string; type: string; value: JsonValue }[]
}

function createHybridTestHost() {
  const docUid = 'doc:hybrid' as DocumentUid
  const rootGraphId = 'graph:root' as GraphScopeId
  let nextNodeSeq = 100
  let undoSteps = 0
  const coalesceKeys: (string | undefined)[] = []

  const commitListeners = new Set<(event: CommitEvent) => void>()
  const executingListeners = new Set<(event: NodeExecutingEvent) => void>()
  const executedListeners = new Set<(event: NodeExecutedEvent) => void>()
  const settingsMap = new Map<string, JsonValue>()
  const storageFiles = new Map<string, string>()
  const persistedComponents = new Map<string, JsonValue>()
  const legacyFields = new Map<string, Record<string, unknown>>()
  const failures: { packId: PackId; area: string; error: unknown }[] = []
  const deprecations: { packId: PackId; feature: string; detail: string }[] = []
  const notifications: { severity?: string; summary: string }[] = []

  const defs = new Map<string, NodeDefInfo>([
    [
      'SmartSwitch',
      {
        type: 'SmartSwitch',
        title: 'Smart Switch',
        category: 'routing',
        description: 'Dynamic input switch',
        isOutputNode: false,
        inputs: [{ name: 'input_1', type: '*', options: {} }],
        outputs: [{ name: 'out', type: '*' }]
      }
    ],
    [
      'VideoExport',
      {
        type: 'VideoExport',
        title: 'Video Export',
        category: 'video',
        description: 'Encode video',
        isOutputNode: true,
        inputs: [{ name: 'images', type: 'IMAGE', options: {} }],
        outputs: [{ name: 'VHS_VIDEO_STREAM', type: 'VHS_VIDEO_STREAM' }]
      }
    ],
    [
      'ResolutionPad',
      {
        type: 'ResolutionPad',
        title: 'Resolution Pad',
        category: 'layout',
        description: 'Snap resolution',
        isOutputNode: false,
        inputs: [],
        outputs: []
      }
    ],
    [
      'SaveImage',
      {
        type: 'SaveImage',
        title: 'Save Image',
        category: 'image',
        description: 'Save output',
        isOutputNode: true,
        inputs: [{ name: 'images', type: 'IMAGE', options: {} }],
        outputs: []
      }
    ],
    [
      'KSampler',
      {
        type: 'KSampler',
        title: 'KSampler',
        category: 'sampling',
        description: 'Sampler',
        isOutputNode: false,
        inputs: [{ name: 'model', type: 'MODEL', options: {} }],
        outputs: [{ name: 'LATENT', type: 'LATENT' }]
      }
    ],
    [
      'LoraLoader',
      {
        type: 'LoraLoader',
        title: 'Load LoRA',
        category: 'loaders',
        description: 'LoRA',
        isOutputNode: false,
        inputs: [],
        outputs: [{ name: 'MODEL', type: 'MODEL' }]
      }
    ]
  ])

  const nodes = new Map<NodeId, MutableNode>([
    [
      'n:switch' as NodeId,
      {
        id: 'n:switch' as NodeId,
        graphId: rootGraphId,
        type: 'SmartSwitch',
        title: 'Switch',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 0, y: 0 },
        size: { width: 200, height: 100 },
        inputs: [{ name: 'input_1', type: '*', isConnected: true }],
        outputs: [{ name: 'out', type: '*', isConnected: false }],
        widgets: []
      }
    ],
    [
      'n:video' as NodeId,
      {
        id: 'n:video' as NodeId,
        graphId: rootGraphId,
        type: 'VideoExport',
        title: 'Video Export',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 250, y: 0 },
        size: { width: 260, height: 160 },
        inputs: [{ name: 'images', type: 'IMAGE', isConnected: false }],
        outputs: [
          {
            name: 'VHS_VIDEO_STREAM',
            type: 'VHS_VIDEO_STREAM',
            isConnected: false
          }
        ],
        widgets: [
          { name: 'format', type: 'combo', value: 'mp4' },
          { name: 'crf', type: 'number', value: 19 },
          { name: 'loop_count', type: 'number', value: 0 }
        ]
      }
    ],
    [
      'n:res' as NodeId,
      {
        id: 'n:res' as NodeId,
        graphId: rootGraphId,
        type: 'ResolutionPad',
        title: 'Resolution',
        mode: 'bypass',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 0, y: 200 },
        size: { width: 200, height: 120 },
        inputs: [],
        outputs: [],
        widgets: [{ name: 'width', type: 'number', value: 512 }]
      }
    ],
    [
      'n:save' as NodeId,
      {
        id: 'n:save' as NodeId,
        graphId: rootGraphId,
        type: 'SaveImage',
        title: 'Save',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 400, y: 200 },
        size: { width: 220, height: 120 },
        inputs: [{ name: 'images', type: 'IMAGE', isConnected: false }],
        outputs: [],
        widgets: [
          { name: 'filename_prefix', type: 'text', value: 'out_%res.width%' }
        ]
      }
    ],
    [
      'n:comp' as NodeId,
      {
        id: 'n:comp' as NodeId,
        graphId: rootGraphId,
        type: 'ImageCompositor',
        title: 'Compositor',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 600, y: 200 },
        size: { width: 300, height: 300 },
        inputs: [],
        outputs: [],
        widgets: [{ name: 'compositor_state', type: 'text', value: 'stale' }]
      }
    ],
    [
      'n:preview' as NodeId,
      {
        id: 'n:preview' as NodeId,
        graphId: rootGraphId,
        type: 'PreviewAny',
        title: 'Preview',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 800, y: 200 },
        size: { width: 240, height: 140 },
        inputs: [],
        outputs: [],
        widgets: []
      }
    ],
    [
      'n:webcam' as NodeId,
      {
        id: 'n:webcam' as NodeId,
        graphId: rootGraphId,
        type: 'WebcamCapture',
        title: 'Webcam',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 0, y: 400 },
        size: { width: 240, height: 140 },
        inputs: [],
        outputs: [],
        widgets: [{ name: 'image', type: 'text', value: '' }]
      }
    ],
    [
      'n:set' as NodeId,
      {
        id: 'n:set' as NodeId,
        graphId: rootGraphId,
        type: 'SetNode',
        title: 'Set',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 0, y: 600 },
        size: { width: 160, height: 80 },
        inputs: [],
        outputs: [],
        widgets: []
      }
    ]
  ])

  const groups: GroupRecord[] = [
    {
      id: 'grp:1' as GroupId,
      graphId: rootGraphId,
      title: 'Main Group',
      color: undefined,
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      nodeIds: ['n:switch' as NodeId, 'n:video' as NodeId]
    }
  ]

  const links: LinkRecord[] = []
  let selection: NodeId[] = ['n:switch' as NodeId, 'n:video' as NodeId]

  function toNodeRecord(n: MutableNode): NodeRecord {
    return {
      id: n.id,
      savedId: n.id,
      graphId: n.graphId,
      type: n.type,
      title: n.title,
      mode: n.mode,
      collapsed: n.collapsed,
      pinned: n.pinned,
      color: n.color,
      bgColor: n.bgColor,
      position: { ...n.position },
      size: { ...n.size },
      inputs: fakeSlotRecords(
        n.id,
        'input',
        n.inputs.map((inp) => ({
          name: inp.name,
          type: inp.type,
          isWidgetInput: false,
          isConnected: inp.isConnected
        }))
      ),
      outputs: fakeSlotRecords(
        n.id,
        'output',
        n.outputs.map((out) => ({
          name: out.name,
          type: out.type,
          isWidgetInput: false,
          isConnected: out.isConnected
        }))
      ),
      widgets: n.widgets.map((w) => ({
        id: `${n.id}:${w.name}` as WidgetId,
        nodeId: n.id,
        name: w.name,
        type: w.type,
        label: w.name,
        value: w.value,
        disabled: false,
        hidden: false
      }))
    }
  }

  const docInfo: DocumentInfo = {
    uid: docUid,
    name: 'hybrid.json',
    path: 'workflows/hybrid.json',
    rootGraphId
  }

  function emitCommit(source: CommitSource, ops: readonly GraphOp[] = []) {
    for (const listener of commitListeners) {
      listener({ documentUid: docUid, source, ops })
    }
  }

  const backend: HostDocumentBackend = {
    info: docInfo,
    isOpen: () => true,
    isSharedDoc: () => false,
    activeGraphId: () => rootGraphId,
    subgraphs: () => [],
    getNode: (id) => {
      const found = nodes.get(id)
      return found ? toNodeRecord(found) : undefined
    },
    getAllNodes: () => [...nodes.values()].map(toNodeRecord),
    getLinks: () => [...links],
    getGroups: () => [...groups],
    getSelection: () => [...selection],
    select: (ids) => {
      selection = [...ids]
      return true
    },
    setStatus: () => {},
    setProgress: () => {},
    snapshot: () => ({ nodes: nodes.size }),
    readPersistedComponent: (target, targetId, key) =>
      persistedComponents.get(`${target}:${targetId}:${key}`),
    writePersistedComponent: (target, targetId, key, value) => {
      const k = `${target}:${targetId}:${key}`
      if (value === undefined) persistedComponents.delete(k)
      else persistedComponents.set(k, value)
      return true
    },
    readLegacyFields: (target, targetId) =>
      legacyFields.get(`${target}:${targetId}`),
    runUndoStep: (fn, options) => {
      undoSteps += 1
      coalesceKeys.push(options?.coalesceKey)
      return fn()
    },
    createNode(op) {
      const def = defs.get(op.type)
      if (!def) return { ok: false, message: `Unknown type ${op.type}` }
      const id = `n:${nextNodeSeq++}` as NodeId
      nodes.set(id, {
        id,
        graphId: op.graphId ?? rootGraphId,
        type: def.type,
        title: op.title ?? def.title,
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: op.position ? { ...op.position } : { x: 0, y: 0 },
        size: { width: 200, height: 100 },
        inputs: def.inputs.map((i) => ({
          name: i.name,
          type: i.type,
          isConnected: false
        })),
        outputs: def.outputs.map((o) => ({
          name: o.name,
          type: o.type,
          isConnected: false
        })),
        widgets: []
      })
      return { ok: true, nodeId: id }
    },
    applyOp(op, resolvedNodes) {
      const resolveId = (id: string) => resolvedNodes.get(id) ?? (id as NodeId)
      switch (op.op) {
        case 'setNodeFields': {
          const n = nodes.get(resolveId(op.nodeId))
          if (!n) return
          if (op.title !== undefined) n.title = op.title
          if (op.mode !== undefined) n.mode = op.mode
          if (op.collapsed !== undefined) n.collapsed = op.collapsed
          if (op.pinned !== undefined) n.pinned = op.pinned
          break
        }
        case 'setWidgetValues': {
          const n = nodes.get(resolveId(op.nodeId))
          if (!n) return
          for (const [k, v] of Object.entries(op.values)) {
            const w = n.widgets.find((item) => item.name === k)
            if (w) w.value = v
          }
          break
        }
        case 'addInput': {
          const n = nodes.get(resolveId(op.nodeId))
          if (n)
            n.inputs.push({ name: op.name, type: op.type, isConnected: false })
          break
        }
        case 'removeInput': {
          const n = nodes.get(resolveId(op.nodeId))
          if (!n) return
          const targetSlot = op.slot
          if ('index' in targetSlot) {
            n.inputs.splice(targetSlot.index, 1)
          } else {
            const idx = n.inputs.findIndex((i) => i.name === targetSlot.slot)
            if (idx !== -1) n.inputs.splice(idx, 1)
          }
          break
        }
        case 'addGroup': {
          groups.push({
            id: `grp:${groups.length + 1}` as GroupId,
            graphId: op.graphId ?? rootGraphId,
            title: op.title,
            color: op.color,
            bounds: op.bounds,
            nodeIds: []
          })
          break
        }
        case 'setGroupBounds': {
          const idx = groups.findIndex((g) => g.id === op.groupId)
          if (idx !== -1) {
            groups[idx] = { ...groups[idx], bounds: op.bounds }
          }
          break
        }
        case 'connect': {
          links.push({
            id: `l:${links.length + 1}` as LinkId,
            graphId: rootGraphId,
            source: {
              nodeId: resolveId(op.source.nodeId),
              slot: op.source.slot
            },
            target: {
              nodeId: resolveId(op.target.nodeId),
              slot: op.target.slot
            },
            type: 'MODEL',
            isFloating: false
          })
          break
        }
        default:
          break
      }
    },
    onCommit(listener) {
      commitListeners.add(listener)
      return () => commitListeners.delete(listener)
    }
  }

  const host: ExtApiHost = {
    documents: {
      active: () => backend,
      get: (uid) => (uid === docUid ? backend : undefined),
      all: () => [docInfo],
      open: async () => docUid,
      onLifecycle: () => () => {}
    },
    defs: {
      get: (type) => defs.get(type),
      has: (type) => defs.has(type),
      isNodeType: (type) => defs.has(type),
      all: () => [...defs.values()],
      isTypeCompatible: (a, b) => a === b || a === '*' || b === '*',
      refresh: async () => true,
      onRefreshed: () => () => {}
    },
    queue: {
      run: async () => true,
      interrupt: async () => {},
      pending: () => 0,
      onAfterRun: () => () => {},
      onRejected: () => () => {},
      onPendingChanged: () => () => {},
      onNodeExecuting(listener) {
        executingListeners.add(listener)
        return () => executingListeners.delete(listener)
      },
      onNodeExecuted(listener) {
        executedListeners.add(listener)
        return () => executedListeners.delete(listener)
      },
      onNodePreview: () => () => {}
    },
    ui: {
      addSidebarTab: () => () => {},
      addBottomPanel: () => () => {},
      addTopBarBadge: () => ({ update: () => {}, remove: () => {} }),
      addActionBarButton: () => ({ remove: () => {} }),
      openDialog: () => ({ close: () => {} }),
      prompt: async () => undefined,
      notify: (opts) => {
        notifications.push({ severity: opts.severity, summary: opts.summary })
      }
    },
    commands: {
      register: () => () => {},
      run: async () => true
    },
    settings: {
      declare: (_packId, def) => {
        if (!settingsMap.has(def.id)) settingsMap.set(def.id, def.defaultValue)
      },
      get: (id) => settingsMap.get(id),
      set: async (id, val) => {
        settingsMap.set(id, val)
      },
      onChange: () => () => {}
    },
    storage: {
      get: async (path) => storageFiles.get(path),
      set: async (path, text) => {
        storageFiles.set(path, text)
        return true
      },
      remove: async (path) => storageFiles.delete(path),
      list: async () => [...storageFiles.keys()]
    },
    backend: {
      url: (r) => `/api/${r}`,
      assetUrl: (r) => `/view?filename=${r}`,
      fetch: async () => new Response(),
      on: () => () => {},
      getApiVersion: async () => undefined,
      hasFeature: async () => false
    },
    models: {
      list: async () => ['anime.safetensors']
    },
    assets: {
      async upload(_blob, opts) {
        return {
          name: opts.filename,
          subfolder: opts.subfolder ?? '',
          type: opts.type,
          url: `/view?filename=${opts.filename}&type=${opts.type}`
        }
      }
    },
    reportDeprecation(packId, feature, detail) {
      deprecations.push({ packId, feature, detail })
    },
    reportFailure(packId, area, error) {
      failures.push({ packId, area, error })
    }
  }

  return {
    host,
    docUid,
    nodes,
    groups,
    links,
    legacyFields,
    failures,
    deprecations,
    notifications,
    coalesceKeys,
    getUndoSteps: () => undoSteps,
    emitCommit,
    emitExecuting(event: NodeExecutingEvent) {
      for (const l of executingListeners) l(event)
    },
    emitExecuted(event: NodeExecutedEvent) {
      for (const l of executedListeners) l(event)
    }
  }
}

describe('Proposal H (Sweet-Spot Hybrid B + D + C + Ben Hardening)', () => {
  it('marks the contract unstable and guards savable JSON strictly', () => {
    expect(STABLE).toBe(false)
    expect(isSavableJsonValue({ a: 1, b: [true, null, 'ok'] })).toBe(true)
    expect(isSavableJsonValue(Number.NaN)).toBe(false)
    expect(isSavableJsonValue(Number.POSITIVE_INFINITY)).toBe(false)
    expect(isSavableJsonValue(() => {})).toBe(false)
    expect(isSavableJsonValue(new Date())).toBe(false)

    const frozen = toFrozenSavable({ nested: { count: 1 } })
    expect(Object.isFrozen(frozen)).toBe(true)
    expect(Object.isFrozen(frozen?.nested)).toBe(true)
  })

  it('Op 1 + Ben H1 + Overlap Rule 4: onLocalCommit ignores undo/redo/remote/load and caps re-entry at 4 passes', async () => {
    const state = createHybridTestHost()
    const runtime = createExtensionRuntime(state.host)
    await activateSimulacrum(runtime, 'smart-switch', activateSmartSwitchHybrid)

    state.emitCommit('undo')
    state.emitCommit('redo')
    state.emitCommit('remote')
    state.emitCommit('load')
    expect(state.nodes.get('n:switch' as NodeId)?.inputs).toHaveLength(1)
    expect(state.getUndoSteps()).toBe(0)

    state.emitCommit('local')
    expect(
      state.nodes.get('n:switch' as NodeId)?.inputs.map((s) => s.name)
    ).toEqual(['input_1', 'input_2'])

    let passCount = 0
    await activateSimulacrum(runtime, 'loop-pack', (ctx) => {
      ctx.documents.onLocalCommit(({ pass }) => {
        passCount = Math.max(passCount, pass)
        state.emitCommit('local')
      })
    })
    state.emitCommit('local')
    expect(passCount).toBe(4)
    expect(
      state.failures.some(
        (f) => f.area === 'documents.onLocalCommit.reentryCap'
      )
    ).toBe(true)
  })

  it('Op 2 + Op 8 + Overlap Rule 1 + Ben Q9: typed NodeSpec presentation merges via monotone lattice in owning -> type -> wildcard order', async () => {
    const state = createHybridTestHost()
    state.legacyFields.set('node:n:video', { legacyPreset: 'cinema-hq' })
    const runtime = createExtensionRuntime(state.host)

    await activateSimulacrum(runtime, 'video-owner', activateVideoExportHybrid)
    await activateSimulacrum(runtime, 'wildcard-pack', (ctx) => {
      ctx.present.forAllNodes(() => ({
        slots: { VHS_VIDEO_STREAM: { label: 'wildcard' } }
      }))
    })
    await activateSimulacrum(runtime, 'competing-pack', (ctx) => {
      ctx.present.forNode(VideoExportSpec, () => ({
        slots: { VHS_VIDEO_STREAM: { label: 'type' } },
        widgets: {
          loop_count: { state: 'visible' },
          crf: { state: 'hidden', reason: 'Managed by preset' }
        }
      }))
    })

    const doc = runtime.getActiveDocumentReader()!
    const videoNode = nodeIn(doc, 'n:video' as NodeId)!
    const merged = runtime.presentation.evaluateNode(videoNode, {
      owningPackId: 'video-owner' as PackId
    })

    expect(merged.widgets.crf.state).toBe('hidden')
    expect(merged.widgets.loop_count.state).toBe('disabled')
    expect(merged.node.minSize).toEqual([320, 220])
    expect(merged.node.fitHeight).toBe(true)
    expect(merged.slots.VHS_VIDEO_STREAM.color).toBe('#38bdf8')
    expect(merged.slots.VHS_VIDEO_STREAM.label).toBe('wildcard')
    expect(doc.getComponent(VideoExportPreset, 'n:video' as NodeId)).toEqual({
      presetId: 'cinema-hq',
      pinned: false
    })
    expect(state.host.settings.get(VideoExportEnabled.id)).toBe(true)
  })

  it("Op 5 + Overlap Rule 2: execution hooks give each pack an ephemeral present writer, and two packs' previews coexist", async () => {
    const state = createHybridTestHost()
    const runtime = createExtensionRuntime(state.host)
    await activateSimulacrum(runtime, 'pack-a', (ctx) => {
      ctx.queue.onNodeExecuted(({ nodeId, at }, present) => {
        present.setPreview(nodeId, { text: `${at}ms` })
      })
    })
    await activateSimulacrum(runtime, 'pack-b', (ctx) => {
      ctx.queue.onNodeExecuted(({ nodeId }, present) => {
        present.setPreview(nodeId, { text: 'HIT' })
      })
    })

    const nodeId = 'n:video' as NodeId
    state.emitExecuting({ docUid: state.docUid, nodeId, at: 1000 })
    state.emitExecuted({
      docUid: state.docUid,
      nodeId,
      at: 1142,
      output: {}
    })

    expect(runtime.presentation.getNodePreviews(state.docUid, nodeId)).toEqual([
      { kind: 'text', lines: ['1142ms'] },
      { kind: 'text', lines: ['HIT'] }
    ])
  })

  it('Ops 9, 12, 13 + Overlap Rule 3: staged prompt pipeline executes prepare -> expand -> template & aborts cleanly on prepare failure', async () => {
    const state = createHybridTestHost()
    const runtime = createExtensionRuntime(state.host)
    await activateSimulacrum(
      runtime,
      'core-save',
      activateSaveImageTemplatesHybrid
    )
    await activateSimulacrum(runtime, 'core-dyn', activateDynamicPromptsHybrid)

    const doc = runtime.getActiveDocumentReader()!
    doc.edit((tx) => tx.node('n:res' as NodeId).set(SrAliasComponent, 'res'))

    const saveNode = nodeIn(doc, 'n:save' as NodeId)!
    const widget = saveNode.widgets[0]
    const makeCtx = (packId: PackId) => ({
      assets: state.host.assets!,
      present: runtime.presentation.createEphemeralWriter(
        packId,
        state.docUid,
        {
          setStatus: () => {},
          setProgress: () => {},
          setEphemeralComponent: () => false,
          onAuditedEdit: () => {}
        }
      ),
      signal: new AbortController().signal
    })

    const res = await runtime.promptPipeline.runWidgetTransforms(
      {
        doc,
        node: saveNode,
        widget,
        widgetMeta: { dynamicPrompts: true },
        value: '{cat|dog}_%res.width%'
      },
      makeCtx
    )
    expect(res).toEqual({ ok: true, value: 'cat_512' })

    const webcamNode = nodeIn(doc, 'n:webcam' as NodeId)!
    const captureOk = vi.fn(
      async () => new Blob(['img'], { type: 'image/png' })
    )
    await activateSimulacrum(
      runtime,
      'core-webcam',
      createWebcamCaptureHybrid(captureOk)
    )
    const okPrep = await runtime.promptPipeline.runWidgetTransforms(
      {
        doc,
        node: webcamNode,
        widget: webcamNode.widgets[0],
        widgetMeta: {},
        value: ''
      },
      makeCtx
    )
    expect(okPrep).toEqual({ ok: true, value: 'webcam.png' })
    expect(
      runtime.presentation.getNodePreviews(state.docUid, webcamNode.id)
    ).toEqual([{ url: '/view?filename=webcam.png&type=temp', kind: 'image' }])

    await activateSimulacrum(
      runtime,
      'core-webcam',
      createWebcamCaptureHybrid(async () => undefined)
    )
    const abortPrep = await runtime.promptPipeline.runWidgetTransforms(
      {
        doc,
        node: webcamNode,
        widget: webcamNode.widgets[0],
        widgetMeta: {},
        value: ''
      },
      makeCtx
    )
    expect(abortPrep.ok).toBe(false)
    if (!abortPrep.ok) expect(abortPrep.stage).toBe('prepare')
  })

  it('Ops 10, 11, 14, 15, 16, 17: internal core extensions run natively with single-winner keymap, audited edits, and typed storage', async () => {
    const state = createHybridTestHost()
    const runtime = createExtensionRuntime(state.host)
    await activateSimulacrum(runtime, 'core-groups', activateGroupOptionsHybrid)
    await activateSimulacrum(
      runtime,
      'core-attention',
      activateEditAttentionHybrid
    )
    await activateSimulacrum(
      runtime,
      'core-comp',
      activateImageCompositorHybrid
    )
    await activateSimulacrum(runtime, 'core-preview', activatePreviewAnyHybrid)
    await activateSimulacrum(
      runtime,
      'core-templates',
      activateNodeTemplatesHybrid
    )
    await activateSimulacrum(runtime, 'core-chrome', activateCloudChromeHybrid)

    const doc = runtime.getActiveDocumentReader()!

    const groupActions = runtime.registries.collectMenuActions('group', {
      doc,
      selectedNodeIds: [],
      groupId: 'grp:1' as GroupId
    })
    const bypassAction = groupActions.find((a) => a.id === 'comfy:bypassGroup')
    expect(bypassAction).toBeDefined()
    const beforeSteps = state.getUndoSteps()
    await bypassAction!.run?.()
    expect(state.getUndoSteps() - beforeSteps).toBe(1)
    expect(state.nodes.get('n:switch' as NodeId)?.mode).toBe('bypass')
    expect(state.nodes.get('n:video' as NodeId)?.mode).toBe('bypass')

    await activateSimulacrum(runtime, 'shadow-pack', (ctx) => {
      ctx.editors.registerTextCommand({
        id: 'shadow:up',
        keybinding: 'Ctrl+ArrowUp',
        apply: () => ({ text: 'hijacked', selectionStart: 0, selectionEnd: 8 })
      })
    })
    expect(runtime.registries.getKeymapConflicts()).toHaveLength(1)
    expect(state.host.settings.get(AttentionDeltaSetting.id)).toBe(0.05)
    const edited = runtime.registries.executeTextCommand(
      'Ctrl+ArrowUp',
      {
        text: 'a red cat',
        selectionStart: 2,
        selectionEnd: 9,
        nodeType: 'CLIPTextEncode'
      },
      { inputType: 'STRING' }
    )
    expect(edited?.text).toBe('a (red cat:1.05)')

    state.emitExecuted({
      docUid: state.docUid,
      nodeId: 'n:comp' as NodeId,
      nodeType: 'ImageCompositor',
      output: { layers: ['bg'], compositor_state_stale: true }
    })
    await Promise.resolve()
    expect(
      vi
        .mocked(reportError)
        .mock.calls.filter(
          ([, options]) => options.errorType === 'ext_api_requested_edit'
        )
        .map(([, options]) => options.tags)
    ).toEqual([
      { pack_id: 'core-comp', reason: 'compositor:reset-stale-state' }
    ])
    expect(widgetValueIn(doc, 'n:comp' as NodeId, 'compositor_state')).toBe('')

    state.emitExecuted({
      docUid: state.docUid,
      nodeId: 'n:preview' as NodeId,
      nodeType: 'PreviewAny',
      output: { text: ['line 1', 'line 2'] }
    })
    expect(
      doc.getComponent(PreviewTextComponent, 'n:preview' as NodeId)
    ).toEqual({
      text: 'line 1\nline 2',
      mode: 'markdown'
    })
    const attached = runtime.registries.listAttachedWidgets('PreviewAny')
    expect(attached).toHaveLength(1)
    expect(attached[0].definition.serialize).toBe(false)

    const scopedKey = `extensions/core-templates/${NodeTemplatesStorage.path}`
    await state.host.storage.set(
      scopedKey,
      JSON.stringify([
        {
          name: 'Quick Pair',
          nodes: [
            { key: 'a', type: 'LoraLoader', dx: 0, dy: 0 },
            { key: 'b', type: 'KSampler', dx: 260, dy: 0 }
          ],
          links: [{ from: 'a', outSlot: 'MODEL', to: 'b', inSlot: 'model' }]
        }
      ])
    )
    const insertAction = runtime.registries
      .collectMenuActions('canvas', { doc, selectedNodeIds: [] })
      .find((a) => a.id === 'comfy:insertFirstTemplate')
    await insertAction!.run?.()
    expect(state.links).toHaveLength(1)

    const cloudChrome = runtime.presentation.evaluateAppChrome({
      isCloud: true
    })
    const desktopChrome = runtime.presentation.evaluateAppChrome({
      isCloud: false
    })
    expect(cloudChrome.topBarBadges).toHaveLength(1)
    expect(cloudChrome.actionBarButtons).toHaveLength(1)
    expect(desktopChrome.topBarBadges).toHaveLength(0)
  })

  it('runs a double-click rule, a single-undo widget normalizer, protected core type colors and the deprecated virtual bridge', async () => {
    const state = createHybridTestHost()
    const runtime = createExtensionRuntime(state.host)
    await activateSimulacrum(
      runtime,
      'ben-hardening',
      activateBenCorpusHardeningHybrid
    )

    const doc = runtime.getActiveDocumentReader()!

    const stepsBefore = state.getUndoSteps()
    doc.edit((tx) => tx.node('n:res' as NodeId).widgets({ width: 530 }), {
      coalesceKey: 'res-drag'
    })
    expect(widgetValueIn(doc, 'n:res' as NodeId, 'width')).toBe(512)
    expect(state.getUndoSteps() - stepsBefore).toBe(1)
    expect(state.coalesceKeys.at(-1)).toBe('res-drag')

    expect(nodeIn(doc, 'n:res' as NodeId)?.collapsed).toBe(false)
    runtime.registries.dispatchNodeDoubleClick(doc, 'n:res' as NodeId)
    expect(nodeIn(doc, 'n:res' as NodeId)?.collapsed).toBe(true)

    expect(runtime.registries.getCustomTypeColor('MYPACK_BUS')).toBe('#f59e0b')
    await activateSimulacrum(runtime, 'bad-color-pack', (ctx) => {
      ctx.defs.setTypeColor('IMAGE', '#ff00ff')
      ctx.defs.setTypeColor('MYPACK_BUS', '#000000')
    })
    expect(runtime.registries.getCustomTypeColor('IMAGE')).toBeUndefined()
    expect(runtime.registries.getCustomTypeColor('MYPACK_BUS')).toBe('#f59e0b')
    expect(
      state.failures.filter((f) => f.area.startsWith('defs.setTypeColor'))
    ).toHaveLength(2)

    expect(state.deprecations).toHaveLength(1)
    expect(state.deprecations[0].feature).toBe(
      'queue.registerLegacyVirtualResolver'
    )
    const setNode = nodeIn(doc, 'n:set' as NodeId)!
    expect(
      runtime.promptPipeline.resolveLegacyVirtualNode(doc, setNode)
    ).toEqual({ omitFromPrompt: true, overrides: {} })

    const persistedToken = defineComponent('test:persisted', {
      target: 'node',
      persist: true,
      schema: t.string()
    })
    const writer = runtime.presentation.createEphemeralWriter(
      'test' as PackId,
      state.docUid,
      {
        setStatus: () => {},
        setProgress: () => {},
        setEphemeralComponent: () => true,
        onAuditedEdit: () => {}
      }
    )
    expect(
      writer.setComponent('n:res' as NodeId, persistedToken as never, 'nope')
    ).toBe(false)
  })
})
