import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  EXT_ECS_GROUP_STORAGE_KEY,
  EXT_ECS_STORAGE_KEY,
  applyCommandBufferToGraph,
  syncGraphToWorld
} from '@/platform/extApiEcs/hostAdapter'
import type {
  EcsHostGraphLike,
  EcsHostGroupLike,
  EcsHostLinkLike,
  EcsHostNodeLike,
  EcsHostServices
} from '@/platform/extApiEcs/hostAdapter'
import { EcsRegistries } from '@/platform/extApiEcs/registries'
import {
  collectEcsMenuActions,
  executeEcsTextKeybinding,
  getEcsAppChrome,
  getEcsNodeBadges,
  getEcsNodeExecState,
  getEcsNodePresentation,
  getEcsNodePreview,
  getEcsRuntimeRevision,
  getEcsSlotDecorations,
  getEcsWidgetPresentation,
  notifyEcsExecutionEvent
} from '@/platform/extApiEcs/registryAccess'
import {
  getEcsExtensionRuntime,
  resetEcsExtensionRuntime
} from '@/platform/extApiEcs/runtime'
import { t } from '@/platform/extApiEcs/schema'
import {
  GroupBounds,
  GroupMembers,
  Groups,
  LegacyProperties,
  Links,
  NodeBounds,
  NodeMeta,
  NodeMode,
  Selection,
  Slots,
  WORKSPACE,
  WidgetMeta,
  Widgets,
  defineAction,
  defineComponent,
  defineExtension,
  defineNodeSpec,
  observe
} from '@/platform/extApiEcs/tokens'
import type { DocumentUid, GroupId, NodeId } from '@/platform/extApiEcs/types'
import { EcsCommandBuffer, EcsWorld } from '@/platform/extApiEcs/world'

const nid = (id: string | number): NodeId => String(id) as NodeId
const gid = (id: string | number): GroupId => String(id) as GroupId

interface MockGraphBundle {
  readonly graph: EcsHostGraphLike & {
    nodes: EcsHostNodeLike[]
    groups: EcsHostGroupLike[]
    links: Map<number | string, EcsHostLinkLike>
    extra: Record<string, unknown>
    getNodeById(id: number | string): EcsHostNodeLike | undefined
    setDirtyCanvas: ReturnType<typeof vi.fn>
  }
  readonly node1: EcsHostNodeLike
  readonly node2: EcsHostNodeLike
  readonly group1: EcsHostGroupLike
}

function createUndoTracker() {
  const calls =
    vi.fn<(label: string, opts?: { readonly coalesceKey?: string }) => void>()
  const runUndoTransaction = <T>(
    label: string,
    fn: () => T,
    opts?: { readonly coalesceKey?: string }
  ): T => {
    calls(label, opts)
    return fn()
  }
  return { calls, runUndoTransaction }
}

function createMockGraph(): MockGraphBundle {
  const node1: EcsHostNodeLike = {
    id: 1,
    type: 'KSampler',
    title: 'Primary Sampler',
    pos: [100, 200],
    size: [300, 180],
    mode: 0,
    color: '#223344',
    bgcolor: '#112233',
    selected: true,
    imgs: [{ src: 'preview.png' }],
    widgets: [
      {
        name: 'steps',
        type: 'number',
        value: 20,
        options: { min: 1, max: 150 }
      },
      { name: 'cfg', type: 'number', value: 7.5 }
    ],
    inputs: [{ name: 'model', type: 'MODEL', label: 'Model', link: null }],
    outputs: [{ name: 'LATENT', type: 'LATENT', label: 'Latent', links: [10] }],
    properties: {
      legacyFlag: 'v1'
    }
  }

  const node2: EcsHostNodeLike = {
    id: 2,
    type: 'VAEDecode',
    title: 'Decode',
    pos: [500, 200],
    size: [220, 110],
    mode: 4, // bypass
    selected: false,
    widgets: [{ name: 'tiled', type: 'toggle', value: false }],
    inputs: [{ name: 'samples', type: 'LATENT', link: 10 }],
    outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
    properties: {}
  }

  const group1: EcsHostGroupLike = {
    id: 'g1',
    title: 'Sampling Stage',
    pos: [80, 160],
    size: [360, 260],
    color: '#3f789e',
    selected: true,
    _nodes: [node1]
  }

  const links = new Map<number | string, EcsHostLinkLike>([
    [
      10,
      {
        id: 10,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: 'LATENT'
      }
    ]
  ])

  const setDirtyCanvas = vi.fn()
  const graph = {
    id: 'mock-graph',
    nodes: [node1, node2],
    groups: [group1],
    links,
    extra: {} as Record<string, unknown>,
    getNodeById(id: number | string) {
      return this.nodes.find((n) => String(n.id) === String(id))
    },
    setDirtyCanvas
  }

  return { graph, node1, node2, group1 }
}

describe('syncGraphToWorld', () => {
  const NodePreset = defineComponent<{ readonly preset: string }>(
    'test:nodePreset',
    {
      target: 'node',
      persist: true,
      schema: t.object({ preset: t.string() })
    }
  )

  const GroupNote = defineComponent<{ readonly note: string }, true, 'group'>(
    'test:groupNote',
    {
      target: 'group',
      persist: true,
      schema: t.object({ note: t.string() })
    }
  )

  const WorkspaceTag = defineComponent<
    { readonly env: string },
    true,
    'workspace'
  >('test:workspaceTag', {
    target: 'workspace',
    persist: true,
    schema: t.object({ env: t.string() })
  })

  it('syncs nodes, widgets, slots, links, bounds, meta, mode, groups, selection, and __extEcs persisted components', () => {
    const { graph, node1 } = createMockGraph()
    node1.properties = {
      legacyFlag: 'v1',
      [EXT_ECS_STORAGE_KEY]: {
        [NodePreset.id]: { preset: 'cinematic' }
      }
    }
    graph.extra = {
      [EXT_ECS_STORAGE_KEY]: {
        [WorkspaceTag.id]: { env: 'prod' }
      },
      [EXT_ECS_GROUP_STORAGE_KEY]: {
        g1: {
          [GroupNote.id]: { note: 'keep warm' }
        }
      }
    }

    const world = new EcsWorld('doc:sync' as DocumentUid)
    const registries = new EcsRegistries({ world })
    registries.registerComponent('pack:test', NodePreset)
    registries.registerComponent('pack:test', GroupNote)
    registries.registerComponent('pack:test', WorkspaceTag)

    const result = syncGraphToWorld(graph, world, registries)

    expect(result).toEqual({
      tick: 1,
      nodeCount: 2,
      groupCount: 1,
      linkCount: 1,
      migratedComponents: 0
    })

    // NodeMeta, NodeBounds, NodeMode
    expect(world.get(nid(1), NodeMeta)).toEqual({
      id: nid(1),
      type: 'KSampler',
      title: 'Primary Sampler',
      color: '#223344',
      bgcolor: '#112233',
      selected: true,
      hasImagePreview: true
    })
    expect(world.get(nid(1), NodeBounds)).toEqual({
      x: 100,
      y: 200,
      width: 300,
      height: 180
    })
    expect(world.get(nid(1), NodeMode)).toBe('always')
    expect(world.get(nid(2), NodeMode)).toBe('bypass')

    // Widgets & WidgetMeta
    expect(world.get(nid(1), Widgets)).toEqual({ steps: 20, cfg: 7.5 })
    expect(world.get(nid(1), WidgetMeta)).toEqual({
      widgets: [
        { name: 'steps', type: 'number', options: { min: 1, max: 150 } },
        { name: 'cfg', type: 'number' }
      ]
    })

    // Slots & Links
    expect(world.get(nid(1), Slots)).toEqual({
      inputs: [
        {
          name: 'model',
          type: 'MODEL',
          label: 'Model',
          isConnected: false,
          linkIds: []
        }
      ],
      outputs: [
        {
          name: 'LATENT',
          type: 'LATENT',
          label: 'Latent',
          isConnected: true,
          linkIds: ['10']
        }
      ]
    })
    expect(world.get(nid(2), Links)).toEqual({
      incoming: [
        {
          id: '10',
          originId: nid(1),
          originSlot: 0,
          targetId: nid(2),
          targetSlot: 0,
          type: 'LATENT'
        }
      ],
      outgoing: []
    })

    // LegacyProperties excludes __extEcs
    expect(world.get(nid(1), LegacyProperties)).toEqual({ legacyFlag: 'v1' })

    // Groups & Selection
    expect(world.get(gid('g1'), GroupBounds)).toEqual({
      x: 80,
      y: 160,
      width: 360,
      height: 260,
      title: 'Sampling Stage',
      color: '#3f789e'
    })
    expect(world.get(gid('g1'), GroupMembers)).toEqual({ nodeIds: [nid(1)] })
    expect(world.get(WORKSPACE, Groups)).toEqual({
      groups: [
        {
          id: gid('g1'),
          title: 'Sampling Stage',
          color: '#3f789e',
          nodeIds: [nid(1)]
        }
      ]
    })
    expect(world.get(WORKSPACE, Selection)).toEqual({
      nodeIds: [nid(1)],
      groupIds: [gid('g1')]
    })

    // Persisted __extEcs components across node, group, and workspace targets
    expect(world.get(nid(1), NodePreset)).toEqual({ preset: 'cinematic' })
    expect(world.get(gid('g1'), GroupNote)).toEqual({ note: 'keep warm' })
    expect(world.get(WORKSPACE, WorkspaceTag)).toEqual({ env: 'prod' })
  })

  it('runs lazy migrateLegacy when persisted component is absent and skips when already present', () => {
    const migrateSpy = vi.fn((legacy: Readonly<Record<string, unknown>>) => {
      if (typeof legacy.old_preset === 'string') {
        return { name: legacy.old_preset }
      }
      return undefined
    })

    const MigratedPreset = defineComponent<{ readonly name: string }>(
      'test:migratedPreset',
      {
        target: 'node',
        persist: true,
        schema: t.object({ name: t.string() }),
        migrateLegacy: migrateSpy
      }
    )

    const { graph, node1, node2 } = createMockGraph()
    // node1 lacks __extEcs -> should migrate
    node1.properties = { old_preset: 'film' }
    // node2 already has persisted value -> must skip migrateLegacy
    node2.properties = {
      old_preset: 'should_be_ignored',
      [EXT_ECS_STORAGE_KEY]: {
        [MigratedPreset.id]: { name: 'already-migrated' }
      }
    }

    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    registries.registerComponent('pack:mig', MigratedPreset)

    const first = syncGraphToWorld(graph, world, registries)
    expect(first.migratedComponents).toBe(1)
    expect(migrateSpy).toHaveBeenCalledTimes(1)
    expect(world.get(nid(1), MigratedPreset)).toEqual({ name: 'film' })
    expect(world.get(nid(2), MigratedPreset)).toEqual({
      name: 'already-migrated'
    })

    // Migrated value was persisted under node1.properties.__extEcs
    const bag = node1.properties[EXT_ECS_STORAGE_KEY] as Record<string, unknown>
    expect(bag[MigratedPreset.id]).toEqual({ name: 'film' })

    // Consecutive sync does not re-run migrateLegacy
    const second = syncGraphToWorld(graph, world, registries)
    expect(second.migratedComponents).toBe(0)
    expect(migrateSpy).toHaveBeenCalledTimes(1)
  })

  it('produces accurate added, changed, and removed diffs across consecutive ticks', () => {
    const { graph, node1 } = createMockGraph()
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })

    // Tick 1: initial sync marks both nodes as added + changed
    syncGraphToWorld(graph, world, registries)
    expect(world.added(Widgets)).toEqual([nid(1), nid(2)])
    expect(world.changed(Widgets)).toEqual([nid(1), nid(2)])
    expect(world.removed(Widgets)).toEqual([])

    // Tick 2: unchanged graph triggers zero widget changes
    syncGraphToWorld(graph, world, registries)
    expect(world.added(Widgets)).toEqual([])
    expect(world.changed(Widgets)).toEqual([])
    expect(world.removed(Widgets)).toEqual([])

    // Tick 3: modifying only node1's widget triggers changed(Widgets) ONLY for node1
    if (node1.widgets) {
      node1.widgets[0].value = 42
    }
    syncGraphToWorld(graph, world, registries)
    expect(world.added(Widgets)).toEqual([])
    expect(world.changed(Widgets)).toEqual([nid(1)])
    expect(world.get(nid(1), Widgets)?.steps).toBe(42)

    // Tick 4: removing node2 triggers removed(Widgets) for node2 only
    graph.nodes.splice(1, 1)
    syncGraphToWorld(graph, world, registries)
    expect(world.removed(Widgets)).toEqual([nid(2)])
    expect(world.nodes.size).toBe(1)

    // Tick 5: removed() clears on the next tick
    syncGraphToWorld(graph, world, registries)
    expect(world.removed(Widgets)).toEqual([])
  })
})

describe('applyCommandBufferToGraph', () => {
  const CustomMeta = defineComponent<{ readonly quality: string }>(
    'test:customMeta',
    {
      target: 'node',
      persist: true,
      schema: t.object({ quality: t.string() })
    }
  )

  it('aborts atomically on preflight validation failure without touching the graph', () => {
    const { graph, node1 } = createMockGraph()
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    syncGraphToWorld(graph, world, registries)

    const undo = createUndoTracker()
    const services: EcsHostServices = {
      runUndoTransaction: undo.runUndoTransaction
    }

    // Case A: valid setWidgets followed by unknown target node
    const invalidNodeCmd = new EcsCommandBuffer()
    invalidNodeCmd.setWidgets(nid(1), { steps: 99 })
    invalidNodeCmd.setMode(nid(999), 'mute')

    const resA = applyCommandBufferToGraph(
      graph,
      world,
      invalidNodeCmd.ops,
      services
    )
    expect(resA).toEqual({
      ok: false,
      code: 'NODE_NOT_FOUND',
      message: expect.stringContaining('999'),
      applied: 0
    })

    // Case B: valid title edit followed by duplicate input slot name
    const duplicateSlotCmd = new EcsCommandBuffer()
    duplicateSlotCmd.setNodeTitle(nid(1), 'Should Not Apply')
    duplicateSlotCmd.addInput(nid(1), { name: 'model', type: 'MODEL' })

    const resB = applyCommandBufferToGraph(
      graph,
      world,
      duplicateSlotCmd.ops,
      services
    )
    expect(resB.ok).toBe(false)
    if (!resB.ok) {
      expect(resB.applied).toBe(0)
    }

    // Graph was completely untouched: 0 mutations, 0 undo transactions, 0 dirty canvas calls
    expect(node1.widgets?.[0]?.value).toBe(20)
    expect(node1.title).toBe('Primary Sampler')
    expect(node1.inputs).toHaveLength(1)
    expect(undo.calls).not.toHaveBeenCalled()
    expect(graph.setDirtyCanvas).not.toHaveBeenCalled()
  })

  it('resolves PendingNodeId across spawnNode, setWidgets, addInput, and connect in 1 undo transaction preserving coalesceKey', () => {
    const VideoExportSpec = defineNodeSpec('VideoExport', {
      format: t.enum(['mp4', 'webm']),
      crf: t.number({ min: 0, max: 51 })
    })

    const { graph, node2 } = createMockGraph()
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    syncGraphToWorld(graph, world, registries)

    const undo = createUndoTracker()
    const services: EcsHostServices = {
      runUndoTransaction: undo.runUndoTransaction
    }

    const cmd = new EcsCommandBuffer()
    const pending = cmd.spawnNode(VideoExportSpec, {
      title: 'Export Clip',
      position: [820, 200],
      widgets: { format: 'mp4' }
    })
    cmd.setWidgets(pending, { crf: 18 }, { coalesceKey: 'slider:crf' })
    cmd.addInput(pending, { name: 'images', type: 'IMAGE', label: 'Frames' })
    cmd.connect(
      { nodeId: nid(2), slot: 0 },
      { nodeId: pending, slot: 'images' }
    )

    const result = applyCommandBufferToGraph(graph, world, cmd.ops, services, {
      label: 'Add Export Pipeline'
    })

    expect(result.ok).toBe(true)
    if (!result.ok) return

    expect(result.applied).toBe(4)
    expect(result.visualChanged).toBe(true)

    const realId = result.resolvedNodeIds[pending]
    expect(realId).toBe('3')

    // Single undo transaction with preserved coalesceKey
    expect(undo.calls).toHaveBeenCalledTimes(1)
    expect(undo.calls).toHaveBeenCalledWith('Add Export Pipeline', {
      coalesceKey: 'slider:crf'
    })
    expect(graph.setDirtyCanvas).toHaveBeenCalledWith(true, true)

    // Verify spawned node, widgets, slot, and link on the host graph
    const spawned = graph.getNodeById(realId)
    expect(spawned).toBeDefined()
    expect(spawned?.type).toBe('VideoExport')
    expect(spawned?.title).toBe('Export Clip')
    expect(spawned?.pos).toEqual([820, 200])
    expect(spawned?.widgets).toEqual([
      { name: 'format', type: 'text', value: 'mp4' },
      { name: 'crf', type: 'number', value: 18 }
    ])
    expect(spawned?.inputs).toEqual([
      { name: 'images', type: 'IMAGE', label: 'Frames', link: 11 }
    ])
    expect(node2.outputs?.[0]?.links).toEqual([11])
    expect(graph.links.get(11)).toEqual({
      id: 11,
      origin_id: 2,
      origin_slot: 0,
      target_id: 3,
      target_slot: 0,
      type: 'IMAGE'
    })
  })

  it('writes persisted setComponent under node.properties.__extEcs and removes legacy keys via deleteLegacyProperty', () => {
    const { graph, node1 } = createMockGraph()
    node1.properties = {
      legacyFlag: 'old-value',
      unrelatedKey: 'keep-me'
    }

    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    syncGraphToWorld(graph, world, registries)

    const cmd = new EcsCommandBuffer()
    cmd.setComponent(nid(1), CustomMeta, { quality: 'ultra' })
    cmd.deleteLegacyProperty(nid(1), 'legacyFlag')
    // Deleting the protected __extEcs namespace must be ignored
    cmd.deleteLegacyProperty(nid(1), EXT_ECS_STORAGE_KEY)

    const result = applyCommandBufferToGraph(graph, world, cmd.ops)
    expect(result.ok).toBe(true)

    const bag = node1.properties[EXT_ECS_STORAGE_KEY] as Record<string, unknown>
    expect(bag[CustomMeta.id]).toEqual({ quality: 'ultra' })
    expect('legacyFlag' in node1.properties).toBe(false)
    expect(node1.properties.unrelatedKey).toBe('keep-me')
    expect(world.get(nid(1), CustomMeta)).toEqual({ quality: 'ultra' })
  })

  it('restores graph snapshot cleanly with code host_apply_error when host throws mid-apply', () => {
    const { graph, node1 } = createMockGraph()
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    syncGraphToWorld(graph, world, registries)

    // Inject a mid-apply host failure on addInput after earlier mutations already ran
    node1.addInput = () => {
      throw new Error('Boom during host addInput')
    }

    const cmd = new EcsCommandBuffer()
    cmd.setWidgets(nid(1), { steps: 77 })
    cmd.setNodeTitle(nid(1), 'Partially Mutated')
    cmd.spawnNode('PreviewImage', { title: 'Orphan' })
    cmd.addInput(nid(1), { name: 'extra', type: 'IMAGE' })

    const result = applyCommandBufferToGraph(graph, world, cmd.ops)
    expect(result).toEqual({
      ok: false,
      code: 'host_apply_error',
      message: 'Boom during host addInput',
      applied: 0
    })

    // Fallback snapshot restored every mutation completely
    expect(graph.nodes).toHaveLength(2)
    expect(node1.title).toBe('Primary Sampler')
    expect(node1.widgets?.[0]?.value).toBe(20)
    expect(node1.inputs).toHaveLength(1)
    expect(graph.setDirtyCanvas).not.toHaveBeenCalled()
  })
})

describe('EcsExtensionRuntime & registryAccess', () => {
  beforeEach(() => {
    resetEcsExtensionRuntime()
  })

  afterEach(() => {
    resetEcsExtensionRuntime()
  })

  it('runs full lifecycle (attachGraph -> registerExtension -> load -> local -> present) and exposes merged presentation via registryAccess', () => {
    const runtime = getEcsExtensionRuntime()
    const { graph, node1 } = createMockGraph()
    const loadSpy = vi.fn()
    const editSpy = vi.fn()

    const rev0 = getEcsRuntimeRevision()
    runtime.attachGraph(graph)
    const revAfterAttach = getEcsRuntimeRevision()
    expect(revAfterAttach).toBeGreaterThan(rev0)

    const ext = defineExtension({
      id: 'pack:lifecycle',
      version: '1.0.0',
      systems: {
        load: [
          (ctx) => {
            loadSpy(ctx.tick)
          }
        ],
        edit: [
          (ctx) => {
            if (
              ctx.source === 'local' &&
              ctx.changed(Widgets).includes(nid(1))
            ) {
              editSpy(ctx.get(nid(1), Widgets)?.steps)
            }
          }
        ],
        present: [
          (ctx) => {
            const steps = ctx.get(nid(1), Widgets)?.steps
            ctx.setBadge(nid(1), 'steps', {
              text: `${String(steps)} steps`,
              tone: 'info',
              slot: 'header',
              priority: 1
            })
            ctx.setWidgetUI(nid(1), 'cfg', {
              state: steps === 35 ? 'disabled' : 'visible',
              reason: 'Locked at 35 steps'
            })
            ctx.setNodeUI(nid(1), {
              fitHeight: true,
              minSize: [320, 200]
            })
            ctx.setSlotDecoration(nid(1), {
              direction: 'input',
              name: 'model',
              badge: 'M',
              color: '#55cc88'
            })
            ctx.setAppChrome({
              topBarBadges: [
                { id: 'lifecycle-status', text: `Steps:${String(steps)}` }
              ]
            })
          }
        ]
      }
    })

    runtime.registerExtension(ext)
    const revAfterRegister = getEcsRuntimeRevision()
    expect(revAfterRegister).toBeGreaterThan(revAfterAttach)
    expect(loadSpy).toHaveBeenCalledTimes(1)

    // Explicit load tick
    runtime.syncAndTick('load')
    const revAfterLoad = getEcsRuntimeRevision()
    expect(revAfterLoad).toBeGreaterThan(revAfterRegister)
    expect(loadSpy).toHaveBeenCalledTimes(2)

    // Local graph edit -> syncAndTick('local') -> edit + present run
    if (node1.widgets) {
      node1.widgets[0].value = 35
    }
    runtime.syncAndTick('local')
    const revAfterLocal = getEcsRuntimeRevision()
    expect(revAfterLocal).toBeGreaterThan(revAfterLoad)
    expect(editSpy).toHaveBeenCalledWith(35)

    // registryAccess reflects merged badges, widget UI, node UI, slot decorations, and app chrome
    expect(getEcsNodeBadges(1)).toEqual([
      {
        key: 'pack:lifecycle:steps',
        packId: 'pack:lifecycle',
        badgeId: 'steps',
        spec: {
          text: '35 steps',
          tone: 'info',
          slot: 'header',
          priority: 1
        }
      }
    ])
    expect(getEcsWidgetPresentation(1, 'cfg')).toEqual({
      state: 'disabled',
      reason: 'Locked at 35 steps'
    })
    expect(getEcsNodePresentation(1)).toEqual({
      fitHeight: true,
      minSize: [320, 200],
      slotDecorations: [
        {
          direction: 'input',
          name: 'model',
          badge: 'M',
          color: '#55cc88'
        }
      ]
    })
    expect(getEcsSlotDecorations(1, 'input', 'model')).toEqual([
      {
        direction: 'input',
        name: 'model',
        badge: 'M',
        color: '#55cc88'
      }
    ])
    expect(getEcsAppChrome().topBarBadges).toEqual([
      { id: 'lifecycle-status', text: 'Steps:35' }
    ])
  })

  it('dispatches actions with coalesceKey through action observers and applies buffered commands', async () => {
    const runtime = getEcsExtensionRuntime()
    const { graph, node1 } = createMockGraph()

    const undo = createUndoTracker()
    runtime.attachGraph(graph, { runUndoTransaction: undo.runUndoTransaction })

    const SetStepsAction = defineAction<{
      readonly nodeId: NodeId
      readonly steps: number
    }>('test:setSteps', {
      schema: t.object({
        nodeId: t.string(),
        steps: t.number({ min: 1, max: 150 })
      }) as never
    })

    runtime.registerExtension(
      defineExtension({
        id: 'pack:actions',
        actions: [SetStepsAction],
        observers: [
          observe('action', SetStepsAction, ({ cmd, payload }) => {
            cmd.setWidgets(payload.nodeId, { steps: payload.steps })
          })
        ]
      })
    )

    const ok = await runtime.dispatchAction(
      SetStepsAction,
      { nodeId: nid(1), steps: 50 },
      { coalesceKey: 'drag:steps' }
    )
    expect(ok).toBe(true)
    expect(node1.widgets?.[0]?.value).toBe(50)
    expect(runtime.world.get(nid(1), Widgets)?.steps).toBe(50)
    expect(undo.calls).toHaveBeenCalledWith('ECS Action: test:setSteps', {
      coalesceKey: 'drag:steps'
    })

    // Invalid payload fails schema validation cleanly
    const onError = vi.fn()
    runtime.registries.reportError = onError
    const bad = await runtime.dispatchAction(SetStepsAction, {
      nodeId: nid(1),
      steps: 999
    })
    expect(bad).toBe(false)
    expect(node1.widgets?.[0]?.value).toBe(50)
  })

  it('updates ExecState, runs exec systems + observers, and sets ephemeral timing badge without dirtying workflow', () => {
    const runtime = getEcsExtensionRuntime()
    const { graph, node1 } = createMockGraph()
    const undo = createUndoTracker()
    const docUid = 'doc:exec' as DocumentUid

    runtime.attachGraph(
      graph,
      { runUndoTransaction: undo.runUndoTransaction },
      { docUid }
    )

    const execSystemSpy = vi.fn()
    runtime.registerExtension(
      defineExtension({
        id: 'pack:profiler',
        systems: {
          exec: [
            (ctx) => {
              const st = ctx.get(nid(1), Widgets)
              execSystemSpy(st?.steps)
            }
          ]
        },
        observers: [
          observe('execution:nodeExecuted', (payload, ctx) => {
            ctx.setBadge(payload.nodeId, 'timing', {
              text: `${String(getEcsNodeExecState(payload.nodeId)?.durationMs ?? 0)}ms`,
              tone: 'ok',
              slot: 'footer'
            })
            ctx.setPreview(payload.nodeId, { text: 'Completed 1 image' })
          })
        ]
      })
    )

    // Reset spies after attach/register so we assert zero workflow dirtiness during execution
    undo.calls.mockClear()
    graph.setDirtyCanvas.mockClear()
    const propsBefore = JSON.stringify(node1.properties)

    notifyEcsExecutionEvent('execution:start', {
      docUid,
      promptId: 'p-1',
      at: 900
    })
    notifyEcsExecutionEvent('execution:nodeExecuting', {
      docUid,
      nodeId: nid(1),
      nodeType: 'KSampler',
      at: 1000
    })
    expect(getEcsNodeExecState(1)).toEqual({
      status: 'executing',
      startedAt: 1000
    })

    notifyEcsExecutionEvent('execution:nodeExecuted', {
      docUid,
      nodeId: nid(1),
      nodeType: 'KSampler',
      at: 1250,
      output: { images: ['out.png'] }
    })
    notifyEcsExecutionEvent('execution:afterRun', {
      docUid,
      promptIds: ['p-1'],
      at: 1300
    })

    expect(getEcsNodeExecState(1)).toEqual({
      status: 'executed',
      startedAt: 1000,
      finishedAt: 1250,
      durationMs: 250,
      output: { images: ['out.png'] }
    })
    expect(execSystemSpy).toHaveBeenCalledTimes(4)
    expect(getEcsNodeBadges(1)).toEqual([
      {
        key: 'pack:profiler:timing',
        packId: 'pack:profiler',
        badgeId: 'timing',
        spec: {
          text: '250ms',
          tone: 'ok',
          slot: 'footer'
        }
      }
    ])
    expect(getEcsNodePreview(1)).toEqual({ text: 'Completed 1 image' })

    // Execution events never dirty the workflow or invoke undo transactions
    expect(undo.calls).not.toHaveBeenCalled()
    expect(graph.setDirtyCanvas).not.toHaveBeenCalled()
    expect(JSON.stringify(node1.properties)).toBe(propsBefore)
  })

  it('audits presentCtx.requestEdit(reason, fn) in getDiagnostics() and applies the requested edit', () => {
    const runtime = getEcsExtensionRuntime()
    const { graph, node1 } = createMockGraph()
    const undo = createUndoTracker()
    runtime.attachGraph(graph, { runUndoTransaction: undo.runUndoTransaction })

    runtime.registerExtension(
      defineExtension({
        id: 'pack:auditor',
        systems: {
          present: [
            (ctx) => {
              const steps = ctx.get(nid(1), Widgets)?.steps
              if (typeof steps === 'number' && steps < 25) {
                ctx.requestEdit('clamp-min-steps', (cmd) => {
                  cmd.setWidgets(nid(1), { steps: 25 })
                })
              }
            }
          ]
        }
      })
    )

    // Requested edit ran and clamped steps 20 -> 25
    expect(node1.widgets?.[0]?.value).toBe(25)
    expect(runtime.world.get(nid(1), Widgets)?.steps).toBe(25)
    expect(undo.calls).toHaveBeenCalledWith(
      'ECS Audited Present Edit',
      undefined
    )

    const diagnostics = runtime.getDiagnostics()
    expect(diagnostics.auditedEdits).toHaveLength(1)
    expect(diagnostics.auditedEdits[0]).toMatchObject({
      packId: 'pack:auditor',
      reason: 'clamp-min-steps'
    })
    expect(typeof diagnostics.auditedEdits[0]?.tick).toBe('number')
    expect(typeof diagnostics.auditedEdits[0]?.timestamp).toBe('number')
  })

  it('cleanly removes all badges, presentation patches, menus, keybindings, and observers on unregisterExtension while leaving graph intact', () => {
    const runtime = getEcsExtensionRuntime()
    const { graph, node1 } = createMockGraph()
    runtime.attachGraph(graph)

    const execObserverSpy = vi.fn()
    runtime.registerExtension(
      defineExtension({
        id: 'pack:removable',
        menus: [
          {
            target: 'node',
            items: [{ id: 'inspect', label: 'Inspect Node' }]
          }
        ],
        keybindings: [
          {
            id: 'weight-up',
            shortcut: 'Ctrl+ArrowUp',
            scope: 'editor',
            applyText: (input) => ({
              text: `(${input.text}:1.1)`,
              selectionStart: 0,
              selectionEnd: input.text.length + 6
            })
          }
        ],
        observers: [observe('execution:nodeExecuted', execObserverSpy)],
        systems: {
          present: [
            (ctx) => {
              ctx.setBadge(nid(1), 'tag', { text: 'Active' })
              ctx.setWidgetUI(nid(1), 'steps', { state: 'disabled' })
              ctx.setNodeUI(nid(1), { fitHeight: true })
              ctx.setAppChrome({
                topBarBadges: [{ id: 'tb', text: 'Removable' }]
              })
            }
          ]
        }
      })
    )

    // Confirm everything is active prior to teardown
    expect(getEcsNodeBadges(1)).toHaveLength(1)
    expect(getEcsWidgetPresentation(1, 'steps')?.state).toBe('disabled')
    expect(getEcsNodePresentation(1).fitHeight).toBe(true)
    expect(getEcsAppChrome().topBarBadges).toHaveLength(1)
    expect(collectEcsMenuActions('node', { nodeId: 1 })).toHaveLength(1)
    expect(
      executeEcsTextKeybinding('Ctrl+ArrowUp', {
        text: 'cat',
        selectionStart: 0,
        selectionEnd: 3,
        nodeType: 'CLIPTextEncode'
      })?.text
    ).toBe('(cat:1.1)')

    const revBefore = getEcsRuntimeRevision()
    expect(runtime.unregisterExtension('pack:removable')).toBe(true)
    expect(getEcsRuntimeRevision()).toBeGreaterThan(revBefore)

    // All contributions removed cleanly
    expect(getEcsNodeBadges(1)).toEqual([])
    expect(getEcsWidgetPresentation(1, 'steps')).toBeUndefined()
    expect(getEcsNodePresentation(1)).toEqual({})
    expect(getEcsAppChrome()).toEqual({
      actionBarButtons: [],
      topBarBadges: [],
      sidebarTabs: []
    })
    expect(collectEcsMenuActions('node', { nodeId: 1 })).toEqual([])
    expect(
      executeEcsTextKeybinding('Ctrl+ArrowUp', {
        text: 'cat',
        selectionStart: 0,
        selectionEnd: 3,
        nodeType: 'CLIPTextEncode'
      })
    ).toBeUndefined()

    // Observer no longer fires
    notifyEcsExecutionEvent('execution:nodeExecuted', {
      docUid: runtime.world.docUid,
      nodeId: nid(1),
      output: {}
    })
    expect(execObserverSpy).not.toHaveBeenCalled()

    // Underlying host graph remains completely intact
    expect(graph.nodes).toHaveLength(2)
    expect(node1.title).toBe('Primary Sampler')
    expect(node1.widgets?.[0]?.value).toBe(20)
    expect(graph.links.size).toBe(1)
  })
})
