import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { afterEach, describe, expect, it } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { ExtApiHost, HostDocumentBackend } from '@/platform/extApi/host'
import { getExtensionNodeId } from '@/platform/extApi/nodeIdentity'
import {
  collectExtMenuActionsForActiveDoc,
  documentUidForGraphId,
  extOverlayVersion,
  extRegistryVersion,
  getExtNodeOverlayForNode,
  getExtWidgetType,
  hasExtAssetMetadataProviders,
  hasExtCompletionProviders,
  queryExtCompletions,
  resolveExtAssetMetadata,
  setActiveExtensionRuntime
} from '@/platform/extApi/registryAccess'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import type { DocumentInfo, GraphScopeId } from '@/platform/extApi/types'
import { applyCompletionItem } from '@/renderer/extensions/vueNodes/widgets/composables/useExtCompletionPopover'
import {
  getComponent,
  shouldExpand
} from '@/renderer/extensions/vueNodes/widgets/registry/widgetRegistry'
import { computeBadges } from '@/systems/badgeSystem'
import { NodeBadgeMode } from '@/types/nodeSource'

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
    expect(getExtNodeOverlayForNode(graph, node)).toBeUndefined()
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

  it('wires widgetRegistry, completions, asset metadata, menus, and node overlays reactively', async () => {
    const graph = new LGraph()
    const node = new LGraphNode('Demo')
    graph.add(node)
    const extNodeId = getExtensionNodeId(graph, node)
    const runtime = createExtensionRuntime(createMinimalHost(graph.id))
    setActiveExtensionRuntime(runtime)

    const initialRegVersion = extRegistryVersion.value
    const initialOverlayVersion = extOverlayVersion.value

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
      ctx.nodes.setStatus(documentUidForGraphId(graph.id), extNodeId, {
        level: 'warning',
        text: 'Missing LoRA'
      })
      ctx.nodes.setProgress(documentUidForGraphId(graph.id), extNodeId, 0.5)
    })

    expect(activation.ok).toBe(true)
    expect(extRegistryVersion.value).toBeGreaterThan(initialRegVersion)
    expect(extOverlayVersion.value).toBeGreaterThan(initialOverlayVersion)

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

    const overlay = getExtNodeOverlayForNode(graph, node)
    expect(overlay).toEqual({
      status: { level: 'warning', text: 'Missing LoRA' },
      progress: 0.5
    })

    const badges = computeBadges({
      nodeId: toNodeId(7),
      nodeDef: null,
      badgeModes: {
        id: NodeBadgeMode.None,
        lifecycle: NodeBadgeMode.None,
        source: NodeBadgeMode.None
      },
      colors: { fgColor: '#fff', bgColor: '#000', creditsBgColor: '#111' },
      pricing: { kind: 'none' },
      statusOverlay: overlay?.status
    })
    expect(badges).toEqual([
      {
        kind: 'status',
        level: 'warning',
        text: 'Missing LoRA',
        fgColor: '#ffffff',
        bgColor: '#d97706'
      }
    ])

    if (activation.ok) activation.dispose()
    expect(getComponent('EXT_CUSTOM_SLIDER')).toBeNull()
    expect(getExtNodeOverlayForNode(graph, node)).toBeUndefined()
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
})
