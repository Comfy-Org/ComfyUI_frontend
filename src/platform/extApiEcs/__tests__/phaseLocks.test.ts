import { describe, expect, it } from 'vitest'

import { t } from '@/platform/extApiEcs/schema'
import type { Infer } from '@/platform/extApiEcs/schema'
import {
  ActionBar,
  AppChrome,
  Assets,
  Dialog,
  ExecState,
  GroupBounds,
  GroupMembers,
  Groups,
  LegacyProperties,
  Links,
  Models,
  NodeBadge,
  NodeBounds,
  NodeMeta,
  NodeMode,
  NodePresentation,
  NodePreview,
  QueueStatus,
  RemoteConfig,
  Selection,
  Settings,
  Slots,
  Storage,
  Toast,
  TopBarBadges,
  WORKSPACE,
  WidgetMeta,
  WidgetPresentation,
  Widgets,
  defineComponent,
  defineNodeSpec
} from '@/platform/extApiEcs/tokens'
import type {
  ComponentTarget,
  ComponentToken,
  EditCtx,
  ExecCtx,
  GroupId,
  LoadCtx,
  NodeId,
  PresentCtx,
  ResourceToken
} from '@/platform/extApiEcs/types'

describe('defineNodeSpec', () => {
  it('produces a frozen phantom-typed NodeSpec from a field shape', () => {
    const VideoExport = defineNodeSpec('VideoExport', {
      format: t.enum(['mp4', 'webm', 'gif']),
      fps: t.number({ min: 1, max: 120 }),
      loop: t.boolean()
    })

    expect(Object.isFrozen(VideoExport)).toBe(true)
    expect(Object.isFrozen(VideoExport.widgets)).toBe(true)
    expect(VideoExport.type).toBe('VideoExport')
    expect(VideoExport.widgets.id).toBe('comfy:widgets')
    expect(VideoExport.widgets.target).toBe('node')
    expect(VideoExport.widgets.persist).toBe(true)
    expect(VideoExport.widgets.schema).toBe(VideoExport.schema)

    expect(
      VideoExport.schema?.parse({ format: 'mp4', fps: 24, loop: true })
    ).toEqual({
      ok: true,
      value: { format: 'mp4', fps: 24, loop: true }
    })
    expect(
      VideoExport.schema?.parse({ format: 'avi', fps: 24, loop: true })
    ).toEqual({
      ok: false,
      error: 'Expected one of: mp4, webm, gif',
      path: ['format']
    })
  })

  it('produces a NodeSpec from an explicit t.object schema', () => {
    const schema = t.object({
      seed: t.number({ min: 0 }),
      steps: t.number({ min: 1, max: 150 })
    })
    const Sampler = defineNodeSpec('KSampler', schema)

    expect(Sampler.type).toBe('KSampler')
    expect(Sampler.widgets.id).toBe('comfy:widgets')
    expect(Sampler.widgets.target).toBe('node')
    expect(Sampler.widgets.persist).toBe(true)
    expect(Sampler.schema).toBe(schema)
    expect(Sampler.widgets.schema).toBe(schema)
  })
})

describe('compile-time phase locks and phantom NodeId typing', () => {
  const PersistedNodeComponent = defineComponent<{ readonly label: string }>(
    'test:persistedNode',
    {
      target: 'node',
      persist: true,
      schema: t.object({ label: t.string() })
    }
  )

  const EphemeralNodeComponent = defineComponent<
    { readonly active: boolean },
    false
  >('test:ephemeralNode', {
    target: 'node',
    persist: false
  })

  const WorkspaceOnlyComponent = defineComponent<
    { readonly zoom: number },
    false,
    'workspace'
  >('test:workspaceOnly', {
    target: 'workspace',
    persist: false
  })

  const VideoExportSchemaObj = t.object({
    format: t.enum(['mp4', 'webm', 'gif']),
    fps: t.number({ min: 1, max: 120 })
  })
  type VideoExportSchema = Infer<typeof VideoExportSchemaObj>
  const VideoExportSpec = defineNodeSpec('VideoExport', VideoExportSchemaObj)

  it('locks PresentCtx.set to ephemeral components while rejecting persisted components', () => {
    const verifyPresentLock = (ctx: PresentCtx, nodeId: NodeId) => {
      // Ephemeral components compile cleanly
      ctx.set(nodeId, EphemeralNodeComponent, { active: true })
      ctx.set(nodeId, ExecState, { status: 'idle' })
      ctx.set(WORKSPACE, Selection, { nodeIds: [nodeId], groupIds: [] })
      ctx.set(WORKSPACE, WorkspaceOnlyComponent, { zoom: 1.5 })

      // @ts-expect-error -- PresentCtx forbids writing persisted built-in components
      ctx.set(nodeId, NodeMode, 'mute')
      // @ts-expect-error -- PresentCtx forbids writing persisted custom components
      ctx.set(nodeId, PersistedNodeComponent, { label: 'blocked' })
      // @ts-expect-error -- PresentCtx forbids writing persisted workspace components
      ctx.set(WORKSPACE, Groups, { groups: [] })
    }

    expect(typeof verifyPresentLock).toBe('function')
  })

  it('locks ExecCtx.set to ephemeral components while rejecting persisted components', () => {
    const verifyExecLock = (ctx: ExecCtx, nodeId: NodeId) => {
      // Ephemeral components compile cleanly
      ctx.set(nodeId, EphemeralNodeComponent, { active: true })
      ctx.set(nodeId, ExecState, { status: 'executing', startedAt: 100 })
      ctx.set(nodeId, NodePreview, { text: 'Running' })

      // @ts-expect-error -- ExecCtx forbids writing persisted built-in components
      ctx.set(nodeId, NodeMode, 'bypass')
      // @ts-expect-error -- ExecCtx forbids writing persisted custom components
      ctx.set(nodeId, PersistedNodeComponent, { label: 'blocked' })
      // @ts-expect-error -- ExecCtx forbids writing persisted group components
      ctx.set('group-1' as GroupId, GroupBounds, {
        x: 0,
        y: 0,
        width: 100,
        height: 100,
        title: 'G'
      })
    }

    expect(typeof verifyExecLock).toBe('function')
  })

  it('allows persisted writes in LoadCtx and EditCtx', () => {
    const verifyPersistedPhases = (
      loadCtx: LoadCtx,
      editCtx: EditCtx,
      nodeId: NodeId
    ) => {
      loadCtx.set(nodeId, PersistedNodeComponent, { label: 'migrated' })
      loadCtx.set(nodeId, EphemeralNodeComponent, { active: false })
      editCtx.set(nodeId, PersistedNodeComponent, { label: 'edited' })
      editCtx.set(nodeId, NodeMode, 'always')
      editCtx.set(nodeId, EphemeralNodeComponent, { active: true })
    }

    expect(typeof verifyPersistedPhases).toBe('function')
  })

  it('rejects entity-target mismatches in get() and set()', () => {
    const verifyTargetLocks = (
      editCtx: EditCtx,
      presentCtx: PresentCtx,
      nodeId: NodeId,
      groupId: GroupId
    ) => {
      // Matching targets compile cleanly
      editCtx.get(nodeId, PersistedNodeComponent)
      editCtx.get(groupId, GroupBounds)
      editCtx.get(WORKSPACE, WorkspaceOnlyComponent)

      // @ts-expect-error -- GroupId cannot read a node-only component
      editCtx.get(groupId, PersistedNodeComponent)
      // @ts-expect-error -- GroupId cannot read a built-in node-only component
      editCtx.get(groupId, NodeMode)
      // @ts-expect-error -- NodeId cannot read a workspace-only component
      editCtx.get(nodeId, WorkspaceOnlyComponent)
      // @ts-expect-error -- WorkspaceEntityId cannot read a group-only component
      editCtx.get(WORKSPACE, GroupBounds)

      // @ts-expect-error -- NodeId cannot write a workspace-only component in EditCtx
      editCtx.set(nodeId, WorkspaceOnlyComponent, { zoom: 2 })
      // @ts-expect-error -- NodeId cannot write a workspace-only component in PresentCtx
      presentCtx.set(nodeId, WorkspaceOnlyComponent, { zoom: 2 })
      // @ts-expect-error -- GroupId cannot write a node-only component
      presentCtx.set(groupId, EphemeralNodeComponent, { active: true })
      // @ts-expect-error -- NodeId cannot write a group-only component
      presentCtx.set(nodeId, GroupMembers, { nodeIds: [nodeId] })
    }

    expect(typeof verifyTargetLocks).toBe('function')
  })

  it('flows phantom NodeId<VideoExportSchema> into setWidgets and rejects invalid literals', () => {
    const verifyPhantomNodeId = (
      ctx: EditCtx,
      typedNodeId: NodeId<VideoExportSchema>
    ) => {
      // Phantom NodeId<S> flows into ctx.cmd.setWidgets with strict patch typing
      ctx.cmd.setWidgets(typedNodeId, { format: 'mp4' })
      ctx.cmd.setWidgets(typedNodeId, { format: 'webm', fps: 60 })

      // @ts-expect-error -- 'avi' is not in VideoExportSchema['format']
      ctx.cmd.setWidgets(typedNodeId, { format: 'avi' })

      // @ts-expect-error -- fps expects number, not string
      ctx.cmd.setWidgets(typedNodeId, { fps: '60' })

      // Phantom NodeId<S> obtained from spec query also preserves strict typing
      const queried = ctx.query({ spec: VideoExportSpec })
      const first = queried[0]
      if (first) {
        ctx.cmd.setWidgets(first, { format: 'gif' })
        // @ts-expect-error -- queried NodeId<VideoExportSchema> rejects 'avi'
        ctx.cmd.setWidgets(first, { format: 'avi' })

        // Remains assignable to plain NodeId for generic node APIs
        const plainId: NodeId = first
        ctx.get(plainId, NodeMeta)
        const widgets = ctx.get(first, VideoExportSpec.widgets)
        const fmt: 'mp4' | 'webm' | 'gif' | undefined = widgets?.format
        void fmt
      }

      // PendingNodeId<S> from spawnNode(spec) also enforces widget typing
      const pending = ctx.cmd.spawnNode(VideoExportSpec, {
        widgets: { format: 'mp4', fps: 30 }
      })
      ctx.cmd.setWidgets(pending, { format: 'webm' })
      // @ts-expect-error -- PendingNodeId<VideoExportSchema> rejects 'avi'
      ctx.cmd.setWidgets(pending, { format: 'avi' })
    }

    expect(typeof verifyPhantomNodeId).toBe('function')
  })
})

describe('built-in ECS token contracts', () => {
  interface ExpectedComponentSpec {
    readonly name: string
    readonly token: ComponentToken<unknown>
    readonly id: string
    readonly target: ComponentTarget
    readonly persist: boolean
  }

  const BUILTIN_COMPONENTS: readonly ExpectedComponentSpec[] = [
    {
      name: 'Widgets',
      token: Widgets,
      id: 'comfy:widgets',
      target: 'node',
      persist: true
    },
    {
      name: 'Slots',
      token: Slots,
      id: 'comfy:slots',
      target: 'node',
      persist: true
    },
    {
      name: 'Links',
      token: Links,
      id: 'comfy:links',
      target: 'node',
      persist: true
    },
    {
      name: 'NodeMeta',
      token: NodeMeta,
      id: 'comfy:nodeMeta',
      target: 'node',
      persist: true
    },
    {
      name: 'NodeMode',
      token: NodeMode,
      id: 'comfy:nodeMode',
      target: 'node',
      persist: true
    },
    {
      name: 'NodeBadge',
      token: NodeBadge,
      id: 'comfy:nodeBadge',
      target: 'node',
      persist: false
    },
    {
      name: 'WidgetPresentation',
      token: WidgetPresentation,
      id: 'comfy:widgetPresentation',
      target: 'node',
      persist: false
    },
    {
      name: 'NodePresentation',
      token: NodePresentation,
      id: 'comfy:nodePresentation',
      target: 'node',
      persist: false
    },
    {
      name: 'WidgetMeta',
      token: WidgetMeta,
      id: 'comfy:widgetMeta',
      target: 'node',
      persist: false
    },
    {
      name: 'NodeBounds',
      token: NodeBounds,
      id: 'comfy:nodeBounds',
      target: 'node',
      persist: true
    },
    {
      name: 'NodePreview',
      token: NodePreview,
      id: 'comfy:nodePreview',
      target: 'node',
      persist: false
    },
    {
      name: 'LegacyProperties',
      token: LegacyProperties,
      id: 'comfy:legacyProperties',
      target: 'node',
      persist: true
    },
    {
      name: 'Groups',
      token: Groups,
      id: 'comfy:groups',
      target: 'workspace',
      persist: true
    },
    {
      name: 'GroupBounds',
      token: GroupBounds,
      id: 'comfy:groupBounds',
      target: 'group',
      persist: true
    },
    {
      name: 'GroupMembers',
      token: GroupMembers,
      id: 'comfy:groupMembers',
      target: 'group',
      persist: false
    },
    {
      name: 'AppChrome',
      token: AppChrome,
      id: 'comfy:appChrome',
      target: 'workspace',
      persist: false
    },
    {
      name: 'ActionBar',
      token: ActionBar,
      id: 'comfy:actionBar',
      target: 'workspace',
      persist: false
    },
    {
      name: 'TopBarBadges',
      token: TopBarBadges,
      id: 'comfy:topBarBadges',
      target: 'workspace',
      persist: false
    },
    {
      name: 'Selection',
      token: Selection,
      id: 'comfy:selection',
      target: 'workspace',
      persist: false
    },
    {
      name: 'ExecState',
      token: ExecState,
      id: 'comfy:execState',
      target: 'node',
      persist: false
    }
  ]

  interface ExpectedResourceSpec {
    readonly name: string
    readonly token: ResourceToken<unknown>
    readonly id: string
  }

  const BUILTIN_RESOURCES: readonly ExpectedResourceSpec[] = [
    { name: 'Settings', token: Settings, id: 'comfy:settings' },
    { name: 'Models', token: Models, id: 'comfy:models' },
    { name: 'Assets', token: Assets, id: 'comfy:assets' },
    { name: 'QueueStatus', token: QueueStatus, id: 'comfy:queueStatus' },
    { name: 'Toast', token: Toast, id: 'comfy:toast' },
    { name: 'Dialog', token: Dialog, id: 'comfy:dialog' },
    { name: 'Storage', token: Storage, id: 'comfy:storage' },
    { name: 'RemoteConfig', token: RemoteConfig, id: 'comfy:remoteConfig' }
  ]

  it('defines all 20 built-in component tokens with expected id, target, persist, and immutability', () => {
    expect(BUILTIN_COMPONENTS).toHaveLength(20)

    const ids = new Set<string>()
    for (const spec of BUILTIN_COMPONENTS) {
      expect(spec.token.id).toBe(spec.id)
      expect(spec.token.target).toBe(spec.target)
      expect(spec.token.persist).toBe(spec.persist)
      expect(Object.isFrozen(spec.token)).toBe(true)
      ids.add(spec.token.id)
    }

    expect(ids.size).toBe(20)
    expect(WORKSPACE).toBe('__workspace__')
  })

  it('provides expected defaults and schema validation on built-in components', () => {
    expect(Widgets.defaultValue?.()).toEqual({})
    expect(Slots.defaultValue?.()).toEqual({ inputs: [], outputs: [] })
    expect(Links.defaultValue?.()).toEqual({ incoming: [], outgoing: [] })
    expect(NodeMeta.defaultValue).toBeUndefined()
    expect(NodeMode.defaultValue?.()).toBe('always')
    expect(NodeMode.schema?.parse('bypass')).toEqual({
      ok: true,
      value: 'bypass'
    })
    expect(NodeMode.schema?.parse('invalid')).toEqual({
      ok: false,
      error: 'Expected one of: always, mute, bypass, never'
    })
    expect(NodeBadge.defaultValue?.()).toEqual({})
    expect(WidgetPresentation.defaultValue?.()).toEqual({})
    expect(NodePresentation.defaultValue?.()).toEqual({})
    expect(WidgetMeta.defaultValue?.()).toEqual({ widgets: [] })
    expect(NodeBounds.defaultValue).toBeUndefined()
    expect(NodePreview.defaultValue?.()).toEqual({})
    expect(LegacyProperties.defaultValue?.()).toEqual({})
    expect(Groups.defaultValue?.()).toEqual({ groups: [] })
    expect(GroupBounds.defaultValue).toBeUndefined()
    expect(GroupMembers.defaultValue?.()).toEqual({ nodeIds: [] })
    expect(AppChrome.defaultValue?.()).toEqual({})
    expect(ActionBar.defaultValue?.()).toEqual([])
    expect(TopBarBadges.defaultValue?.()).toEqual([])
    expect(Selection.defaultValue?.()).toEqual({ nodeIds: [], groupIds: [] })
    expect(ExecState.defaultValue?.()).toEqual({ status: 'idle' })
  })

  it('defines all 8 built-in resource tokens with expected unique ids and immutability', () => {
    expect(BUILTIN_RESOURCES).toHaveLength(8)

    const ids = new Set<string>()
    for (const spec of BUILTIN_RESOURCES) {
      expect(spec.token.id).toBe(spec.id)
      expect(Object.isFrozen(spec.token)).toBe(true)
      ids.add(spec.token.id)
    }

    expect(ids.size).toBe(8)
  })
})
