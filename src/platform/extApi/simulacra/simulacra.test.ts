import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ExtApiHost, HostDocumentBackend } from '@/platform/extApi/host'
import { setActiveExtensionRuntime } from '@/platform/extApi/registryAccess'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import {
  SIMULACRUM_PACKS,
  activateSimulacrumPack,
  deactivateSimulacrumPack
} from '@/platform/extApi/simulacra/catalog'
import type {
  DocumentInfo,
  GraphOp,
  GraphScopeId,
  GroupId,
  JsonValue,
  NodeId,
  NodeRecord,
  NodeStatusOverlay,
  ThemeTokens,
  WidgetBinding,
  WidgetId
} from '@/platform/extApi/types'
import { activateSimulacrum } from '@/platform/extApi/simulacra/activate'
import { documentUid } from '@/platform/nodeApi/shared/identities'

const TEST_THEME: ThemeTokens = {
  surface: '#111',
  surfaceHover: '#222',
  border: '#333',
  text: '#eee',
  textMuted: '#999',
  accent: '#0af'
}

interface FakeSimHost {
  readonly host: ExtApiHost
  readonly nodes: Map<NodeId, NodeRecord>
  readonly persistedComponents: Map<string, JsonValue>
  readonly legacyFields: Map<NodeId, Readonly<Record<string, unknown>>>
  readonly dispatchedOps: GraphOp[]
  readonly queuedTargets: (readonly NodeId[] | undefined)[]
  readonly sidebarTabs: Set<string>
  readonly topBarBadges: Set<string>
  readonly statuses: Map<NodeId, NodeStatusOverlay>
  readonly progress: Map<NodeId, number>
}

const SIM_DOCUMENT = documentUid({ graph: null })

function makeNode(id: string, x: number, y: number): NodeRecord {
  return {
    id: id as NodeId,
    savedId: id,
    graphId: 'root-sim' as GraphScopeId,
    type: 'KSampler',
    title: `Node ${id}`,
    mode: 'always',
    collapsed: false,
    pinned: false,
    color: undefined,
    bgColor: undefined,
    position: { x, y },
    size: { width: 200, height: 120 },
    inputs: [],
    outputs: [],
    widgets: []
  }
}

function createSimHost(): FakeSimHost {
  const docInfo: DocumentInfo = {
    uid: SIM_DOCUMENT,
    name: 'sim.json',
    path: undefined,
    rootGraphId: 'root-sim' as GraphScopeId
  }
  const nodes = new Map<NodeId, NodeRecord>([
    ['1' as NodeId, makeNode('1', 40, 100)],
    ['2' as NodeId, makeNode('2', 260, 220)]
  ])
  const persistedComponents = new Map<string, JsonValue>()
  const legacyFields = new Map<NodeId, Readonly<Record<string, unknown>>>()
  const dispatchedOps: GraphOp[] = []
  const queuedTargets: (readonly NodeId[] | undefined)[] = []
  const sidebarTabs = new Set<string>()
  const topBarBadges = new Set<string>()
  const statuses = new Map<NodeId, NodeStatusOverlay>()
  const progress = new Map<NodeId, number>()

  const docBackend: HostDocumentBackend = {
    info: docInfo,
    isOpen: () => true,
    isSharedDoc: () => false,
    activeGraphId: () => docInfo.rootGraphId,
    subgraphs: () => [],
    getNode: (nodeId) => nodes.get(nodeId),
    getAllNodes: () => [...nodes.values()],
    getLinks: () => [],
    getGroups: () => [
      {
        id: 'g-1' as GroupId,
        graphId: docInfo.rootGraphId,
        title: 'Main',
        color: undefined,
        bounds: { x: 0, y: 0, width: 300, height: 200 },
        nodeIds: ['1' as NodeId]
      }
    ],
    getSelection: () => ['1' as NodeId, '2' as NodeId],
    select: () => true,
    setStatus: (_packId, nodeId, status) => {
      if (status) statuses.set(nodeId, status)
      else statuses.delete(nodeId)
    },
    setProgress: (_packId, nodeId, fraction) => {
      if (fraction === null) progress.delete(nodeId)
      else progress.set(nodeId, fraction)
    },
    snapshot: () => ({}),
    readPersistedComponent: (target, targetId, key) =>
      persistedComponents.get(`${target}:${targetId}:${key}`),
    writePersistedComponent: (target, targetId, key, value) => {
      const k = `${target}:${targetId}:${key}`
      if (value === undefined) persistedComponents.delete(k)
      else persistedComponents.set(k, value)
      return true
    },
    readLegacyFields: (_target, targetId) =>
      legacyFields.get(targetId as NodeId),
    runUndoStep: (fn) => fn(),
    createNode: () => ({ ok: false, message: 'unsupported' }),
    applyOp: (op, resolvedNodes) => {
      dispatchedOps.push(op)
      const resolveId = (id: string) => resolvedNodes.get(id) ?? (id as NodeId)
      if (op.op === 'moveNodes') {
        for (const move of op.moves) {
          const targetId = resolveId(move.nodeId)
          const existing = nodes.get(targetId)
          if (existing) {
            nodes.set(targetId, { ...existing, position: move.position })
          }
        }
      } else if (op.op === 'setNodeFields') {
        const targetId = resolveId(op.nodeId)
        const existing = nodes.get(targetId)
        if (existing) {
          nodes.set(targetId, {
            ...existing,
            mode: op.mode ?? existing.mode,
            color: op.color === null ? undefined : (op.color ?? existing.color),
            bgColor:
              op.bgColor === null ? undefined : (op.bgColor ?? existing.bgColor)
          })
        }
      }
    },
    onCommit: () => () => {}
  }

  const host: ExtApiHost = {
    documents: {
      active: () => docBackend,
      get: (uid) => (uid === docInfo.uid ? docBackend : undefined),
      all: () => [docInfo],
      open: async () => docInfo.uid,
      onLifecycle: () => () => {},
      onCommit: () => () => {}
    },
    defs: {
      get: () => undefined,
      has: () => true,
      isNodeType: () => true,
      all: () => [],
      isTypeCompatible: () => true,
      refresh: async () => true,
      onRefreshed: () => () => {}
    },
    queue: {
      run: async (_uid, options) => {
        queuedTargets.push(options?.targetNodeIds)
        return true
      },
      interrupt: async () => {},
      pending: () => 0,
      onAfterRun: () => () => {},
      onRejected: () => () => {},
      onPendingChanged: () => () => {},
      onNodeExecuted: () => () => {},
      onNodePreview: () => () => {}
    },
    ui: {
      addSidebarTab: (_packId, tab) => {
        sidebarTabs.add(tab.id)
        return () => sidebarTabs.delete(tab.id)
      },
      addBottomPanel: () => () => {},
      addTopBarBadge: (_packId, badge) => {
        topBarBadges.add(badge.id)
        return {
          update: () => {},
          remove: () => topBarBadges.delete(badge.id)
        }
      },
      addActionBarButton: () => ({ remove: () => {} }),
      openDialog: () => ({ close: () => {} }),
      prompt: async () => undefined,
      notify: vi.fn()
    },
    commands: {
      register: () => () => {},
      run: async () => true
    },
    settings: {
      declare: () => {},
      get: () => undefined,
      set: async () => {},
      onChange: () => () => {}
    },
    storage: {
      get: async () => undefined,
      set: async () => true,
      remove: async () => true,
      list: async () => []
    },
    backend: {
      url: (route) => route,
      assetUrl: (route) => route,
      fetch: async () => new Response('{}'),
      on: () => () => {},
      getApiVersion: async () => undefined,
      hasFeature: async () => false
    },
    models: {
      list: async () => []
    },
    reportFailure: () => {}
  }

  return {
    host,
    nodes,
    persistedComponents,
    legacyFields,
    dispatchedOps,
    queuedTargets,
    sidebarTabs,
    topBarBadges,
    statuses,
    progress
  }
}

function makeBinding(initial: JsonValue | undefined) {
  let current = initial
  const onSet = vi.fn((next: JsonValue) => {
    current = next
    return true
  })
  const binding: WidgetBinding = {
    documentUid: SIM_DOCUMENT,
    nodeId: '1' as NodeId,
    widgetId: 'w-1' as WidgetId,
    name: 'sim_widget',
    options: {},
    theme: TEST_THEME,
    getValue: () => current,
    setValue: onSet,
    onChange: () => () => {},
    onThemeChange: () => () => {}
  }
  return { binding, onSet }
}

describe('extApi devtools simulacra packs', () => {
  afterEach(() => {
    setActiveExtensionRuntime(undefined)
  })

  it('activates and cleanly tears down ComfyUI-Lora-Manager simulacrum', async () => {
    const sim = createSimHost()
    const runtime = createExtensionRuntime(sim.host)

    await expect(
      activateSimulacrumPack(runtime, 'simulacra/lora-manager')
    ).resolves.toBe(true)
    expect(sim.sidebarTabs.has('lora-library-sim')).toBe(true)
    expect(sim.topBarBadges.has('lora-manager-sim')).toBe(true)

    const widget = runtime.registries.getWidgetType('LORA_STACK')
    expect(widget?.definition.serialize).toBe(false)
    const hostEl = document.createElement('div')
    const controller = new AbortController()
    const { binding, onSet } = makeBinding(widget?.definition.defaultValue)
    widget?.definition.render(hostEl, binding, controller.signal)

    const firstCheckbox = hostEl.querySelector<HTMLInputElement>(
      'input[type="checkbox"]'
    )
    expect(firstCheckbox).not.toBeNull()
    if (firstCheckbox) {
      firstCheckbox.checked = false
      firstCheckbox.dispatchEvent(new Event('change'))
    }
    expect(onSet).toHaveBeenCalledTimes(1)
    controller.abort()

    const completions = await runtime.registries.queryCompletions({
      text: 'portrait <lora:flux',
      cursor: 19,
      trigger: '<lora:',
      nodeType: 'CLIPTextEncode'
    })
    expect(completions[0]?.insertText).toBe('<lora:flux_cinematic_v2:0.8>')

    const meta = await runtime.registries.resolveAssetMetadata(
      'loras',
      'flux_cinematic_v2.safetensors'
    )
    expect(meta?.baseModel).toBe('Flux.1 D')
    expect(meta?.triggerWords).toContain('cinematic_still')

    expect(deactivateSimulacrumPack(runtime, 'simulacra/lora-manager')).toBe(
      true
    )
    expect(runtime.registries.getWidgetType('LORA_STACK')).toBeUndefined()
    expect(runtime.registries.hasCompletionProviders()).toBe(false)
    expect(runtime.registries.hasAssetMetadataProviders()).toBe(false)
    expect(sim.sidebarTabs.size).toBe(0)
    expect(sim.topBarBadges.size).toBe(0)
  })

  it('activates KJNodes simulacrum widgets, alignment batch, tint, and overlay', async () => {
    const sim = createSimHost()
    const runtime = createExtensionRuntime(sim.host)

    await activateSimulacrumPack(runtime, 'simulacra/kjnodes')
    const widget = runtime.registries.getWidgetType('SPLINE_COORDS')
    expect(widget).toBeDefined()

    const hostEl = document.createElement('div')
    const controller = new AbortController()
    const { binding, onSet } = makeBinding(widget?.definition.defaultValue)
    widget?.definition.render(hostEl, binding, controller.signal)
    hostEl.querySelector('svg')?.dispatchEvent(new MouseEvent('click'))
    expect(onSet).toHaveBeenCalledTimes(1)
    controller.abort()

    const doc = runtime.getActiveDocumentReader()!
    const selectionActions = runtime.registries.collectMenuActions(
      'selection',
      {
        doc,
        selectedNodeIds: ['1' as NodeId, '2' as NodeId]
      }
    )
    expect(selectionActions.map((a) => a.label)).toContain(
      'Align Selected Horizontally'
    )
    await selectionActions[0]?.run?.()
    expect(sim.nodes.get('2' as NodeId)?.position.y).toBe(100)

    const nodeActions = runtime.registries.collectMenuActions('node', {
      doc,
      nodeId: '1' as NodeId,
      selectedNodeIds: ['1' as NodeId]
    })
    await nodeActions.find((a) => a.id === 'kj-tint-slate')?.run?.()
    expect(sim.nodes.get('1' as NodeId)?.color).toBe('#334155')
    expect(sim.statuses.get('1' as NodeId)?.text).toBe('KJNodes styled')

    deactivateSimulacrumPack(runtime, 'simulacra/kjnodes')
    expect(sim.statuses.get('1' as NodeId)).toBeUndefined()
  })

  it('activates rgthree simulacrum queue target, bypass component, connection veto, and JSON drop', async () => {
    const sim = createSimHost()
    sim.legacyFields.set('1' as NodeId, { rgthree_note: 'legacy-note' })
    const runtime = createExtensionRuntime(sim.host)

    await activateSimulacrumPack(runtime, 'simulacra/rgthree')
    const doc = runtime.getActiveDocumentReader()!

    const nodeActions = runtime.registries.collectMenuActions('node', {
      doc,
      nodeId: '1' as NodeId,
      selectedNodeIds: ['1' as NodeId]
    })
    expect(nodeActions.map((a) => a.id)).toEqual([
      'rgthree-queue-selected',
      'rgthree-toggle-bypass'
    ])
    await nodeActions[0]?.run?.()
    expect(sim.queuedTargets).toEqual([['1']])

    await nodeActions[1]?.run?.()
    expect(sim.nodes.get('1' as NodeId)?.mode).toBe('bypass')
    expect(sim.persistedComponents.get('node:1:rgthree.nodeMeta')).toEqual({
      note: 'legacy-note',
      fastMuted: true
    })

    const selfLoopAllowed = runtime.registries.evaluateConnectionRules({
      doc,
      source: {
        nodeId: '1' as NodeId,
        type: 'KSampler',
        slot: { index: 0 },
        slotType: 'LATENT'
      },
      target: {
        nodeId: '1' as NodeId,
        type: 'KSampler',
        slot: { index: 0 },
        slotType: 'LATENT'
      }
    })
    expect(selfLoopAllowed).toBe(false)

    const dropFile = new File(['{}'], 'lighting.json', {
      type: 'application/json'
    })
    const claimed = await runtime.registries.dispatchNodeDrop(
      doc,
      '2' as NodeId,
      'KSampler',
      dropFile
    )
    expect(claimed).toBe(true)
    expect(sim.persistedComponents.get('node:2:rgthree.nodeMeta')).toEqual({
      note: 'preset:lighting.json'
    })

    deactivateSimulacrumPack(runtime, 'simulacra/rgthree')
    expect(
      runtime.registries.collectMenuActions('node', {
        doc,
        nodeId: '1' as NodeId,
        selectedNodeIds: ['1' as NodeId]
      })
    ).toEqual([])
  })

  it('activates VHS simulacrum video info widget, legacy kvState migration, importer, and progress overlay', async () => {
    const sim = createSimHost()
    sim.legacyFields.set('1' as NodeId, { vhs_kv: { preset: 'h264' } })
    const runtime = createExtensionRuntime(sim.host)

    await activateSimulacrumPack(runtime, 'simulacra/vhs')
    const doc = runtime.getActiveDocumentReader()!

    const widget = runtime.registries.getWidgetType('VHS_VIDEO_INFO')
    const hostEl = document.createElement('div')
    const controller = new AbortController()
    const { binding } = makeBinding({
      fps: 30,
      frames: 90,
      resolution: '512x512'
    })
    widget?.definition.render(hostEl, binding, controller.signal)
    expect(hostEl.textContent).toContain('512x512')
    controller.abort()

    const imported = await runtime.registries.runWorkflowImporters(
      new TextEncoder().encode(JSON.stringify({ workflow: { version: 1 } })),
      { name: 'clip.vhs.json', type: 'application/json' }
    )
    expect(imported).toEqual({ workflow: { version: 1 } })

    const actions = runtime.registries.collectMenuActions('node', {
      doc,
      nodeId: '1' as NodeId,
      selectedNodeIds: ['1' as NodeId]
    })
    await actions[0]?.run?.()
    expect(sim.statuses.get('1' as NodeId)).toEqual({
      level: 'info',
      text: 'Analyzing frames (65%)'
    })
    expect(sim.progress.get('1' as NodeId)).toBe(0.65)

    deactivateSimulacrumPack(runtime, 'simulacra/vhs')
    expect(runtime.activePacks()).toEqual([])
    expect(SIMULACRUM_PACKS).toHaveLength(19)
  })

  it('activates, mounts every widget, and cleanly tears down all 19 simulacrum packs', async () => {
    const sim = createSimHost()
    const runtime = createExtensionRuntime(sim.host)

    for (const pack of SIMULACRUM_PACKS) {
      await expect(activateSimulacrumPack(runtime, pack.id)).resolves.toBe(true)

      for (const widgetType of pack.widgetTypes) {
        const widget = runtime.registries.getWidgetType(widgetType)
        expect(widget).toBeDefined()
        const hostEl = document.createElement('div')
        const controller = new AbortController()
        const { binding } = makeBinding(widget?.definition.defaultValue)
        widget?.definition.render(hostEl, binding, controller.signal)
        expect(hostEl.childElementCount).toBeGreaterThan(0)
        controller.abort()
        expect(hostEl.childElementCount).toBe(0)
      }

      expect(deactivateSimulacrumPack(runtime, pack.id)).toBe(true)
      for (const widgetType of pack.widgetTypes) {
        expect(runtime.registries.getWidgetType(widgetType)).toBeUndefined()
      }
    }

    expect(runtime.activePacks()).toEqual([])
    expect(runtime.registries.listWidgetTypes()).toEqual([])
    expect(runtime.registries.hasCompletionProviders()).toBe(false)
    expect(runtime.registries.hasAssetMetadataProviders()).toBe(false)
    expect(sim.sidebarTabs.size).toBe(0)
    expect(sim.topBarBadges.size).toBe(0)
  })

  it('supports widget presentation rules, word completions, and fluent group edits', async () => {
    const sim = createSimHost()
    const runtime = createExtensionRuntime(sim.host)

    await activateSimulacrum(runtime, 'devex-test', (ctx) => {
      ctx.rules.registerWidgetPresentationRule((_node, widget) =>
        widget.name === 'advanced_cfg'
          ? { hidden: true, disabled: true }
          : undefined
      )
      ctx.editors.registerCompletionProvider({
        id: 'word-tags',
        triggers: [', '],
        triggerOnWord: true,
        provideCompletions: async (query) =>
          query.widgetName === 'positive'
            ? [{ label: 'masterpiece', insertText: 'masterpiece' }]
            : []
      })
    })

    const node = sim.nodes.get('1' as NodeId)!
    expect(
      runtime.registries.evaluateWidgetPresentation(node, {
        id: 'w:1' as WidgetId,
        nodeId: '1' as NodeId,
        name: 'advanced_cfg',
        type: 'number',
        label: undefined,
        value: 7,
        disabled: false,
        hidden: false
      })
    ).toEqual({ hidden: true, disabled: true })

    expect(
      await runtime.registries.queryCompletions({
        text: 'mas',
        cursor: 3,
        trigger: '',
        nodeType: 'CLIPTextEncode',
        widgetName: 'positive'
      })
    ).toEqual([{ label: 'masterpiece', insertText: 'masterpiece' }])

    const doc = runtime.getActiveDocumentReader()!
    const editResult = doc.edit((tx) => {
      tx.addGroup({
        title: 'Refiner',
        bounds: { x: 0, y: 0, width: 400, height: 300 }
      })
      tx.group('g-1' as GroupId)
        .bounds({ x: 10, y: 20, width: 500, height: 320 }, { title: 'Updated' })
        .remove()
    })
    expect(editResult.ok).toBe(true)
    expect(sim.dispatchedOps.map((op) => op.op)).toEqual([
      'addGroup',
      'setGroupBounds',
      'removeGroup'
    ])

    runtime.deactivatePack('devex-test')
    expect(
      runtime.registries.evaluateWidgetPresentation(node, {
        id: 'w:1' as WidgetId,
        nodeId: '1' as NodeId,
        name: 'advanced_cfg',
        type: 'number',
        label: undefined,
        value: 7,
        disabled: false,
        hidden: false
      })
    ).toEqual({})
  })

  it('exercises Proposal H upgrades across translated ecosystem simulacra', async () => {
    const sim = createSimHost()
    const runtime = createExtensionRuntime(sim.host)

    // 1. LoRA Manager: custom type color + Ctrl+Shift+L text command
    await activateSimulacrumPack(runtime, 'simulacra/lora-manager')
    expect(runtime.registries.getCustomTypeColor('LORA_STACK')).toBe('#a855f7')
    expect(
      runtime.registries.executeTextCommand(
        'Ctrl+Shift+L',
        {
          text: 'portrait ',
          selectionStart: 9,
          selectionEnd: 9,
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )?.text
    ).toContain('<lora:flux_cinematic_v2:0.8>')

    // 2. VHS: NodeSpec codec presentation rule + VHS_FILENAMES custom color
    await activateSimulacrumPack(runtime, 'simulacra/vhs')
    expect(runtime.registries.getCustomTypeColor('VHS_FILENAMES')).toBe(
      '#22c55e'
    )
    const vhsNode: NodeRecord = {
      ...makeNode('10', 0, 0),
      type: 'VHS_VideoCombine',
      widgets: [
        {
          id: 'w:fmt' as WidgetId,
          nodeId: '10' as NodeId,
          name: 'format',
          type: 'combo',
          label: undefined,
          value: 'image/gif',
          disabled: false,
          hidden: false
        }
      ]
    }
    expect(runtime.presentation.evaluateNode(vhsNode).widgets.crf.state).toBe(
      'hidden'
    )

    // 3. Impact Pack: staged wildcard prompt transform + SEGS color
    await activateSimulacrumPack(runtime, 'simulacra/impact-pack')
    expect(runtime.registries.getCustomTypeColor('SEGS')).toBe('#f97316')
    const doc = runtime.getActiveDocumentReader()!
    const expanded = await runtime.promptPipeline.runWidgetTransforms(
      {
        doc,
        node: makeNode('1', 0, 0),
        widget: {
          id: 'w:p' as WidgetId,
          nodeId: '1' as NodeId,
          name: 'text',
          type: 'STRING',
          label: undefined,
          value: 'portrait __hair_color__',
          disabled: false,
          hidden: false
        },
        widgetMeta: {},
        value: 'portrait __hair_color__'
      },
      (packId) =>
        runtime.createPromptTransformContext(
          packId,
          doc.info.uid,
          new AbortController().signal
        )
    )
    expect(expanded.ok).toBe(true)
    if (expanded.ok) {
      expect(expanded.value).toBe('portrait silver')
    }

    // 4. LayerStyle: pre-commit widget normalizer clamps color grade
    await activateSimulacrumPack(runtime, 'simulacra/layer-style')
    expect(
      runtime.registries.normalizeWidgetValue({
        doc,
        nodeId: '1' as NodeId,
        nodeType: 'LayerStyleGrade',
        widgetName: 'grade',
        value: { exposure: 9, contrast: 0, saturation: 5, tint: 'bad' }
      })
    ).toEqual({
      exposure: 2,
      contrast: 0.2,
      saturation: 2,
      tint: '#ff9e44'
    })

    // 5. Prompt Travel: template prompt transform serializes schedule object
    await activateSimulacrumPack(runtime, 'simulacra/prompt-travel')
    const scheduleOut = await runtime.promptPipeline.runWidgetTransforms(
      {
        doc,
        node: makeNode('1', 0, 0),
        widget: {
          id: 'w:sched' as WidgetId,
          nodeId: '1' as NodeId,
          name: 'schedule',
          type: 'FIZZ_PROMPT_SCHEDULE',
          label: undefined,
          value: { '0': 'dawn', '24': 'dusk' },
          disabled: false,
          hidden: false
        },
        widgetMeta: {},
        value: { '0': 'dawn', '24': 'dusk' }
      },
      (packId) =>
        runtime.createPromptTransformContext(
          packId,
          doc.info.uid,
          new AbortController().signal
        )
    )
    expect(scheduleOut.ok).toBe(true)
    if (scheduleOut.ok) {
      expect(scheduleOut.value).toBe('"0": "dawn",\n"24": "dusk"')
    }

    runtime.dispose()
  })
})
