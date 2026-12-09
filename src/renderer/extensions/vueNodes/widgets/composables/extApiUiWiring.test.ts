import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { registerLinkRule } from '@/lib/litegraph/src/linkQuestion'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { ExtApiHost, HostDocumentBackend } from '@/platform/extApi/host'
import { getExtensionNodeId } from '@/platform/extApi/nodeIdentity'
import { abortPrompt } from '@/platform/extApi/promptPipeline'
import {
  canExtDropOnNode,
  collectExtMenuActionsForActiveDoc,
  dispatchExtNodeDoubleClick,
  documentUidForGraphId,
  evaluateExtConnectionRules,
  evaluateExtNodePresentationForNode,
  executeExtTextCommand,
  extPresentationVersion,
  extPromptStages,
  extRegistryVersion,
  getExtCustomTypeColor,
  getExtEphemeralWriter,
  getExtNodeBadgesForNode,
  getExtNodePreviewsForNode,
  getExtWidgetType,
  handleExtNodeDrop,
  hasExtAssetMetadataProviders,
  hasExtCompletionProviders,
  listExtAttachedWidgets,
  listExtCustomTypeColors,
  normalizeExtWidgetValue,
  notifyExtExecutionStart,
  notifyExtQueueAfterRun,
  notifyExtQueueRejected,
  onExtExecutionStart,
  onExtQueueAfterRun,
  onExtQueueRejected,
  queryExtCompletions,
  resolveExtAssetMetadata,
  setActiveExtensionRuntime,
  setExtWidgetValue,
  tryExtImportWorkflow
} from '@/platform/extApi/registryAccess'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import { t } from '@/platform/extApi/schema'
import { defineNodeSpec } from '@/platform/extApi/tokens'
import type {
  DocumentInfo,
  GraphScopeId,
  JsonValue,
  NodeId,
  NodeRecord,
  PackId,
  WidgetId
} from '@/platform/extApi/types'
import { applyCompletionItem } from '@/renderer/extensions/vueNodes/widgets/composables/useExtCompletionPopover'
import {
  getComponent,
  shouldExpand
} from '@/renderer/extensions/vueNodes/widgets/registry/widgetRegistry'
import { graphToPrompt } from '@/utils/executionUtil'
import { useNodeApiHost } from '@/platform/nodeApi/nodeApiHost'

function createMinimalHost(rootGraphId = 'root-1'): ExtApiHost {
  const docInfo: DocumentInfo = {
    uid: documentUidForGraphId(rootGraphId),
    name: 'test.json',
    path: undefined,
    rootGraphId: rootGraphId as GraphScopeId
  }
  const docBackend: HostDocumentBackend = {
    info: docInfo,
    isOpen: () => true,
    isSharedDoc: () => false,
    activeGraphId: () => rootGraphId as GraphScopeId,
    subgraphs: () => [],
    getNode: () => undefined,
    getAllNodes: () => [],
    getScreenRect: () => undefined,
    getLinks: () => [],
    getGroups: () => [],
    getSelection: () => [],
    getWidgetValue: () => undefined,
    select: () => true,
    centerOn: () => true,
    setStatus: () => {},
    setProgress: () => {},
    snapshot: () => ({}),
    readPersistedComponent: () => undefined,
    writePersistedComponent: () => true,
    readLegacyFields: () => undefined,
    runUndoStep: (fn) => fn(),
    createNode: () => ({ ok: false, message: 'unsupported' }),
    applyOp: () => {},
    onCommit: () => () => {}
  }

  return {
    documents: {
      active: () => docBackend,
      get: (uid) => (uid === docInfo.uid ? docBackend : undefined),
      all: () => [docInfo],
      open: async () => docInfo.uid,
      onLifecycle: () => () => {}
    },
    defs: {
      get: () => undefined,
      has: () => false,
      all: () => [],
      isTypeCompatible: () => true,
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
      addSidebarTab: () => () => {},
      addBottomPanel: () => () => {},
      addTopBarBadge: () => ({ update: () => {}, remove: () => {} }),
      addActionBarButton: () => ({ remove: () => {} }),
      openDialog: () => ({ close: () => {} }),
      prompt: async () => undefined,
      notify: () => {}
    },
    commands: {
      register: () => () => {},
      run: async () => false
    },
    settings: {
      declare: () => {},
      get: () => undefined,
      set: async () => {},
      onChange: () => () => {}
    },
    storage: {
      get: async () => undefined,
      set: async () => false,
      remove: async () => false,
      list: async () => undefined
    },
    backend: {
      url: (route) => route,
      assetUrl: (route) => route,
      fetch: async () => new Response('ok'),
      on: () => () => {}
    },
    models: {
      list: async () => []
    },
    reportFailure: () => {}
  }
}

describe('extApi UI consumer wiring', () => {
  afterEach(() => {
    setActiveExtensionRuntime(undefined)
  })

  it('short-circuits all registryAccess readers when no runtime is active', async () => {
    setActiveExtensionRuntime(undefined)
    expect(hasExtCompletionProviders()).toBe(false)
    expect(hasExtAssetMetadataProviders()).toBe(false)
    expect(getExtWidgetType('LORA_STACK')).toBeUndefined()
    const graph = new LGraph()
    const node = new LGraphNode('Idle')
    graph.add(node)
    expect(
      collectExtMenuActionsForActiveDoc('node', {
        nodeId: '1',
        selectedNodeIds: ['1']
      })
    ).toEqual([])
    expect(
      await queryExtCompletions({
        text: '<lora:',
        cursor: 6,
        trigger: '<lora:',
        nodeType: 'CLIPTextEncode'
      })
    ).toEqual([])
    expect(
      await resolveExtAssetMetadata('loras', 'demo.safetensors')
    ).toBeUndefined()
  })

  it('wires widgetRegistry, completions, asset metadata and menus reactively', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Demo')
    graph.add(node)
    const extNodeId = getExtensionNodeId(graph, node)
    const runtime = createExtensionRuntime(createMinimalHost(graph.id))
    setActiveExtensionRuntime(runtime)

    const initialRegVersion = extRegistryVersion.value

    const activation = await runtime.activatePack('ui-test-pack', (ctx) => {
      ctx.widgets.defineType('EXT_CUSTOM_SLIDER', {
        sizing: { minHeight: 160, grow: true },
        render: () => {}
      })
      ctx.editors.registerCompletionProvider({
        id: 'test-completions',
        triggers: ['<lora:'],
        provideCompletions: async () => [
          { label: 'pixel', insertText: '<lora:pixel:0.8>', detail: 'SDXL' }
        ]
      })
      ctx.assets.registerMetadataProvider({
        id: 'test-assets',
        folders: ['loras'],
        getMetadata: async (_folder, file) => ({
          baseModel: 'SDXL',
          badges: ['Verified'],
          description: `Info for ${file}`,
          triggerWords: ['pixel art']
        })
      })
      ctx.menus.addAction({
        id: 'pack.action',
        target: 'node',
        order: 5,
        label: 'Inspect node'
      })
    })

    expect(activation.ok).toBe(true)
    expect(extRegistryVersion.value).toBeGreaterThan(initialRegVersion)

    expect(getComponent('EXT_CUSTOM_SLIDER')).not.toBeNull()
    expect(shouldExpand('EXT_CUSTOM_SLIDER')).toBe(true)

    expect(hasExtCompletionProviders()).toBe(true)
    expect(
      await queryExtCompletions({
        text: 'cat <lora:',
        cursor: 10,
        trigger: '<lora:',
        nodeType: 'CLIPTextEncode'
      })
    ).toEqual([
      { label: 'pixel', insertText: '<lora:pixel:0.8>', detail: 'SDXL' }
    ])

    expect(hasExtAssetMetadataProviders()).toBe(true)
    expect(await resolveExtAssetMetadata('loras', 'pixel.safetensors')).toEqual(
      {
        baseModel: 'SDXL',
        badges: ['Verified'],
        description: 'Info for pixel.safetensors',
        triggerWords: ['pixel art']
      }
    )

    expect(
      collectExtMenuActionsForActiveDoc('node', {
        nodeId: extNodeId,
        selectedNodeIds: [extNodeId]
      }).map((action) => action.label)
    ).toEqual(['Inspect node'])

    if (activation.ok) activation.dispose()
    expect(getComponent('EXT_CUSTOM_SLIDER')).toBeNull()
  })

  it('applies completion items with trigger replacement and explicit replaceRange', () => {
    expect(
      applyCompletionItem('a photo <lora:pi', 16, '<lora:', {
        label: 'pixel',
        insertText: '<lora:pixel:0.8> '
      })
    ).toEqual({
      nextText: 'a photo <lora:pixel:0.8> ',
      nextCursor: 25
    })

    expect(
      applyCompletionItem('hello @usr world', 10, '@', {
        label: 'user',
        insertText: '@alice',
        replaceRange: [6, 10]
      })
    ).toEqual({
      nextText: 'hello @alice world',
      nextCursor: 12
    })
  })

  it('wires Proposal H presentation lattice, multi-badge tray, text commands, double-click, custom type colors, and companion widgets', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('VideoExport')
    node.type = 'VideoExport'
    graph.add(node)
    const extNodeId = getExtensionNodeId(graph, node)

    const nodeRecord: NodeRecord = {
      id: extNodeId,
      graphId: graph.id as GraphScopeId,
      type: 'VideoExport',
      title: 'VideoExport',
      mode: 'always',
      collapsed: false,
      pinned: false,
      color: undefined,
      bgColor: undefined,
      position: { x: 0, y: 0 },
      size: { width: 220, height: 140 },
      inputs: [],
      outputs: [],
      widgets: [
        {
          id: `${extNodeId}:format` as WidgetId,
          name: 'format',
          type: 'combo',
          label: 'format',
          value: 'gif',
          disabled: false,
          hidden: false
        }
      ]
    }

    const host = createMinimalHost(graph.id)
    const activeBackend = host.documents.active()!
    activeBackend.getNode = (id: NodeId) =>
      id === extNodeId ? nodeRecord : undefined

    const runtime = createExtensionRuntime(host)
    setActiveExtensionRuntime(runtime)

    const initialPresVersion = extPresentationVersion.value
    const doubleClicked: NodeId[] = []

    const VideoSpec = defineNodeSpec('VideoExport', {
      widgets: {
        format: t.enum(['mp4', 'gif'], { default: 'mp4' }),
        crf: t.number({ default: 19 })
      }
    })

    const packA = await runtime.activatePack('hybrid-a', (ctx) => {
      ctx.present.forNode(VideoSpec, (n) => ({
        widgets: {
          crf:
            n.widgets.format === 'gif'
              ? { state: 'hidden' }
              : { state: 'visible' }
        },
        badges: [{ id: 'codec', text: 'GIF', tone: 'info' }]
      }))
      ctx.editors.registerTextCommand({
        id: 'a:up',
        keybinding: 'Ctrl+ArrowUp',
        inputTypes: ['STRING'],
        apply: ({ text }) => ({
          text: `${text}!`,
          selectionStart: 0,
          selectionEnd: text.length + 1
        })
      })
      ctx.rules.onNodeDoubleClick(({ nodeId }) => doubleClicked.push(nodeId))
      ctx.defs.setTypeColor('CUSTOM_BUS', '#f59e0b')
      ctx.widgets.attachToNodeTypes(['VideoExport'], {
        id: 'companion-preview',
        render: () => {}
      })
    })
    expect(packA.ok).toBe(true)

    // Second pack adds an ephemeral timing badge to the same node without clobbering packA
    const writer = runtime.presentation.createEphemeralWriter(
      'hybrid-b' as PackId,
      documentUidForGraphId(graph.id),
      {
        setStatus: () => {},
        setProgress: () => {},
        setEphemeralComponent: () => false,
        onAuditedEdit: () => {}
      }
    )
    writer.setBadge(extNodeId, 'timing', { text: '84ms', tone: 'ok' })

    expect(extPresentationVersion.value).toBeGreaterThan(initialPresVersion)
    const pres = evaluateExtNodePresentationForNode(graph, node)
    expect(pres?.widgets.crf.state).toBe('hidden')

    const trayBadges = getExtNodeBadgesForNode(graph, node)
    expect(trayBadges.map((b) => b.text)).toEqual(['GIF', '84ms'])

    expect(
      executeExtTextCommand(
        'Ctrl+ArrowUp',
        {
          text: 'sunset',
          selectionStart: 0,
          selectionEnd: 6,
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )?.text
    ).toBe('sunset!')

    dispatchExtNodeDoubleClick(graph, node)
    expect(doubleClicked).toEqual([extNodeId])
    expect(getExtCustomTypeColor('CUSTOM_BUS')).toBe('#f59e0b')
    expect(listExtCustomTypeColors()).toEqual({ CUSTOM_BUS: '#f59e0b' })
    expect(listExtAttachedWidgets('VideoExport')).toHaveLength(1)
  })

  it('runs Proposal H prompt transforms, aborts, and legacy virtual resolvers inside graphToPrompt()', async () => {
    const graph = new LGraph()
    const promptNode = new LGraphNode('CLIPTextEncode')
    promptNode.id = toNodeId(1)
    promptNode.type = 'CLIPTextEncode'
    promptNode.comfyClass = 'CLIPTextEncode'
    promptNode.addWidget('text', 'text', 'hello __mood__', () => {})
    graph.add(promptNode)

    const virtualNode = new LGraphNode('LegacyVirtual')
    virtualNode.id = toNodeId(2)
    virtualNode.type = 'LegacyVirtual'
    virtualNode.comfyClass = 'LegacyVirtual'
    graph.add(virtualNode)

    const promptExtId = getExtensionNodeId(graph, promptNode)
    const virtualExtId = getExtensionNodeId(graph, virtualNode)
    const records = new Map<NodeId, NodeRecord>([
      [
        promptExtId,
        {
          id: promptExtId,
          graphId: graph.id as GraphScopeId,
          type: 'CLIPTextEncode',
          title: 'CLIPTextEncode',
          mode: 'always',
          collapsed: false,
          pinned: false,
          color: undefined,
          bgColor: undefined,
          position: { x: 0, y: 0 },
          size: { width: 200, height: 100 },
          inputs: [],
          outputs: [],
          widgets: [
            {
              id: 'w:text' as WidgetId,
              name: 'text',
              type: 'text',
              label: undefined,
              value: 'hello __mood__',
              disabled: false,
              hidden: false
            }
          ]
        }
      ],
      [
        virtualExtId,
        {
          id: virtualExtId,
          graphId: graph.id as GraphScopeId,
          type: 'LegacyVirtual',
          title: 'LegacyVirtual',
          mode: 'always',
          collapsed: false,
          pinned: false,
          color: undefined,
          bgColor: undefined,
          position: { x: 0, y: 0 },
          size: { width: 200, height: 100 },
          inputs: [],
          outputs: [],
          widgets: []
        }
      ]
    ])

    const host = createMinimalHost(graph.id)
    const backend = host.documents.active()!
    backend.getNode = (id) => records.get(id)
    backend.getAllNodes = () => [...records.values()]

    const runtime = createExtensionRuntime(host)
    setActiveExtensionRuntime(runtime)

    await runtime.activatePack('prompt-pipe-pack', (ctx) => {
      ctx.queue.registerPromptTransform({
        id: 'expand-mood',
        stage: 'expand',
        transform: ({ value }) =>
          typeof value === 'string'
            ? value.replace('__mood__', 'golden hour')
            : value
      })
      ctx.queue.registerPromptTransform({
        id: 'template-suffix',
        stage: 'template',
        transform: ({ value }) =>
          typeof value === 'string' ? `${value} [ok]` : value
      })
      ctx.queue.registerLegacyVirtualResolver({
        id: 'omit-legacy',
        nodeTypes: ['LegacyVirtual'],
        resolve: () => ({ omitFromPrompt: true })
      })
    })

    const { output } = await graphToPrompt(graph, {
      frontendExecution: useNodeApiHost().frontendExecution
    })
    expect(output['1']?.inputs.text).toBe('hello golden hour [ok]')
    expect(output['2']).toBeUndefined()

    await runtime.activatePack('abort-pack', (ctx) => {
      ctx.queue.registerPromptTransform({
        id: 'block-empty',
        stage: 'prepare',
        transform: () => abortPrompt('camera offline')
      })
    })
    await expect(
      graphToPrompt(graph, {
        frontendExecution: useNodeApiHost().frontendExecution
      })
    ).rejects.toThrow(/camera offline/)
  })

  it('leaves a widget value that is not JSON out of the prompt transforms', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('CLIPTextEncode')
    graph.add(node)
    const nodeId = getExtensionNodeId(graph, node)
    const host = createMinimalHost(graph.id)
    const backend = host.documents.active()!
    backend.getNode = (id) =>
      id === nodeId
        ? {
            id,
            graphId: graph.id as GraphScopeId,
            type: 'CLIPTextEncode',
            title: 'CLIPTextEncode',
            mode: 'always',
            collapsed: false,
            pinned: false,
            color: undefined,
            bgColor: undefined,
            position: { x: 0, y: 0 },
            size: { width: 200, height: 100 },
            inputs: [],
            outputs: [],
            widgets: [
              {
                id: 'w:text' as WidgetId,
                name: 'text',
                type: 'text',
                label: undefined,
                value: 'cat',
                disabled: false,
                hidden: false
              }
            ]
          }
        : undefined
    const runtime = createExtensionRuntime(host)
    setActiveExtensionRuntime(runtime)
    const transform = vi.fn(({ value }: { value: JsonValue }) =>
      typeof value === 'string' ? `${value}!` : value
    )
    await runtime.activatePack('prompt-pipe-pack', (ctx) => {
      ctx.queue.registerPromptTransform({
        id: 'watch',
        stage: 'expand',
        transform
      })
    })
    const value = new Map([['a', 1]])

    expect(
      await extPromptStages.transformWidgetValue(graph, node, 'text', value)
    ).toEqual({ ok: true, value })
    expect(transform).not.toHaveBeenCalled()
    expect(
      await extPromptStages.transformWidgetValue(graph, node, 'text', 'cat')
    ).toEqual({ ok: true, value: 'cat!' })
  })

  it('enforces connection rules, node drops, importers, widget normalizers, previews, and queue notifications', async () => {
    const graph = new LGraph()
    const nodeA = new LGraphNode('NodeA')
    nodeA.id = toNodeId(10)
    nodeA.type = 'NodeA'
    nodeA.addOutput('OUT', 'LATENT')
    nodeA.addInput('IN', 'LATENT')
    graph.add(nodeA)

    const extIdA = getExtensionNodeId(graph, nodeA)
    const recordA: NodeRecord = {
      id: extIdA,
      graphId: graph.id as GraphScopeId,
      type: 'NodeA',
      title: 'NodeA',
      mode: 'always',
      collapsed: false,
      pinned: false,
      color: undefined,
      bgColor: undefined,
      position: { x: 0, y: 0 },
      size: { width: 200, height: 100 },
      inputs: [
        {
          index: 0,
          name: 'IN',
          label: 'IN',
          occurrence: 0,
          type: 'LATENT',
          isWidgetInput: false,
          isConnected: false
        }
      ],
      outputs: [
        {
          index: 0,
          name: 'OUT',
          label: 'OUT',
          occurrence: 0,
          type: 'LATENT',
          isWidgetInput: false,
          isConnected: false
        }
      ],
      widgets: []
    }

    const host = createMinimalHost(graph.id)
    const backend = host.documents.active()!
    backend.getNode = (id) => (id === extIdA ? recordA : undefined)

    const runtime = createExtensionRuntime(host)
    setActiveExtensionRuntime(runtime)

    const droppedNames: string[] = []
    await runtime.activatePack('wiring-pack', (ctx) => {
      ctx.rules.registerConnectionRule(
        (candidate) => candidate.source.nodeId !== candidate.target.nodeId
      )
      ctx.rules.registerNodeDropHandler({
        nodeTypes: ['NodeA'],
        canDrop: (file) => Boolean(file.name?.endsWith('.preset')),
        onDrop: (_doc, _nodeId, file) => {
          droppedNames.push(file.name)
          return true
        }
      })
      ctx.rules.registerWidgetNormalizer(({ widgetName, value }) =>
        widgetName === 'width' && typeof value === 'number'
          ? Math.round(value / 8) * 8
          : undefined
      )
      ctx.documents.registerImporter({
        id: 'custom-sidecar',
        extensions: ['.custom.json'],
        maxBytes: 65_536,
        parse: async (bytes) => ({
          workflow: JSON.parse(new TextDecoder().decode(bytes)) as Record<
            string,
            JsonValue
          >
        })
      })
    })

    const unsubValidator = registerLinkRule((output, input) =>
      evaluateExtConnectionRules(
        graph,
        output.node,
        output.index,
        input.node,
        input.index
      )
    )
    try {
      expect(nodeA.connect(0, nodeA, 0)).toBeNull()
    } finally {
      unsubValidator()
    }

    const presetFile = new File(['{}'], 'look.preset', {
      type: 'application/octet-stream'
    })
    expect(canExtDropOnNode(nodeA, [presetFile])).toBe(true)
    expect(await handleExtNodeDrop(graph, nodeA, presetFile)).toBe(true)
    expect(droppedNames).toEqual(['look.preset'])

    expect(normalizeExtWidgetValue(graph, nodeA, 'width', 517)).toBe(520)

    const imported = await tryExtImportWorkflow(
      new File([JSON.stringify({ version: 1 })], 'demo.custom.json', {
        type: 'application/json'
      })
    )
    expect(imported).toEqual({ workflow: { version: 1 } })

    const writer = runtime.presentation.createEphemeralWriter(
      'wiring-pack' as PackId,
      documentUidForGraphId(graph.id),
      {
        setStatus: () => {},
        setProgress: () => {},
        setEphemeralComponent: () => false,
        onAuditedEdit: () => {}
      }
    )
    writer.setPreview(extIdA, [{ kind: 'image', url: '/view?filename=a.png' }])
    expect(getExtNodePreviewsForNode(graph, nodeA)).toEqual([
      { kind: 'image', url: '/view?filename=a.png' }
    ])

    const afterRuns: (readonly string[])[] = []
    const rejected: string[] = []
    const startedPrompts: (string | undefined)[] = []
    const offAfter = onExtQueueAfterRun((e) => afterRuns.push(e.promptIds))
    const offRej = onExtQueueRejected((uid) => rejected.push(uid))
    const offStart = onExtExecutionStart((e) => startedPrompts.push(e.promptId))
    try {
      notifyExtQueueAfterRun(graph.id, ['p-1'])
      notifyExtQueueRejected(graph.id)
      notifyExtExecutionStart(graph.id, 'p-start-1')
    } finally {
      offAfter()
      offRej()
      offStart()
    }
    expect(afterRuns).toEqual([['p-1']])
    expect(rejected).toEqual([documentUidForGraphId(graph.id)])
    expect(startedPrompts).toEqual(['p-start-1'])

    // Verify pack-scoped ephemeral writer & text preview & widget coalesced edit bridge
    const packWriter = getExtEphemeralWriter(
      'wiring-pack' as PackId,
      documentUidForGraphId(graph.id)
    )
    expect(packWriter).toBeDefined()
    packWriter?.setPreview(extIdA, { text: 'hello\nworld' })
    expect(getExtNodePreviewsForNode(graph, nodeA)).toEqual([
      { kind: 'text', lines: ['hello', 'world'] }
    ])
    expect(
      setExtWidgetValue(documentUidForGraphId(graph.id), extIdA, 'width', 512, {
        coalesceKey: 'drag-1'
      })
    ).toBe(true)
  })
})
