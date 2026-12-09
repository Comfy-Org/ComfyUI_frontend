import { assert, describe, expect, it } from 'vitest'

import { t } from '@/platform/extApi/schema'
import {
  createTestDocument,
  createTestExtApiHost
} from '@/platform/extApi/__tests__/testing'
import {
  defineComponent,
  defineSetting,
  defineStorage
} from '@/platform/extApi/tokens'
import type {
  NodeId,
  PackId,
  PromptTransformDefinition
} from '@/platform/extApi/types'

interface PresetEntry {
  name: string
  value: string
  category?: string
}

const PRESET_SCHEMA = t.object({
  name: t.string(),
  value: t.string(),
  category: t.optional(t.string())
})

const PRESET_STORAGE = defineStorage<readonly PresetEntry[]>(
  'presets/list.json',
  t.array(PRESET_SCHEMA),
  { default: [] }
)

const SINGLE_PRESET_STORAGE = defineStorage<PresetEntry>(
  'presets/active.json',
  PRESET_SCHEMA,
  { default: { name: 'default', value: 'masterpiece' } }
)

const VHS_LEGACY_COMPONENT = defineComponent('vhs.migratedConfig', {
  target: 'node',
  persist: true,
  schema: t.object({
    preset: t.string(),
    note: t.optional(t.string())
  }),
  migrateLegacy: (legacy) =>
    typeof legacy.vhs_preset === 'string'
      ? { preset: legacy.vhs_preset }
      : undefined
})

const SHOW_TIMING_SETTING = defineSetting(
  'timing.showBadge',
  t.boolean({ default: true })
)

describe('Proposal H 6-pack empirical gap closures', () => {
  it('P0-1: WidgetBinding.setValue forwards coalesceKey to coalesce drag/slider gestures into one undo step', () => {
    const harness = createTestExtApiHost({
      nodes: [
        {
          id: 'n:slider',
          type: 'LoraLoader',
          widgets: [{ name: 'strength', type: 'number', value: 0.5 }]
        }
      ]
    })

    const nodeId = 'n:slider' as NodeId
    const binding = harness.createWidgetBinding(nodeId, 'strength')

    expect(binding.setValue(0.6, { coalesceKey: 'lora:drag:strength' })).toBe(
      true
    )
    expect(binding.setValue(0.75, { coalesceKey: 'lora:drag:strength' })).toBe(
      true
    )
    expect(binding.setValue(0.9, { coalesceKey: 'lora:drag:strength' })).toBe(
      true
    )

    expect(binding.getValue()).toBe(0.9)
    expect(harness.doc.rawUndoCalls).toBe(3)
    expect(harness.doc.undoSteps).toBe(1)
    expect(harness.doc.coalesceKeys).toEqual([
      'lora:drag:strength',
      'lora:drag:strength',
      'lora:drag:strength'
    ])

    // A distinct key or uncoalesced edit begins a new undo step
    expect(binding.setValue(1.0)).toBe(true)
    expect(harness.doc.undoSteps).toBe(2)

    expect(binding.setValue(0.4, { coalesceKey: 'lora:drag:other' })).toBe(true)
    expect(harness.doc.undoSteps).toBe(3)

    harness.dispose()
  })

  it('P0-2: createTestDocument and createTestExtApiHost let packs unit-test cleanly in ~15 lines', async () => {
    const standaloneDoc = createTestDocument({
      nodes: [
        {
          id: 'n:1',
          type: 'KSampler',
          widgets: [{ name: 'steps', type: 'number', value: 20 }]
        }
      ]
    })
    const harness = createTestExtApiHost({ doc: standaloneDoc })

    const activation = await harness.activatePack('minimal-pack', (ctx) => {
      const doc = ctx.documents.active()
      doc?.edit((tx) => tx.node('n:1' as NodeId).widgets({ steps: 30 }))
    })

    expect(activation.ok).toBe(true)
    expect(standaloneDoc.backend.getWidgetValue('n:1' as NodeId, 'steps')).toBe(
      30
    )
    expect(harness.failures).toEqual([])
    harness.dispose()
  })

  it('P1-3a: QueueService.onExecutionStart clears stale ephemeral badges and passes docUid/promptId', async () => {
    const harness = createTestExtApiHost({
      nodes: [{ id: 'n:sampler', type: 'KSampler' }]
    })
    const nodeId = 'n:sampler' as NodeId
    const seenStarts: { docUid: string; promptId?: string }[] = []

    await harness.activatePack('easy-use-timing', (ctx) => {
      ctx.queue.onExecutionStart((event, present) => {
        seenStarts.push({ docUid: event.docUid, promptId: event.promptId })
        present.setBadge(nodeId, 'timing', null)
      })
      ctx.queue.onNodeExecuted((event, present) => {
        present.setBadge(event.nodeId, 'timing', {
          text: '142ms',
          tone: 'ok',
          slot: 'header'
        })
      })
    })

    harness.emitNodeExecuted(nodeId, {})
    expect(
      harness.runtime.presentation.getNodeBadges(harness.doc.uid, nodeId)
    ).toHaveLength(1)

    harness.emitExecutionStart('prompt-42')
    expect(seenStarts).toEqual([
      { docUid: harness.doc.uid, promptId: 'prompt-42' }
    ])
    expect(
      harness.runtime.presentation.getNodeBadges(harness.doc.uid, nodeId)
    ).toEqual([])
    harness.dispose()
  })

  it('P1-3b: EphemeralPresentWriter.setPreview supports text lines, text objects, media items, and clear', async () => {
    const harness = createTestExtApiHost({
      nodes: [{ id: 'n:show', type: 'ShowText' }]
    })
    const nodeId = 'n:show' as NodeId

    await harness.activatePack('show-text-pack', (ctx) => {
      ctx.queue.onNodeExecuted((event, present) => {
        const mode = event.output.mode
        if (mode === 'lines') {
          present.setPreview(event.nodeId, {
            kind: 'text',
            lines: ['alpha', 'beta']
          })
        } else if (mode === 'string') {
          present.setPreview(event.nodeId, { text: 'line 1\nline 2' })
        } else if (mode === 'array') {
          present.setPreview(event.nodeId, { text: ['first', 'second'] })
        } else if (mode === 'media') {
          present.setPreview(event.nodeId, [
            { kind: 'image', url: '/view?filename=out.png' }
          ])
        } else if (mode === 'clear') {
          present.setPreview(event.nodeId, null)
        }
      })
    })

    harness.emitNodeExecuted(nodeId, { mode: 'lines' })
    expect(
      harness.runtime.presentation.getNodePreviews(harness.doc.uid, nodeId)
    ).toEqual([{ kind: 'text', lines: ['alpha', 'beta'] }])

    harness.emitNodeExecuted(nodeId, { mode: 'string' })
    expect(
      harness.runtime.presentation.getNodePreviews(harness.doc.uid, nodeId)
    ).toEqual([{ kind: 'text', lines: ['line 1', 'line 2'] }])

    harness.emitNodeExecuted(nodeId, { mode: 'array' })
    expect(
      harness.runtime.presentation.getNodePreviews(harness.doc.uid, nodeId)
    ).toEqual([{ kind: 'text', lines: ['first', 'second'] }])

    harness.emitNodeExecuted(nodeId, { mode: 'media' })
    expect(
      harness.runtime.presentation.getNodePreviews(harness.doc.uid, nodeId)
    ).toEqual([{ kind: 'image', url: '/view?filename=out.png' }])

    harness.emitNodeExecuted(nodeId, { mode: 'clear' })
    expect(
      harness.runtime.presentation.getNodePreviews(harness.doc.uid, nodeId)
    ).toEqual([])
    harness.dispose()
  })

  it('P1-3c: exposes pack-scoped ephemeral writers via present.getEphemeralWriter, MenuContext, and WidgetBinding', async () => {
    const harness = createTestExtApiHost({
      nodes: [
        {
          id: 'n:1',
          type: 'KSampler',
          widgets: [{ name: 'seed', type: 'number', value: 1 }]
        }
      ]
    })
    const nodeId = 'n:1' as NodeId

    await harness.activatePack('ephemeral-pack', (ctx) => {
      ctx.settings.register(SHOW_TIMING_SETTING)
      ctx.settings.onChange(SHOW_TIMING_SETTING, (enabled) => {
        const doc = ctx.documents.active()
        const writer = doc && ctx.present.getEphemeralWriter(doc.info.uid)
        writer?.setBadge(
          nodeId,
          'setting-badge',
          enabled ? { text: 'ON', tone: 'ok' } : null
        )
      })

      ctx.menus.addAction({
        id: 'pulse-menu-badge',
        target: 'node',
        label: 'Pulse Ephemeral Badge',
        run(menuCtx) {
          if (!menuCtx.nodeId) return
          menuCtx.ephemeral?.setBadge(menuCtx.nodeId, 'menu-badge', {
            text: 'From Menu',
            tone: 'info'
          })
        }
      })
    })

    // 1. settings.onChange uses ctx.present.getEphemeralWriter(docUid) with no pack-local cache
    await harness.setSetting(SHOW_TIMING_SETTING.id, true)
    expect(
      harness.runtime.presentation
        .getNodeBadges(harness.doc.uid, nodeId)
        .map((b) => `${b.key}:${b.text}`)
    ).toEqual(['setting-badge:ON'])

    await harness.setSetting(SHOW_TIMING_SETTING.id, false)
    expect(
      harness.runtime.presentation.getNodeBadges(harness.doc.uid, nodeId)
    ).toEqual([])

    // 2. MenuContext receives pack-scoped ephemeral writer
    const doc = harness.runtime.getActiveDocumentReader()
    assert.exists(doc)
    const actions = harness.runtime.registries.collectMenuActions(
      'node',
      { doc, nodeId, selectedNodeIds: [nodeId] },
      (packId, docUid) => harness.runtime.getEphemeralWriter(packId, docUid)
    )
    await actions[0]?.run?.()
    expect(
      harness.runtime.presentation
        .getNodeBadges(harness.doc.uid, nodeId)
        .map((b) => `${b.packId}:${b.key}=${b.text}`)
    ).toEqual(['ephemeral-pack:menu-badge=From Menu'])

    // 3. WidgetBinding exposes pack-scoped ephemeral writer
    const binding = harness.createWidgetBinding(nodeId, 'seed', {
      packId: 'ephemeral-pack' as PackId
    })
    binding.ephemeral?.setPreview(nodeId, { text: 'Widget preview' })
    expect(
      harness.runtime.presentation.getNodePreviews(harness.doc.uid, nodeId)
    ).toEqual([{ kind: 'text', lines: ['Widget preview'] }])

    harness.dispose()
  })

  it('P1-4a: t.optional parses optional fields cleanly and rejects invalid non-undefined values', () => {
    const optStr = t.optional(t.string())
    expect(optStr.kind).toBe('optional')
    expect(optStr.parse(undefined)).toBeUndefined()
    expect(optStr.parse('hello')).toBe('hello')
    expect(optStr.parse(42)).toBeUndefined()

    const parsedWithoutOptional = PRESET_SCHEMA.parse({
      name: 'Cinematic',
      value: '35mm film'
    })
    expect(parsedWithoutOptional).toEqual({
      name: 'Cinematic',
      value: '35mm film'
    })

    const parsedWithOptional = PRESET_SCHEMA.parse({
      name: 'Cinematic',
      value: '35mm film',
      category: 'style'
    })
    expect(parsedWithOptional).toEqual({
      name: 'Cinematic',
      value: '35mm film',
      category: 'style'
    })

    const parsedWithExplicitUndefined = PRESET_SCHEMA.parse({
      name: 'Cinematic',
      value: '35mm film',
      category: undefined
    })
    expect(parsedWithExplicitUndefined).toEqual({
      name: 'Cinematic',
      value: '35mm film'
    })

    // Invalid type for an optional field must be rejected rather than silently stripped
    expect(
      PRESET_SCHEMA.parse({
        name: 'Cinematic',
        value: '35mm film',
        category: 999
      })
    ).toBeUndefined()
  })

  it('P1-4b: defineStorage<T> compiles cleanly with TypeScript interfaces lacking index signatures', async () => {
    const harness = createTestExtApiHost()
    let loadedList: readonly PresetEntry[] = []
    let loadedSingle: PresetEntry | undefined

    await harness.activatePack('interface-storage-pack', async (ctx) => {
      const entry: PresetEntry = {
        name: 'Portrait',
        value: '85mm lens',
        category: 'photo'
      }
      expect(await ctx.storage.set(PRESET_STORAGE, [entry])).toBe(true)
      expect(await ctx.storage.set(SINGLE_PRESET_STORAGE, entry)).toBe(true)
      loadedList = await ctx.storage.get(PRESET_STORAGE)
      loadedSingle = await ctx.storage.get(SINGLE_PRESET_STORAGE)
    })

    expect(loadedList).toEqual([
      { name: 'Portrait', value: '85mm lens', category: 'photo' }
    ])
    expect(loadedSingle).toEqual({
      name: 'Portrait',
      value: '85mm lens',
      category: 'photo'
    })
    harness.dispose()
  })

  it('P1-4c: NodeDraft.deleteLegacyProperty cleans up migrated legacy node.properties atomically', async () => {
    const harness = createTestExtApiHost({
      nodes: [
        {
          id: 'n:vhs',
          type: 'VHS_VideoCombine',
          legacyProperties: { vhs_preset: 'h264-hq', untouched: 123 }
        }
      ]
    })
    const nodeId = 'n:vhs' as NodeId

    await harness.activatePack('vhs-migrator', (ctx) => {
      ctx.components.register(VHS_LEGACY_COMPONENT)
      const doc = ctx.documents.active()
      assert.exists(doc)

      const migrated = doc.getComponent(VHS_LEGACY_COMPONENT, nodeId)
      expect(migrated).toEqual({ preset: 'h264-hq' })

      const res = doc.edit((tx) => {
        tx.node(nodeId)
          .set(VHS_LEGACY_COMPONENT, migrated)
          .deleteLegacyProperty('vhs_preset')
      })
      expect(res.ok).toBe(true)
    })

    expect(harness.doc.undoSteps).toBe(1)
    expect(
      harness.doc.getPersistedComponent('node', nodeId, 'vhs.migratedConfig')
    ).toEqual({ preset: 'h264-hq' })
    expect(harness.doc.getLegacyFields('node', nodeId)).toEqual({
      untouched: 123
    })

    // Refuses empty key and shared CRDT documents cleanly
    const doc = harness.runtime.getActiveDocumentReader()!
    const emptyKeyResult = doc.edit((tx) => {
      tx.node(nodeId).deleteLegacyProperty('  ')
    })
    expect(emptyKeyResult.ok).toBe(false)

    harness.doc.setSharedDoc(true)
    const sharedResult = doc.edit((tx) => {
      tx.node(nodeId).deleteLegacyProperty('untouched')
    })
    expect(sharedResult.ok).toBe(false)
    if (!sharedResult.ok) {
      expect(sharedResult.reason).toBe('unsupported_in_shared_doc')
    }
    harness.dispose()
  })

  it.for([
    {
      label: 'Custom-Scripts wildcard BEFORE VHS targeted',
      order: 'wild-first'
    },
    {
      label: 'VHS targeted BEFORE Custom-Scripts wildcard',
      order: 'targeted-first'
    }
  ] as const)(
    'P1-5: promptPipeline executes node-targeted transforms before wildcard transforms ($label)',
    async ({ order }) => {
      const harness = createTestExtApiHost({
        nodes: [
          {
            id: 'n:vhs',
            type: 'VHS_VideoCombine',
            widgets: [
              {
                name: 'filename_prefix',
                type: 'text',
                value: 'clip_%date:yyyy-MM-dd_hh-mm-ss%'
              }
            ]
          },
          {
            id: 'n:save',
            type: 'SaveImage',
            widgets: [
              {
                name: 'filename_prefix',
                type: 'text',
                value: 'img_%date:yyyy-MM-dd_hh-mm-ss%'
              }
            ]
          }
        ]
      })

      const executionTrace: string[] = []
      const wildcardTransform: PromptTransformDefinition = {
        id: 'custom-scripts:date-template',
        stage: 'template',
        transform: ({ value }) => {
          executionTrace.push('wildcard')
          return typeof value === 'string'
            ? value.replace('%date:yyyy-MM-dd_hh-mm-ss%', 'GLOBAL_DATE')
            : value
        }
      }
      const vhsTargetedTransform: PromptTransformDefinition = {
        id: 'vhs:date-template',
        stage: 'template',
        nodeTypes: ['VHS_VideoCombine'],
        transform: ({ value }) => {
          executionTrace.push('vhs-targeted')
          return typeof value === 'string'
            ? value.replace('%date:yyyy-MM-dd_hh-mm-ss%', 'VHS_CUSTOM_DATE')
            : value
        }
      }

      if (order === 'wild-first') {
        await harness.activatePack('a-custom-scripts', (ctx) => {
          ctx.queue.registerPromptTransform(wildcardTransform)
        })
        await harness.activatePack('z-vhs', (ctx) => {
          ctx.queue.registerPromptTransform(vhsTargetedTransform)
        })
      } else {
        await harness.activatePack('z-vhs', (ctx) => {
          ctx.queue.registerPromptTransform(vhsTargetedTransform)
        })
        await harness.activatePack('a-custom-scripts', (ctx) => {
          ctx.queue.registerPromptTransform(wildcardTransform)
        })
      }

      const doc = harness.runtime.getActiveDocumentReader()!
      const makeCtx = (packId: PackId) =>
        harness.runtime.createPromptTransformContext(
          packId,
          harness.doc.uid,
          new AbortController().signal
        )

      // On VHS_VideoCombine: VHS targeted transform ALWAYS wins before Custom-Scripts wildcard!
      const vhsNode = doc.getNode('n:vhs' as NodeId)!
      const vhsRes = await harness.runtime.promptPipeline.runWidgetTransforms(
        {
          doc,
          node: vhsNode,
          widget: vhsNode.widgets[0],
          widgetMeta: {},
          value: vhsNode.widgets[0].value
        },
        makeCtx
      )
      expect(vhsRes).toEqual({ ok: true, value: 'clip_VHS_CUSTOM_DATE' })
      expect(executionTrace).toEqual(['vhs-targeted', 'wildcard'])

      // On SaveImage: VHS targeted transform is skipped, Custom-Scripts wildcard handles it
      executionTrace.length = 0
      const saveNode = doc.getNode('n:save' as NodeId)!
      const saveRes = await harness.runtime.promptPipeline.runWidgetTransforms(
        {
          doc,
          node: saveNode,
          widget: saveNode.widgets[0],
          widgetMeta: {},
          value: saveNode.widgets[0].value
        },
        makeCtx
      )
      expect(saveRes).toEqual({ ok: true, value: 'img_GLOBAL_DATE' })
      expect(executionTrace).toEqual(['wildcard'])

      harness.dispose()
    }
  )

  it('Connected-input guard: presentation.evaluateNode downgrades hidden -> disabled for connected widget inputs', async () => {
    const harness = createTestExtApiHost({
      nodes: [
        {
          id: 'n:vhs',
          type: 'VHS_VideoCombine',
          inputs: [{ name: 'crf', type: 'INT', isConnected: true }],
          widgets: [
            { name: 'format', type: 'combo', value: 'image/gif' },
            { name: 'crf', type: 'number', value: 19 }
          ]
        }
      ]
    })

    await harness.activatePack('vhs', (ctx) => {
      ctx.present.forNode('VHS_VideoCombine', () => ({
        widgets: { crf: { state: 'hidden' } }
      }))
    })

    const doc = harness.runtime.getActiveDocumentReader()!
    const merged = harness.runtime.presentation.evaluateNode(
      doc.getNode('n:vhs' as NodeId)!
    )
    expect(merged.widgets.crf).toEqual({
      state: 'disabled',
      reason: 'Widget input is linked'
    })
    harness.dispose()
  })
})
