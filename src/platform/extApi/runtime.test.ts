import { assert, describe, expect, it, vi } from 'vitest'

import type { ExtApiHost, HostDocumentBackend } from './host'
import { createExtensionRuntime } from './runtime'
import { buildSlotRecords } from './slotRef'
import { API_VERSION, STABLE } from './types'
import type {
  ComponentTarget,
  DocumentInfo,
  DocumentUid,
  GraphOp,
  GraphScopeId,
  JsonValue,
  LinkId,
  LinkRecord,
  NodeDefInfo,
  NodeId,
  NodeRecord,
  NodeStatusOverlay,
  PackId,
  WidgetId
} from './types'

interface FakeHostState {
  host: ExtApiHost
  rootGraphId: GraphScopeId
  subGraphId: GraphScopeId
  docUid: DocumentUid
  setSharedDoc: (shared: boolean) => void
  setDocOpen: (open: boolean) => void
  undoSteps: number
  persistedComponents: Map<string, JsonValue>
  legacyFields: Map<string, Record<string, unknown>>
  storageFiles: Map<string, string>
  registeredSidebarTabs: Set<string>
  registeredCommands: Set<string>
  shownStatuses: Map<string, NodeStatusOverlay>
  shownProgress: Map<string, number>
  failures: { packId: PackId; area: string; error: unknown }[]
}

function createFakeHost(): FakeHostState {
  const docUid = 'doc:1' as DocumentUid
  const rootGraphId = 'graph:root' as GraphScopeId
  const subGraphId = 'graph:sub' as GraphScopeId
  let isOpen = true
  let isShared = false
  let nextNodeNum = 10
  let nextLinkNum = 100
  let undoSteps = 0

  const defs = new Map<string, NodeDefInfo>([
    [
      'KSampler',
      {
        type: 'KSampler',
        title: 'KSampler',
        category: 'sampling',
        description: 'Sample latents',
        isOutputNode: false,
        inputs: [
          { name: 'model', type: 'MODEL', options: {} },
          { name: 'latent', type: 'LATENT', options: {} }
        ],
        outputs: [{ name: 'LATENT', type: 'LATENT' }]
      }
    ],
    [
      'LoraLoader',
      {
        type: 'LoraLoader',
        title: 'Load LoRA',
        category: 'loaders',
        description: 'Load a LoRA',
        isOutputNode: false,
        inputs: [{ name: 'model', type: 'MODEL', options: {} }],
        outputs: [{ name: 'MODEL', type: 'MODEL' }]
      }
    ],
    [
      'SubgraphBridge',
      {
        type: 'SubgraphBridge',
        title: 'Subgraph Bridge',
        category: 'utils',
        description: 'Duplicate promoted slot names',
        isOutputNode: false,
        inputs: [
          { name: 'image', type: 'IMAGE', options: {} },
          { name: 'image', type: 'IMAGE', options: {} }
        ],
        outputs: [{ name: 'IMAGE', type: 'IMAGE' }]
      }
    ]
  ])

  const nodes = new Map<NodeId, NodeRecord>([
    [
      '1' as NodeId,
      {
        id: '1' as NodeId,
        graphId: rootGraphId,
        type: 'LoraLoader',
        title: 'LoRA',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 10, y: 20 },
        size: { width: 200, height: 120 },
        inputs: buildSlotRecords([
          {
            name: 'model',
            type: 'MODEL',
            isWidgetInput: false,
            isConnected: false
          }
        ]),
        outputs: buildSlotRecords([
          {
            name: 'MODEL',
            type: 'MODEL',
            isWidgetInput: false,
            isConnected: false
          }
        ]),
        widgets: [
          {
            id: `${rootGraphId}:1:lora_name` as WidgetId,
            name: 'lora_name',
            type: 'combo',
            label: 'LoRA Name',
            value: 'default.safetensors',
            disabled: false,
            hidden: false
          }
        ]
      }
    ],
    [
      '2' as NodeId,
      {
        id: '2' as NodeId,
        graphId: rootGraphId,
        type: 'SubgraphBridge',
        title: 'Bridge',
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: { x: 300, y: 20 },
        size: { width: 200, height: 120 },
        inputs: buildSlotRecords([
          {
            name: 'image',
            type: 'IMAGE',
            isWidgetInput: false,
            isConnected: false
          },
          {
            name: 'image',
            type: 'IMAGE',
            isWidgetInput: false,
            isConnected: false
          }
        ]),
        outputs: buildSlotRecords([
          {
            name: 'IMAGE',
            type: 'IMAGE',
            isWidgetInput: false,
            isConnected: false
          }
        ]),
        widgets: []
      }
    ]
  ])

  const links = new Map<LinkId, LinkRecord>()
  const persistedComponents = new Map<string, JsonValue>()
  const legacyFields = new Map<string, Record<string, unknown>>([
    ['node:1', { legacyTag: 'from-v1' }]
  ])
  const storageFiles = new Map<string, string>()
  const registeredSidebarTabs = new Set<string>()
  const registeredCommands = new Set<string>()
  const shownStatuses = new Map<string, NodeStatusOverlay>()
  const shownProgress = new Map<string, number>()
  const failures: { packId: PackId; area: string; error: unknown }[] = []

  const docInfo: DocumentInfo = {
    uid: docUid,
    name: 'test.json',
    path: 'workflows/test.json',
    rootGraphId
  }

  const componentKey = (
    target: ComponentTarget,
    targetId: string,
    key: string
  ) => `${target}:${targetId}:${key}`

  const backend: HostDocumentBackend = {
    info: docInfo,
    isOpen: () => isOpen,
    isSharedDoc: () => isShared,
    activeGraphId: () => rootGraphId,
    subgraphs: () => [{ id: subGraphId, name: 'Inner' }],
    getNode: (id) => nodes.get(id),
    getAllNodes: () => [...nodes.values()],
    getScreenRect: (id) => {
      const node = nodes.get(id)
      return node
        ? {
            x: node.position.x,
            y: node.position.y,
            width: node.size.width,
            height: node.size.height
          }
        : undefined
    },
    getLinks: () => [...links.values()],
    getGroups: () => [],
    getSelection: () => [],
    getWidgetValue: (nodeId, widgetName) =>
      nodes.get(nodeId)?.widgets.find((w) => w.name === widgetName)?.value,
    select: () => true,
    centerOn: (id) => nodes.has(id),
    setStatus: (packId, id, status) => {
      if (status) shownStatuses.set(`${packId} ${id}`, status)
      else shownStatuses.delete(`${packId} ${id}`)
    },
    setProgress: (packId, id, fraction) => {
      if (fraction === null) shownProgress.delete(`${packId} ${id}`)
      else shownProgress.set(`${packId} ${id}`, fraction)
    },
    snapshot: () => ({ nodes: nodes.size }),
    readPersistedComponent: (target, targetId, key) =>
      persistedComponents.get(componentKey(target, targetId, key)),
    writePersistedComponent: (target, targetId, key, value) => {
      const k = componentKey(target, targetId, key)
      if (value === undefined) {
        persistedComponents.delete(k)
      } else {
        persistedComponents.set(k, value)
      }
      return true
    },
    readLegacyFields: (target, targetId) =>
      legacyFields.get(`${target}:${targetId}`),
    runUndoStep: (fn) => {
      undoSteps += 1
      return fn()
    },
    createNode(op) {
      const def = defs.get(op.type)
      assert.exists(def)
      const id = String(nextNodeNum++) as NodeId
      const graphId = op.graphId ?? rootGraphId
      nodes.set(id, {
        id,
        graphId,
        type: op.type,
        title: op.title ?? def.title,
        mode: 'always',
        collapsed: false,
        pinned: false,
        color: undefined,
        bgColor: undefined,
        position: op.position ?? { x: 0, y: 0 },
        size: { width: 200, height: 100 },
        inputs: buildSlotRecords(
          def.inputs.map((inp) => ({
            name: inp.name,
            type: inp.type,
            isWidgetInput: false,
            isConnected: false
          }))
        ),
        outputs: buildSlotRecords(
          def.outputs.map((out) => ({
            name: out.name,
            type: out.type,
            isWidgetInput: false,
            isConnected: false
          }))
        ),
        widgets: []
      })
      return { ok: true, nodeId: id }
    },
    applyOp(op, resolvedNodes) {
      const resolveId = (id: string) => resolvedNodes.get(id) ?? (id as NodeId)
      switch (op.op) {
        case 'setWidgetValues': {
          const existing = nodes.get(resolveId(op.nodeId))
          if (existing) {
            nodes.set(existing.id, {
              ...existing,
              widgets: existing.widgets.map((w) =>
                w.name in op.values ? { ...w, value: op.values[w.name] } : w
              )
            })
          }
          return {}
        }
        case 'connect': {
          const id = String(nextLinkNum++) as LinkId
          const srcId = resolveId(op.source.nodeId)
          const dstId = resolveId(op.target.nodeId)
          links.set(id, {
            id,
            graphId: rootGraphId,
            source: { nodeId: srcId, slot: op.source.slot },
            target: { nodeId: dstId, slot: op.target.slot },
            type: 'MODEL',
            isFloating: false
          })
          return {}
        }
        default:
          assert.fail(`Unexpected graph operation in fake host: ${op.op}`)
      }
    },
    onCommit: () => () => {}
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
      all: () => [...defs.values()],
      isTypeCompatible: (outType, inType) =>
        outType === '*' || inType === '*' || outType === inType,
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
      onNodeExecuted: () => () => {},
      onNodePreview: () => () => {}
    },
    ui: {
      addSidebarTab: (packId, tab) => {
        const key = `${packId}.${tab.id}`
        registeredSidebarTabs.add(key)
        return () => registeredSidebarTabs.delete(key)
      },
      addBottomPanel: () => () => {},
      addTopBarBadge: () => ({ update: () => {}, remove: () => {} }),
      addActionBarButton: () => ({ remove: () => {} }),
      openDialog: () => ({ close: () => {} }),
      prompt: async () => undefined,
      notify: () => {}
    },
    commands: {
      register: (_packId, cmd) => {
        registeredCommands.add(cmd.id)
        return () => registeredCommands.delete(cmd.id)
      },
      run: async (id) => registeredCommands.has(id)
    },
    settings: {
      declare: () => {},
      get: () => undefined,
      set: async () => {},
      onChange: () => () => {}
    },
    storage: {
      get: async (path) => storageFiles.get(path),
      set: async (path, text) => {
        storageFiles.set(path, text)
        return true
      },
      remove: async (path) => storageFiles.delete(path),
      list: async (folder) =>
        [...storageFiles.keys()].filter((k) => k.startsWith(`${folder}/`))
    },
    backend: {
      url: (route) => `/api${route}`,
      assetUrl: (route) => route,
      fetch: async () => new Response('ok'),
      on: () => () => {},
      getApiVersion: async () => undefined,
      hasFeature: async () => false
    },
    models: {
      list: async () => ['flux.safetensors']
    },
    reportFailure(packId, area, error) {
      failures.push({ packId, area, error })
    }
  }

  return {
    host,
    rootGraphId,
    subGraphId,
    docUid,
    setSharedDoc: (shared) => {
      isShared = shared
    },
    setDocOpen: (open) => {
      isOpen = open
    },
    get undoSteps() {
      return undoSteps
    },
    persistedComponents,
    legacyFields,
    storageFiles,
    registeredSidebarTabs,
    registeredCommands,
    shownStatuses,
    shownProgress,
    failures
  }
}

describe('minimal extension runtime (@comfyorg/ext preview)', () => {
  it('exposes STABLE = false and semantic API_VERSION tuple', () => {
    const fake = createFakeHost()
    const runtime = createExtensionRuntime(fake.host)

    expect(STABLE).toBe(false)
    expect(runtime.stable).toBe(false)
    expect(runtime.apiVersion).toEqual(API_VERSION)
  })

  it('disposes all pack registrations automatically when deactivated', async () => {
    const fake = createFakeHost()
    const runtime = createExtensionRuntime(fake.host)

    const activated = await runtime.activatePack('lora-manager', (ctx) => {
      ctx.widgets.defineType('LORA_STACK', {
        sizing: { minHeight: 120, grow: true },
        serialize: false,
        render: () => {}
      })
      ctx.editors.registerCompletionProvider({
        id: 'lora-trigger',
        triggers: ['<lora:'],
        provideCompletions: async () => [
          { label: 'anime', insertText: '<lora:anime:1.0>' }
        ]
      })
      ctx.assets.registerMetadataProvider({
        id: 'lora-meta',
        folders: ['loras'],
        getMetadata: async () => ({ triggerWords: ['anime style'] })
      })
      ctx.ui.addSidebarTab({
        id: 'browser',
        title: 'LoRA Browser',
        render: () => {}
      })
      ctx.commands.register({
        id: 'lora.open',
        label: 'Open LoRA Browser',
        run: () => {}
      })
      ctx.nodes.setStatus(fake.docUid, '1' as NodeId, {
        level: 'info',
        text: 'Ready'
      })
      ctx.nodes.setProgress(fake.docUid, '1' as NodeId, 1.5)
    })

    expect(activated.ok).toBe(true)
    expect(
      runtime.registries.getWidgetType('LORA_STACK')?.definition.serialize
    ).toBe(false)
    expect(
      await runtime.registries.queryCompletions({
        text: '<lora:',
        cursor: 6,
        trigger: '<lora:',
        nodeType: 'CLIPTextEncode'
      })
    ).toEqual([{ label: 'anime', insertText: '<lora:anime:1.0>' }])
    expect(
      await runtime.registries.resolveAssetMetadata(
        'loras',
        'anime.safetensors'
      )
    ).toEqual({ triggerWords: ['anime style'] })
    expect(Object.fromEntries(fake.shownStatuses)).toEqual({
      'lora-manager 1': { level: 'info', text: 'Ready' }
    })
    expect(Object.fromEntries(fake.shownProgress)).toEqual({
      'lora-manager 1': 1
    })
    expect(fake.registeredSidebarTabs.has('lora-manager.browser')).toBe(true)
    expect(fake.registeredCommands.has('lora.open')).toBe(true)

    assert.isTrue(activated.ok)
    activated.dispose()

    expect(runtime.registries.getWidgetType('LORA_STACK')).toBeUndefined()
    expect(
      await runtime.registries.queryCompletions({
        text: '<lora:',
        cursor: 6,
        trigger: '<lora:',
        nodeType: 'CLIPTextEncode'
      })
    ).toEqual([])
    expect(
      await runtime.registries.resolveAssetMetadata(
        'loras',
        'anime.safetensors'
      )
    ).toBeUndefined()
    expect(fake.shownStatuses.size).toBe(0)
    expect(fake.shownProgress.size).toBe(0)
    expect(fake.registeredSidebarTabs.size).toBe(0)
    expect(fake.registeredCommands.size).toBe(0)
  })

  it('executes a validated multi-op batch in one undo step with tempId wiring', async () => {
    const fake = createFakeHost()
    const runtime = createExtensionRuntime(fake.host)

    let batchResult
    let createdSamplerId: NodeId | undefined
    await runtime.activatePack('builder', (ctx) => {
      const doc = ctx.documents.active()
      assert.exists(doc)
      batchResult = doc.dispatch([
        {
          op: 'addNode',
          type: 'KSampler',
          tempId: 'sampler',
          position: { x: 400, y: 100 }
        },
        {
          op: 'connect',
          source: { nodeId: '1', slot: { slot: 'MODEL' } },
          target: { nodeId: 'sampler', slot: { slot: 'model' } }
        },
        {
          op: 'setWidgetValues',
          nodeId: '1',
          values: { lora_name: 'custom.safetensors' }
        }
      ])
      if (batchResult.ok) {
        createdSamplerId = batchResult.createdNodes.sampler
      }
      expect(doc.getWidgetValue('1' as NodeId, 'lora_name')).toBe(
        'custom.safetensors'
      )
      expect(doc.getLinks()).toHaveLength(1)
    })

    expect(batchResult).toEqual({
      ok: true,
      createdNodes: { sampler: createdSamplerId }
    })
    expect(fake.undoSteps).toBe(1)
  })

  it.for([
    {
      label: 'duplicate temporary ID',
      ops: [
        { op: 'addNode', type: 'KSampler', tempId: 'pending:sampler' },
        { op: 'addNode', type: 'KSampler', tempId: 'pending:sampler' }
      ] satisfies GraphOp[],
      shared: false,
      open: true,
      expectedReason: 'invalid_edit',
      expectedIndex: 1
    },
    {
      label: 'temporary ID shadows a live node',
      ops: [
        { op: 'addNode', type: 'KSampler', tempId: '1' }
      ] satisfies GraphOp[],
      shared: false,
      open: true,
      expectedReason: 'invalid_edit',
      expectedIndex: 0
    },
    {
      label: 'edit after removing a pending node',
      ops: [
        { op: 'addNode', type: 'KSampler', tempId: 'pending:sampler' },
        { op: 'removeNode', nodeId: 'pending:sampler' },
        { op: 'setNodeFields', nodeId: 'pending:sampler', title: 'Retired' }
      ] satisfies GraphOp[],
      shared: false,
      open: true,
      expectedReason: 'entity_not_found',
      expectedIndex: 2
    },
    {
      label: 'reference before creation',
      ops: [
        { op: 'setNodeFields', nodeId: 'pending:sampler', title: 'Too early' },
        { op: 'addNode', type: 'KSampler', tempId: 'pending:sampler' }
      ] satisfies GraphOp[],
      shared: false,
      open: true,
      expectedReason: 'entity_not_found',
      expectedIndex: 0
    },
    {
      label: 'unknown node type',
      ops: [
        { op: 'addNode', type: 'KSampler', tempId: 'ok' },
        { op: 'addNode', type: 'DoesNotExist' }
      ] satisfies GraphOp[],
      shared: false,
      open: true,
      expectedReason: 'unknown_node_type',
      expectedIndex: 1
    },
    {
      label: 'ambiguous duplicate slot ref',
      ops: [
        {
          op: 'connect',
          source: { nodeId: '2', slot: { slot: 'IMAGE' } },
          target: { nodeId: '2', slot: { slot: 'image' } }
        }
      ] satisfies GraphOp[],
      shared: false,
      open: true,
      expectedReason: 'ambiguous_slot',
      expectedIndex: 0
    },
    {
      label: 'incompatible slot types',
      ops: [
        {
          op: 'connect',
          source: { nodeId: '1', slot: { slot: 'MODEL' } },
          target: { nodeId: '2', slot: { slot: 'image', occurrence: 0 } }
        }
      ] satisfies GraphOp[],
      shared: false,
      open: true,
      expectedReason: 'incompatible_connection',
      expectedIndex: 0
    },
    {
      label: 'unsupported color write in shared CRDT doc',
      ops: [
        { op: 'setNodeFields', nodeId: '1' as NodeId, color: '#ff0000' }
      ] satisfies GraphOp[],
      shared: true,
      open: true,
      expectedReason: 'unsupported_in_shared_doc',
      expectedIndex: 0
    },
    {
      label: 'closed document',
      ops: [{ op: 'addNode', type: 'KSampler' }] satisfies GraphOp[],
      shared: false,
      open: false,
      expectedReason: 'document_closed',
      expectedIndex: 0
    }
  ])(
    'preflights and refuses $label without mutating state or creating an undo step',
    async ({ ops, shared, open, expectedReason, expectedIndex }) => {
      const fake = createFakeHost()
      fake.setSharedDoc(shared)
      fake.setDocOpen(open)
      const runtime = createExtensionRuntime(fake.host)

      await runtime.activatePack('validator', (ctx) => {
        const doc = ctx.documents.active()
        assert.exists(doc)
        const result = doc.dispatch(ops)
        expect(result.ok).toBe(false)
        if (!result.ok) {
          expect(result.reason).toBe(expectedReason)
          expect(result.failedIndex).toBe(expectedIndex)
        }
      })

      expect(fake.undoSteps).toBe(0)
    }
  )

  it('resolves pending component targets and refuses their reuse in another edit', async () => {
    const fake = createFakeHost()
    const runtime = createExtensionRuntime(fake.host)
    const activation = await runtime.activatePack('pending', (ctx) => {
      const doc = ctx.documents.active()
      assert.exists(doc)
      const preset = ctx.components.define({
        key: 'preset',
        target: 'node',
        persist: true,
        parse: (value) => (typeof value === 'string' ? value : undefined)
      })
      const edit = ctx.documents.createEdit((tx) => {
        tx.addNode('KSampler').set(preset, 'draft')
      })
      assert(edit.ok)
      const result = doc.dispatch(edit.ops)
      assert(result.ok)
      const [createdId] = Object.values(result.createdNodes)
      expect(doc.getComponent(preset, createdId)).toBe('draft')
      const reused = doc.dispatch(edit.ops.slice(1))
      expect(reused).toMatchObject({ ok: false, reason: 'entity_not_found' })
      expect(fake.undoSteps).toBe(1)
    })
    expect(activation.ok).toBe(true)
  })

  it('honors registered connection veto rules during dispatch preflight', async () => {
    const fake = createFakeHost()
    const runtime = createExtensionRuntime(fake.host)

    await runtime.activatePack('veto-pack', (ctx) => {
      ctx.rules.registerConnectionRule(
        (candidate) => candidate.target.type !== 'KSampler'
      )
      const doc = ctx.documents.active()
      assert.exists(doc)
      const result = doc.dispatch([
        { op: 'addNode', type: 'KSampler', tempId: 'k' },
        {
          op: 'connect',
          source: { nodeId: '1', slot: { slot: 'MODEL' } },
          target: { nodeId: 'k', slot: { slot: 'model' } }
        }
      ])
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).toBe('connection_vetoed')
        expect(result.failedIndex).toBe(1)
      }
    })

    expect(fake.undoSteps).toBe(0)
  })

  it('persists schema components, migrates legacy V1 fields, and preserves opaque bytes across unload', async () => {
    const fake = createFakeHost()
    const runtime = createExtensionRuntime(fake.host)

    const packA = await runtime.activatePack('pack-a', (ctx) => {
      const ref = ctx.components.define<{ readonly tag: string }>({
        key: 'pack-a.meta',
        target: 'node',
        parse: (raw) =>
          typeof raw === 'object' &&
          raw !== null &&
          typeof (raw as Record<string, unknown>).tag === 'string'
            ? { tag: (raw as Record<string, string>).tag }
            : undefined,
        migrateLegacy: (legacy) =>
          typeof legacy.legacyTag === 'string'
            ? { tag: legacy.legacyTag }
            : undefined
      })

      const doc = ctx.documents.active()
      assert.exists(doc)
      expect(doc.getComponent(ref, '1' as NodeId)).toEqual({ tag: 'from-v1' })

      const badWrite = doc.dispatch([
        {
          op: 'setComponent',
          componentKey: 'pack-a.meta',
          targetId: '1' as NodeId,
          value: { wrong: 123 }
        }
      ])
      expect(badWrite.ok).toBe(false)
      if (!badWrite.ok) expect(badWrite.reason).toBe('invalid_component_value')

      const goodWrite = doc.dispatch([
        {
          op: 'setComponent',
          componentKey: 'pack-a.meta',
          targetId: '1' as NodeId,
          value: { tag: 'updated' }
        }
      ])
      expect(goodWrite.ok).toBe(true)
      expect(doc.getComponent(ref, '1' as NodeId)).toEqual({ tag: 'updated' })
    })

    assert.isTrue(packA.ok)
    packA.dispose()

    expect(fake.persistedComponents.get('node:1:pack-a.meta')).toEqual({
      tag: 'updated'
    })
  })

  it('sorts menu actions deterministically by order and supports async drop claiming', async () => {
    const fake = createFakeHost()
    const runtime = createExtensionRuntime(fake.host)

    const fallthroughSpy = vi.fn(() => true)
    await runtime.activatePack('menu-drop-pack', (ctx) => {
      ctx.menus.addAction({
        id: 'second',
        target: 'node',
        order: 20,
        label: 'Second'
      })
      ctx.menus.addAction({
        id: 'first',
        target: 'node',
        order: 10,
        label: 'First'
      })
      ctx.rules.registerNodeDropHandler({
        nodeTypes: ['LoraLoader'],
        canDrop: (file) => file.name?.endsWith('.json') ?? false,
        onDrop: async () => false
      })
      ctx.rules.registerNodeDropHandler({
        nodeTypes: ['LoraLoader'],
        canDrop: (file) => file.name?.endsWith('.json') ?? false,
        onDrop: async () => fallthroughSpy()
      })

      const doc = ctx.documents.active()
      assert.exists(doc)
      const actions = runtime.registries.collectMenuActions('node', {
        doc,
        nodeId: '1' as NodeId,
        selectedNodeIds: ['1' as NodeId]
      })
      expect(actions.map((action) => action.id)).toEqual(['first', 'second'])
    })

    let claimed = false
    await runtime.activatePack('drop-caller', async (ctx) => {
      const doc = ctx.documents.active()
      assert.exists(doc)
      const file = new File(['{}'], 'node.json', { type: 'application/json' })
      claimed = await runtime.registries.dispatchNodeDrop(
        doc,
        '1' as NodeId,
        'LoraLoader',
        file
      )
    })

    expect(claimed).toBe(true)
    expect(fallthroughSpy).toHaveBeenCalledTimes(1)
  })

  it('jails storage reads and writes strictly under extensions/<packId>/', async () => {
    const fake = createFakeHost()
    const runtime = createExtensionRuntime(fake.host)

    await runtime.activatePack('safe-pack', async (ctx) => {
      expect(await ctx.storage.set('../escape.txt', 'bad')).toBe(false)
      expect(await ctx.storage.set('/abs.txt', 'bad')).toBe(false)
      expect(await ctx.storage.set('a\\b.txt', 'bad')).toBe(false)
      expect(await ctx.storage.get('../escape.txt')).toBeUndefined()

      expect(await ctx.storage.set('presets/default.json', '{"a":1}')).toBe(
        true
      )
      expect(await ctx.storage.get('presets/default.json')).toBe('{"a":1}')
      expect(await ctx.storage.list('presets')).toEqual([
        'extensions/safe-pack/presets/default.json'
      ])
      expect(await ctx.storage.remove('presets/default.json')).toBe(true)
      expect(await ctx.storage.get('presets/default.json')).toBeUndefined()
    })
  })
})
