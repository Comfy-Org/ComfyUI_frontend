import { describe, expect, it, vi } from 'vitest'

import { t } from '@/platform/extApiEcs/schema'
import {
  ExecState,
  NodeMode,
  Selection,
  Slots,
  WORKSPACE,
  Widgets,
  defineComponent,
  defineNodeSpec
} from '@/platform/extApiEcs/tokens'
import type {
  DocumentUid,
  LinkId,
  NodeId,
  PendingNodeId
} from '@/platform/extApiEcs/types'
import {
  EcsCommandBuffer,
  EcsWorld,
  MAX_LOCAL_EDIT_PASSES,
  validateCommandBuffer
} from '@/platform/extApiEcs/world'

const nid = (id: string): NodeId => id as NodeId
const lid = (id: string): LinkId => id as LinkId

function makeNodeMeta(
  id: NodeId,
  type: string,
  opts?: { readonly title?: string; readonly selected?: boolean }
) {
  return {
    id,
    type,
    title: opts?.title ?? type,
    selected: opts?.selected ?? false
  }
}

describe('EcsWorld sparse component storage & monotonic tick change detection', () => {
  const TagComponent = defineComponent<{ readonly label: string }>('test:tag', {
    target: 'node',
    persist: true,
    schema: t.object({ label: t.string() })
  })

  const EphemeralFlag = defineComponent<boolean, false>('test:ephemeralFlag', {
    target: 'node',
    persist: false
  })

  it('tracks added, changed, and removed strictly per monotonic tick', () => {
    const world = new EcsWorld('doc:ticks' as DocumentUid)
    const n1 = nid('node-1')
    const n2 = nid('node-2')

    // Tick 1: add TagComponent to n1
    expect(world.beginTick()).toBe(1)
    world.addNode(n1, makeNodeMeta(n1, 'KSampler'))
    world.addNode(n2, makeNodeMeta(n2, 'KSampler'))

    expect(world.set(n1, TagComponent, { label: 'initial' })).toBe(true)
    expect(world.has(n1, TagComponent)).toBe(true)
    expect(world.has(n2, TagComponent)).toBe(false)
    expect(world.get(n1, TagComponent)).toEqual({ label: 'initial' })

    expect(world.added(TagComponent)).toEqual([n1])
    expect(world.changed(TagComponent)).toEqual([n1])
    expect(world.removed(TagComponent)).toEqual([])

    // Tick 2: no-op write with structurally equal value does NOT trigger added/changed
    expect(world.beginTick()).toBe(2)
    expect(world.added(TagComponent)).toEqual([])
    expect(world.changed(TagComponent)).toEqual([])
    expect(world.set(n1, TagComponent, { label: 'initial' })).toBe(false)
    expect(world.changed(TagComponent)).toEqual([])

    // Tick 3: updating existing component fires changed() ONLY, NOT added()
    expect(world.beginTick()).toBe(3)
    expect(world.set(n1, TagComponent, { label: 'updated' })).toBe(true)
    expect(world.added(TagComponent)).toEqual([])
    expect(world.changed(TagComponent)).toEqual([n1])
    expect(world.removed(TagComponent)).toEqual([])

    // Also add ephemeral component on n2 to verify persisted-only reporting
    world.set(n2, EphemeralFlag, true)
    const persistedChanges = world.getChangedPersistedEntries()
    expect(persistedChanges).toEqual([
      {
        componentId: TagComponent.id,
        entity: n1,
        value: { label: 'updated' },
        added: false
      }
    ])

    // Tick 4: deleting component fires removed() and removes value
    expect(world.beginTick()).toBe(4)
    expect(world.set(n1, TagComponent, undefined)).toBe(true)
    expect(world.has(n1, TagComponent)).toBe(false)
    expect(world.get(n1, TagComponent)).toBeUndefined()
    expect(world.added(TagComponent)).toEqual([])
    expect(world.changed(TagComponent)).toEqual([])
    expect(world.removed(TagComponent)).toEqual([n1])

    // Tick 5: removed() clears automatically on the next tick
    expect(world.beginTick()).toBe(5)
    expect(world.removed(TagComponent)).toEqual([])
  })

  it('clears a same-tick removal if the component is re-added on the same tick', () => {
    const world = new EcsWorld()
    const n1 = nid('node-readd')

    world.beginTick()
    world.addNode(n1, makeNodeMeta(n1, 'KSampler'))
    world.set(n1, TagComponent, { label: 'v1' })

    world.beginTick()
    world.set(n1, TagComponent, undefined)
    expect(world.removed(TagComponent)).toEqual([n1])

    world.set(n1, TagComponent, { label: 'v2' })
    expect(world.removed(TagComponent)).toEqual([])
    expect(world.added(TagComponent)).toEqual([n1])
    expect(world.changed(TagComponent)).toEqual([n1])
    expect(world.get(n1, TagComponent)).toEqual({ label: 'v2' })
  })

  it('filters NodeSpec widget lookup and added/changed strictly to nodes of spec.type', () => {
    const VideoExport = defineNodeSpec('VideoExport', {
      format: t.enum(['mp4', 'webm', 'gif']),
      crf: t.number({ min: 0, max: 51 })
    })

    const world = new EcsWorld()
    const videoNode = nid('video-1')
    const samplerNode = nid('sampler-1')
    const impostorNode = nid('impostor-1')

    // Tick 1: add widgets to VideoExport, KSampler (different shape), and OtherExporter (same shape, different type)
    world.beginTick()
    world.addNode(videoNode, makeNodeMeta(videoNode, 'VideoExport'))
    world.addNode(samplerNode, makeNodeMeta(samplerNode, 'KSampler'))
    world.addNode(impostorNode, makeNodeMeta(impostorNode, 'OtherExporter'))

    world.set(videoNode, Widgets, { format: 'mp4', crf: 18 })
    world.set(samplerNode, Widgets, { steps: 20, cfg: 7.5 })
    world.set(impostorNode, Widgets, { format: 'mp4', crf: 18 })

    const reader = world.createWorldReader()

    // Lookup returns typed widgets only for VideoExport
    expect(reader.get(videoNode, VideoExport.widgets)).toEqual({
      format: 'mp4',
      crf: 18
    })
    expect(reader.get(samplerNode, VideoExport.widgets)).toBeUndefined()
    expect(reader.get(impostorNode, VideoExport.widgets)).toBeUndefined()

    // added() and changed() filter strictly to nodes of spec.type
    expect(reader.added(VideoExport.widgets)).toEqual([videoNode])
    expect(reader.changed(VideoExport.widgets)).toEqual([videoNode])

    // Tick 2: mutate all three nodes' widgets; changed(spec.widgets) returns only videoNode
    world.beginTick()
    world.set(videoNode, Widgets, { format: 'webm', crf: 24 })
    world.set(samplerNode, Widgets, { steps: 30, cfg: 7.5 })
    world.set(impostorNode, Widgets, { format: 'webm', crf: 24 })

    expect(reader.added(VideoExport.widgets)).toEqual([])
    expect(reader.changed(VideoExport.widgets)).toEqual([videoNode])
  })

  it('queries accurate node sets by type, spec, selection, and component filters', () => {
    const VideoExport = defineNodeSpec('VideoExport', {
      format: t.enum(['mp4', 'webm']),
      crf: t.number({ min: 0, max: 51 })
    })

    const world = new EcsWorld()
    const v1 = nid('v1')
    const v2 = nid('v2')
    const k1 = nid('k1')
    const c1 = nid('c1')

    world.beginTick()
    world.addNode(v1, makeNodeMeta(v1, 'VideoExport', { selected: true }))
    world.addNode(v2, makeNodeMeta(v2, 'VideoExport', { selected: false }))
    world.addNode(k1, makeNodeMeta(k1, 'KSampler', { selected: true }))
    world.addNode(c1, makeNodeMeta(c1, 'CLIPTextEncode', { selected: false }))

    world.set(WORKSPACE, Selection, { nodeIds: [v1, k1], groupIds: [] })
    world.set(v1, TagComponent, { label: 'export' })
    world.set(k1, TagComponent, { label: 'sampler' })

    expect(world.query()).toEqual([v1, v2, k1, c1])
    expect(world.query({ type: 'VideoExport' })).toEqual([v1, v2])
    expect(world.query({ type: ['VideoExport', 'KSampler'] })).toEqual([
      v1,
      v2,
      k1
    ])
    expect(world.query({ spec: VideoExport })).toEqual([v1, v2])
    expect(world.query({ spec: VideoExport, selected: true })).toEqual([v1])
    expect(world.query({ with: [TagComponent] })).toEqual([v1, k1])
    expect(
      world.query({ type: 'VideoExport', without: [TagComponent] })
    ).toEqual([v2])

    world.beginTick()
    world.set(v2, Widgets, { format: 'mp4', crf: 20 })
    expect(world.query({ changed: [Widgets] })).toEqual([v2])
  })
})

describe('Deferred EcsCommandBuffer & validateCommandBuffer', () => {
  const VideoExport = defineNodeSpec('VideoExport', {
    format: t.enum(['mp4', 'webm']),
    crf: t.number({ min: 0, max: 51 })
  })

  it('issues deterministic PendingNodeIds accepted by downstream ops and preserves coalesceKey', () => {
    const world = new EcsWorld()
    const existing = nid('existing-1')
    world.beginTick()
    world.addNode(existing, makeNodeMeta(existing, 'LoadImage'))

    const cmd = new EcsCommandBuffer()
    const p1 = cmd.spawnNode(VideoExport, {
      position: [100, 200],
      title: 'Export Clip',
      widgets: { format: 'mp4', crf: 18 }
    })
    const p2 = cmd.spawnNode('PreviewImage', { position: [400, 200] })

    expect(p1).toBe('pending:1')
    expect(p2).toBe('pending:2')

    cmd.setWidgets(p1, { crf: 22 }, { coalesceKey: 'slider:crf' })
    cmd.addInput(p1, { name: 'audio', type: 'AUDIO', label: 'Audio' })
    cmd.connect({ nodeId: existing, slot: 0 }, { nodeId: p1, slot: 'images' })
    cmd.connect({ nodeId: p1, slot: 0 }, { nodeId: p2, slot: 0 })
    cmd.setMode(p1, 'bypass')

    const validation = validateCommandBuffer(world, cmd.ops)
    expect(validation).toEqual({ ok: true })

    const setWidgetsOp = cmd.ops.find((op) => op.type === 'setWidgets')
    expect(setWidgetsOp).toEqual({
      type: 'setWidgets',
      nodeId: p1,
      patch: { crf: 22 },
      coalesceKey: 'slider:crf'
    })
  })

  it('rejects unknown target nodes, invalid PendingNodeIds, duplicate slots, and non-existent slot removals before mutating world', () => {
    const world = new EcsWorld()
    const n1 = nid('node-1')
    const n2 = nid('node-2')

    world.beginTick()
    world.addNode(n1, makeNodeMeta(n1, 'KSampler'))
    world.addNode(n2, makeNodeMeta(n2, 'VAEDecode'))
    world.set(n1, Widgets, { steps: 20 })
    world.set(n1, Slots, {
      inputs: [
        {
          name: 'model',
          type: 'MODEL',
          isConnected: false,
          linkIds: []
        }
      ],
      outputs: []
    })
    world.setLink({
      id: lid('link-1'),
      originId: n1,
      originSlot: 0,
      targetId: n2,
      targetSlot: 0,
      type: 'LATENT'
    })

    // 1. Unknown target node
    const unknownTarget = new EcsCommandBuffer()
    unknownTarget.setWidgets(n1, { steps: 30 })
    unknownTarget.setMode(nid('ghost-node'), 'mute')
    const resUnknown = validateCommandBuffer(world, unknownTarget.ops)
    expect(resUnknown.ok).toBe(false)
    if (!resUnknown.ok) {
      expect(resUnknown.code).toBe('NODE_NOT_FOUND')
    }

    // 2. Invalid / unspawned PendingNodeId
    const invalidPending = new EcsCommandBuffer()
    invalidPending.setWidgets('pending:99' as PendingNodeId, { steps: 10 })
    const resInvalidPending = validateCommandBuffer(world, invalidPending.ops)
    expect(resInvalidPending.ok).toBe(false)
    if (!resInvalidPending.ok) {
      expect(resInvalidPending.code).toBe('NODE_NOT_FOUND')
    }

    // 3. PendingNodeId used BEFORE spawnNode
    const outOfOrderPending = new EcsCommandBuffer()
    outOfOrderPending.setMode('pending:1' as PendingNodeId, 'bypass')
    outOfOrderPending.spawnNode('KSampler')
    const resOutOfOrder = validateCommandBuffer(world, outOfOrderPending.ops)
    expect(resOutOfOrder.ok).toBe(false)
    if (!resOutOfOrder.ok) {
      expect(resOutOfOrder.code).toBe('NODE_NOT_FOUND')
    }

    // 4. Duplicate input slot name (already exists on node)
    const duplicateExistingSlot = new EcsCommandBuffer()
    duplicateExistingSlot.addInput(n1, { name: 'model', type: 'MODEL' })
    const resDupExisting = validateCommandBuffer(
      world,
      duplicateExistingSlot.ops
    )
    expect(resDupExisting.ok).toBe(false)

    // 5. Duplicate input slot name added twice in the same buffer
    const duplicateBufferSlot = new EcsCommandBuffer()
    const pNew = duplicateBufferSlot.spawnNode('DynamicNode')
    duplicateBufferSlot.addInput(pNew, { name: 'extra_1', type: 'IMAGE' })
    duplicateBufferSlot.addInput(pNew, { name: 'extra_1', type: 'IMAGE' })
    const resDupBuffer = validateCommandBuffer(world, duplicateBufferSlot.ops)
    expect(resDupBuffer.ok).toBe(false)

    // 6. Removing a non-existent input slot
    const removeMissingSlot = new EcsCommandBuffer()
    removeMissingSlot.removeInput(n1, 'does_not_exist')
    const resMissingSlot = validateCommandBuffer(world, removeMissingSlot.ops)
    expect(resMissingSlot.ok).toBe(false)

    // 7. Removing the same slot twice in one buffer
    const removeTwice = new EcsCommandBuffer()
    removeTwice.removeInput(n1, 'model')
    removeTwice.removeInput(n1, 'model')
    const resRemoveTwice = validateCommandBuffer(world, removeTwice.ops)
    expect(resRemoveTwice.ok).toBe(false)

    // Verify world state was never mutated by any failed validation
    expect(world.nodes.size).toBe(2)
    expect(world.get(n1, Widgets)).toEqual({ steps: 20 })
    expect(world.get(n1, Slots)?.inputs.map((s) => s.name)).toEqual(['model'])
    expect(world.getLinks()).toHaveLength(1)
  })
})

describe('Runtime phase-lock enforcement (PresentCtx & ExecCtx)', () => {
  const CustomPersisted = defineComponent<{ readonly note: string }>(
    'test:customPersisted',
    {
      target: 'node',
      persist: true,
      schema: t.object({ note: t.string() })
    }
  )

  const CustomEphemeral = defineComponent<
    { readonly highlight: boolean },
    false
  >('test:customEphemeral', {
    target: 'node',
    persist: false
  })

  it('throws an explicit runtime error when PresentCtx.set receives a persist:true token', () => {
    const world = new EcsWorld()
    const n1 = nid('node-present-lock')
    world.beginTick()
    world.addNode(n1, makeNodeMeta(n1, 'KSampler'))

    const presentCtx = world.createPresentCtx('pack:untyped-js')

    // Ephemeral tokens work cleanly
    presentCtx.set(n1, CustomEphemeral, { highlight: true })
    expect(world.get(n1, CustomEphemeral)).toEqual({ highlight: true })

    // Untyped JS callers bypassing TS compile locks hit the runtime guard
    expect(() => {
      presentCtx.set(n1, NodeMode as never, 'mute' as never)
    }).toThrowError(
      /PresentCtx\.set\(\) forbids persisted component "comfy:nodeMode"/
    )

    expect(() => {
      presentCtx.set(n1, CustomPersisted as never, { note: 'illegal' } as never)
    }).toThrowError(
      /PresentCtx\.set\(\) forbids persisted component "test:customPersisted"/
    )

    expect(() => {
      presentCtx.set(n1, Widgets as never, { steps: 99 } as never)
    }).toThrowError(/Use ctx\.requestEdit\(\) instead/)

    // Persisted components remain untouched
    expect(world.has(n1, NodeMode)).toBe(false)
    expect(world.has(n1, CustomPersisted)).toBe(false)
    expect(world.has(n1, Widgets)).toBe(false)
  })

  it('throws an explicit runtime error when ExecCtx.set receives a persist:true token', () => {
    const world = new EcsWorld()
    const n1 = nid('node-exec-lock')
    world.beginTick()
    world.addNode(n1, makeNodeMeta(n1, 'KSampler'))

    const execCtx = world.createExecCtx('pack:untyped-exec')

    // Ephemeral tokens work cleanly
    execCtx.set(n1, ExecState, { status: 'executing', startedAt: 1234 })
    expect(world.get(n1, ExecState)).toEqual({
      status: 'executing',
      startedAt: 1234
    })

    // Persisted tokens throw at runtime
    expect(() => {
      execCtx.set(n1, NodeMode as never, 'bypass' as never)
    }).toThrowError(
      /ExecCtx\.set\(\) forbids persisted component "comfy:nodeMode"/
    )

    expect(() => {
      execCtx.set(n1, CustomPersisted as never, { note: 'illegal' } as never)
    }).toThrowError(
      /ExecCtx\.set\(\) forbids persisted component "test:customPersisted"/
    )

    expect(world.has(n1, NodeMode)).toBe(false)
    expect(world.has(n1, CustomPersisted)).toBe(false)
  })

  it('permits persisted component writes in LoadCtx and EditCtx', () => {
    const world = new EcsWorld()
    const n1 = nid('node-persisted-ok')
    world.beginTick()
    world.addNode(n1, makeNodeMeta(n1, 'KSampler'))

    const loadCtx = world.createLoadCtx()
    loadCtx.set(n1, CustomPersisted, { note: 'migrated' })
    expect(world.get(n1, CustomPersisted)).toEqual({ note: 'migrated' })

    const editCtx = world.createEditCtx('local')
    editCtx.set(n1, NodeMode, 'bypass')
    expect(world.get(n1, NodeMode)).toBe('bypass')
  })
})

describe('Bounded re-entry guard (MAX_LOCAL_EDIT_PASSES)', () => {
  it('allows up to MAX_LOCAL_EDIT_PASSES (4) passes and halts oscillation on pass 5 with a warning', () => {
    expect(MAX_LOCAL_EDIT_PASSES).toBe(4)

    const warnSpy = vi.mocked(console.warn)
    warnSpy.mockClear()
    const world = new EcsWorld()
    const n1 = nid('oscillator')
    world.beginTick()
    world.addNode(n1, makeNodeMeta(n1, 'Oscillator'))

    let value = 'A'
    let executedPasses = 0

    // Simulate two systems ping-ponging a widget value on each local edit pass
    while (world.tryEnterLocalEditPass()) {
      executedPasses += 1
      value = value === 'A' ? 'B' : 'A'
      world.set(n1, Widgets, { toggle: value })
    }

    expect(executedPasses).toBe(4)
    expect(world.getLocalEditPassCount()).toBe(4)
    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy.mock.calls[0][0]).toMatch(/Bounded re-entry limit \(4\)/)

    // A subsequent 6th attempt remains blocked until reset
    expect(world.tryEnterLocalEditPass()).toBe(false)
    expect(warnSpy).toHaveBeenCalledTimes(2)

    // Resetting for the next commit allows passes again
    world.resetLocalEditPassCount()
    expect(world.getLocalEditPassCount()).toBe(0)
    expect(world.tryEnterLocalEditPass()).toBe(true)
    expect(world.getLocalEditPassCount()).toBe(1)
  })
})
