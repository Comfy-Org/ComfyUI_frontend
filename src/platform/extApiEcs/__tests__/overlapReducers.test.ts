import { describe, expect, it, vi } from 'vitest'

import {
  abortPrompt,
  runEcsPromptPipeline
} from '@/platform/extApiEcs/promptPipeline'
import { EcsRegistries } from '@/platform/extApiEcs/registries'
import { t } from '@/platform/extApiEcs/schema'
import {
  NodeBadge,
  NodePresentation,
  WidgetPresentation,
  defineAction,
  defineCommand,
  defineComponent,
  defineExtension,
  defineSetting,
  observe
} from '@/platform/extApiEcs/tokens'
import type { DocumentUid, NodeId } from '@/platform/extApiEcs/types'
import { EcsCommandBuffer, EcsWorld } from '@/platform/extApiEcs/world'

const nid = (id: string): NodeId => id as NodeId

function makeNodeMeta(id: NodeId, type: string) {
  return {
    id,
    type,
    title: type,
    selected: false
  }
}

describe('Overlap Rule 1: Monotone widget visibility lattice (hidden > disabled > visible)', () => {
  it('always resolves crf to hidden regardless of pack registration or write order', () => {
    const n1 = nid('video-1')

    // Order A -> B: Pack A hides crf, Pack B marks crf visible/disabled
    const worldAB = new EcsWorld('doc:ab' as DocumentUid)
    worldAB.addNode(n1, makeNodeMeta(n1, 'VideoExport'))
    const ctxA1 = worldAB.createPresentCtx('pack:alpha')
    const ctxB1 = worldAB.createPresentCtx('pack:beta')

    ctxA1.setWidgetUI(n1, 'crf', {
      state: 'hidden',
      reason: 'Hidden for GIF format'
    })
    ctxB1.setWidgetUI(n1, 'crf', {
      state: 'visible',
      reason: 'Visible in pro mode'
    })
    expect(worldAB.getMergedWidgetPresentationFor(n1, 'crf')?.state).toBe(
      'hidden'
    )
    expect(worldAB.getMergedWidgetPresentationFor(n1, 'crf')?.reason).toBe(
      'Hidden for GIF format'
    )

    ctxB1.setWidgetUI(n1, 'crf', {
      state: 'disabled',
      reason: 'Locked by preset'
    })
    expect(worldAB.getMergedWidgetPresentationFor(n1, 'crf')?.state).toBe(
      'hidden'
    )
    expect(worldAB.get(n1, WidgetPresentation)?.crf.state).toBe('hidden')

    // Reverse order B -> A: Pack B sets disabled/visible first, Pack A hides second
    const worldBA = new EcsWorld('doc:ba' as DocumentUid)
    worldBA.addNode(n1, makeNodeMeta(n1, 'VideoExport'))
    const ctxB2 = worldBA.createPresentCtx('pack:beta')
    const ctxA2 = worldBA.createPresentCtx('pack:alpha')

    ctxB2.setWidgetUI(n1, 'crf', {
      state: 'disabled',
      reason: 'Locked by preset'
    })
    expect(worldBA.getMergedWidgetPresentationFor(n1, 'crf')?.state).toBe(
      'disabled'
    )

    ctxA2.setWidgetUI(n1, 'crf', {
      state: 'hidden',
      reason: 'Hidden for GIF format'
    })
    expect(worldBA.getMergedWidgetPresentationFor(n1, 'crf')?.state).toBe(
      'hidden'
    )

    // disabled also dominates visible regardless of order
    ctxA2.setWidgetUI(n1, 'crf', { state: 'visible' })
    expect(worldBA.getMergedWidgetPresentationFor(n1, 'crf')?.state).toBe(
      'disabled'
    )
  })

  it('chains normalize functions deterministically in ascending packId order', () => {
    const n1 = nid('video-norm')

    const runWithWriteOrder = (firstPack: 'pack:a' | 'pack:z') => {
      const world = new EcsWorld()
      world.addNode(n1, makeNodeMeta(n1, 'VideoExport'))
      const ctxA = world.createPresentCtx('pack:a')
      const ctxZ = world.createPresentCtx('pack:z')

      const writeA = () =>
        ctxA.setWidgetUI(n1, 'crf', {
          state: 'visible',
          normalize: (raw) => (typeof raw === 'number' ? raw + 10 : raw)
        })
      const writeZ = () =>
        ctxZ.setWidgetUI(n1, 'crf', {
          state: 'visible',
          normalize: (raw) => (typeof raw === 'number' ? raw * 2 : raw)
        })

      if (firstPack === 'pack:a') {
        writeA()
        writeZ()
      } else {
        writeZ()
        writeA()
      }

      const merged = world.getMergedWidgetPresentationFor(n1, 'crf')
      return merged?.normalize?.(5)
    }

    // Both orders execute pack:a (5 + 10 = 15) then pack:z (15 * 2 = 30)
    expect(runWithWriteOrder('pack:a')).toBe(30)
    expect(runWithWriteOrder('pack:z')).toBe(30)
  })
})

describe('Overlap Rule 2: Pack-keyed multi-badge tray', () => {
  it('coexists badges from EasyUse, rgthree, and VRAM sorted by (slot, priority, packId, badgeId) and clears only unregistered pack', () => {
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    const n1 = nid('ksampler-1')
    world.addNode(n1, makeNodeMeta(n1, 'KSampler'))

    registries.ensurePack('pack:vram')
    registries.ensurePack('pack:rgthree')
    registries.ensurePack('pack:easyuse')

    const vramCtx = world.createExecCtx('pack:vram')
    const rgthreeCtx = world.createPresentCtx('pack:rgthree')
    const easyUseCtx = world.createPresentCtx('pack:easyuse')

    // All three use the same badgeId "status" plus extra badges to exercise full sort tuple
    vramCtx.setBadge(n1, 'status', {
      text: '6.2 GB',
      tone: 'warn',
      slot: 'header',
      priority: 10
    })
    rgthreeCtx.setBadge(n1, 'status', {
      text: 'Bypass',
      tone: 'info',
      slot: 'header',
      priority: 10
    })
    easyUseCtx.setBadge(n1, 'status', {
      text: 'Cached',
      tone: 'ok',
      slot: 'footer',
      priority: 5
    })
    easyUseCtx.setBadge(n1, 'aaa', {
      text: 'Fast',
      tone: 'active',
      slot: 'header',
      priority: 1
    })

    const merged = world.getMergedNodeBadges(n1)
    expect(merged.map((b) => b.key)).toEqual([
      'pack:easyuse:status', // slot: 'footer' < 'header'
      'pack:easyuse:aaa', // slot: 'header', priority: 1
      'pack:rgthree:status', // slot: 'header', priority: 10, packId: 'pack:rgthree'
      'pack:vram:status' // slot: 'header', priority: 10, packId: 'pack:vram'
    ])

    // Also mirrored into the NodeBadge component
    const badgeMap = world.get(n1, NodeBadge)
    expect(Object.keys(badgeMap ?? {})).toEqual([
      'pack:easyuse:status',
      'pack:easyuse:aaa',
      'pack:rgthree:status',
      'pack:vram:status'
    ])

    // Unregistering rgthree removes ONLY rgthree's badges
    expect(registries.unregisterPack('pack:rgthree', world)).toBe(true)

    const remaining = world.getMergedNodeBadges(n1)
    expect(remaining.map((b) => b.key)).toEqual([
      'pack:easyuse:status',
      'pack:easyuse:aaa',
      'pack:vram:status'
    ])
  })
})

describe('Overlap Rule 3: Node presentation merge', () => {
  it('merges fitHeight (OR), hideOutputImages (OR), resizable (AND), minSize (max), and slotDecorations (union)', () => {
    const world = new EcsWorld()
    const n1 = nid('preview-node')
    world.addNode(n1, makeNodeMeta(n1, 'PreviewImage'))

    const ctxAlpha = world.createPresentCtx('pack:alpha')
    const ctxBeta = world.createPresentCtx('pack:beta')

    ctxAlpha.setNodeUI(n1, {
      fitHeight: false,
      hideOutputImages: true,
      resizable: true,
      minSize: [320, 140],
      slotDecorations: [
        { direction: 'input', name: 'images', color: '#33aa55', badge: 'IMG' }
      ]
    })

    ctxBeta.setNodeUI(n1, {
      fitHeight: true,
      hideOutputImages: false,
      resizable: false,
      minSize: [240, 260],
      slotDecorations: [
        { direction: 'output', name: 'preview', color: '#4488ff', dashed: true }
      ]
    })

    ctxBeta.setSlotDecoration(n1, {
      direction: 'input',
      name: 'mask',
      tooltip: 'Optional mask'
    })

    const merged = world.getMergedNodePresentation(n1)
    expect(merged.fitHeight).toBe(true)
    expect(merged.hideOutputImages).toBe(true)
    expect(merged.resizable).toBe(false)
    expect(merged.minSize).toEqual([320, 260])
    expect(merged.slotDecorations).toEqual([
      { direction: 'input', name: 'images', color: '#33aa55', badge: 'IMG' },
      { direction: 'output', name: 'preview', color: '#4488ff', dashed: true },
      { direction: 'input', name: 'mask', tooltip: 'Optional mask' }
    ])

    // Mirrored to NodePresentation component
    expect(world.get(n1, NodePresentation)).toEqual(merged)
  })
})

describe('Overlap Rule 4: Completion fan-out + dedup/rank & Single-winner keymap', () => {
  it('fans out across competing <lora: completion packs, deduplicates by label, and ranks by priority', async () => {
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    const reader = world.createWorldReader()

    registries.registerCompletion('pack:lora-basic', {
      id: 'basic-lora',
      triggers: ['<lora:'],
      priority: 10,
      provide: () => [
        {
          label: 'detail_tweaker',
          insertText: '<lora:detail_tweaker:0.8>',
          detail: 'from basic'
        },
        {
          label: 'film_grain',
          insertText: '<lora:film_grain:0.5>',
          detail: 'from basic'
        }
      ]
    })

    registries.registerCompletion('pack:lora-pro', {
      id: 'pro-lora',
      triggers: ['<lora:'],
      priority: 50,
      provide: async () => [
        {
          label: 'detail_tweaker',
          insertText: '<lora:detail_tweaker:1.0>',
          detail: 'from pro'
        },
        {
          label: 'anime_lineart',
          insertText: '<lora:anime_lineart:0.7>',
          detail: 'from pro'
        }
      ]
    })

    const results = await registries.queryCompletions(
      {
        text: 'masterpiece, <lora:',
        cursor: 19,
        trigger: '<lora:',
        nodeType: 'CLIPTextEncode',
        widgetName: 'text'
      },
      reader
    )

    // Pro pack (priority 50) ranks ahead of basic pack (priority 10), preserving
    // provider return order for equal-priority items, and duplicate
    // "detail_tweaker" keeps the higher-priority pro item.
    expect(results).toEqual([
      {
        label: 'detail_tweaker',
        insertText: '<lora:detail_tweaker:1.0>',
        detail: 'from pro'
      },
      {
        label: 'anime_lineart',
        insertText: '<lora:anime_lineart:0.7>',
        detail: 'from pro'
      },
      {
        label: 'film_grain',
        insertText: '<lora:film_grain:0.5>',
        detail: 'from basic'
      }
    ])
  })

  it('picks the highest-priority single winner for Ctrl+ArrowUp and logs conflict warnings', () => {
    const warnSpy = vi.mocked(console.warn)
    warnSpy.mockClear()
    const registries = new EcsRegistries()

    registries.registerKeybinding('pack:weight-basic', {
      id: 'weight-up-basic',
      shortcut: 'Ctrl+ArrowUp',
      scope: 'editor',
      priority: 10,
      applyText: (input) => ({
        text: `(${input.text}:1.05)`,
        selectionStart: 0,
        selectionEnd: input.text.length + 7
      })
    })

    // Register competing binding with alias normalization ("Control+Up") and higher priority
    registries.registerKeybinding('pack:weight-pro', {
      id: 'weight-up-pro',
      shortcut: 'Control+Up',
      scope: 'editor',
      priority: 100,
      applyText: (input) => ({
        text: `(${input.text}:1.10)`,
        selectionStart: 0,
        selectionEnd: input.text.length + 7
      })
    })

    const winner = registries.resolveKeybinding('Ctrl+ArrowUp', {
      scope: 'editor'
    })
    expect(winner?.packId).toBe('pack:weight-pro')
    expect(winner?.contribution.id).toBe('weight-up-pro')

    const edit = registries.executeTextKeybinding('Ctrl+ArrowUp', {
      text: 'sunset',
      selectionStart: 0,
      selectionEnd: 6,
      nodeType: 'CLIPTextEncode'
    })
    expect(edit?.text).toBe('(sunset:1.10)')

    expect(warnSpy).toHaveBeenCalledTimes(1)
    expect(warnSpy.mock.calls[0][0]).toMatch(
      /Keybinding conflict for "ctrl\+arrowup"/
    )

    expect(registries.getKeybindingConflicts()).toEqual([
      {
        combo: 'ctrl+arrowup',
        winnerPackId: 'pack:weight-pro',
        winnerId: 'weight-up-pro',
        shadowedPackId: 'pack:weight-basic',
        shadowedId: 'weight-up-basic'
      }
    ])

    // Unregistering the winner promotes the remaining binding and clears conflicts
    registries.unregisterPack('pack:weight-pro')
    expect(registries.getKeybindingConflicts()).toEqual([])
    expect(
      registries.resolveKeybinding('Ctrl+ArrowUp', { scope: 'editor' })?.packId
    ).toBe('pack:weight-basic')
  })
})

describe('Overlap Rule 5: Async staged prompt pipeline & value-based abortPrompt', () => {
  it('executes prepare -> expand -> template sorted by (stage, order, packId)', async () => {
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    const n1 = nid('clip-1')
    world.addNode(n1, makeNodeMeta(n1, 'CLIPTextEncode'))

    const trace: string[] = []

    // Register deliberately out of order across stages, orders, and packIds
    registries.registerPromptTransform('pack:template-z', {
      id: 'tpl-z',
      stage: 'template',
      order: 0,
      transform: async (input) => {
        trace.push('template:pack:template-z')
        return `${String(input.value)} [tpl-z]`
      }
    })

    registries.registerPromptTransform('pack:expand-b', {
      id: 'exp-b',
      stage: 'expand',
      order: 2,
      transform: async (input) => {
        trace.push('expand:order2:pack:expand-b')
        return `${String(input.value)} -> expanded-b`
      }
    })

    registries.registerPromptTransform('pack:expand-a', {
      id: 'exp-a',
      stage: 'expand',
      order: 1,
      transform: async (input) => {
        trace.push('expand:order1:pack:expand-a')
        return `${String(input.value)} -> expanded-a`
      }
    })

    registries.registerPromptTransform('pack:prepare-b', {
      id: 'prep-b',
      stage: 'prepare',
      order: 0,
      transform: (input) => {
        trace.push('prepare:pack:prepare-b')
        return `${String(input.value).trim()} [prep-b]`
      }
    })

    registries.registerPromptTransform('pack:prepare-a', {
      id: 'prep-a',
      stage: 'prepare',
      order: 0,
      transform: (input) => {
        trace.push('prepare:pack:prepare-a')
        return `${String(input.value).trim()} [prep-a]`
      }
    })

    const result = await runEcsPromptPipeline(
      registries,
      {
        world: world.createWorldReader(),
        nodeId: n1,
        nodeType: 'CLIPTextEncode',
        widgetName: 'text',
        value: '  a cat  '
      },
      { world }
    )

    expect(trace).toEqual([
      'prepare:pack:prepare-a',
      'prepare:pack:prepare-b',
      'expand:order1:pack:expand-a',
      'expand:order2:pack:expand-b',
      'template:pack:template-z'
    ])

    expect(result).toEqual({
      aborted: false,
      output: 'a cat [prep-a] [prep-b] -> expanded-a -> expanded-b [tpl-z]',
      appliedTransforms: [
        { packId: 'pack:prepare-a', id: 'prep-a', stage: 'prepare' },
        { packId: 'pack:prepare-b', id: 'prep-b', stage: 'prepare' },
        { packId: 'pack:expand-a', id: 'exp-a', stage: 'expand' },
        { packId: 'pack:expand-b', id: 'exp-b', stage: 'expand' },
        { packId: 'pack:template-z', id: 'tpl-z', stage: 'template' }
      ]
    })
  })

  it('cleanly aborts submission via value-based abortPrompt(reason) without throwing uncaught errors', async () => {
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    const n1 = nid('clip-abort')
    world.addNode(n1, makeNodeMeta(n1, 'CLIPTextEncode'))

    const downstreamSpy = vi.fn((input: { readonly value: unknown }) =>
      String(input.value)
    )

    registries.registerPromptTransform('pack:validator', {
      id: 'missing-lora-check',
      stage: 'prepare',
      transform: async (input) => {
        if (String(input.value).includes('<lora:missing>')) {
          return abortPrompt('Referenced LoRA "missing" was not found')
        }
        return input.value
      }
    })

    registries.registerPromptTransform('pack:downstream', {
      id: 'never-runs',
      stage: 'expand',
      transform: downstreamSpy
    })

    const result = await runEcsPromptPipeline(
      registries,
      {
        world: world.createWorldReader(),
        nodeId: n1,
        nodeType: 'CLIPTextEncode',
        widgetName: 'text',
        value: 'portrait <lora:missing>'
      },
      { world }
    )

    expect(result).toEqual({
      aborted: true,
      reason: 'Referenced LoRA "missing" was not found',
      stage: 'prepare',
      packId: 'pack:validator',
      transformId: 'missing-lora-check'
    })
    expect(downstreamSpy).not.toHaveBeenCalled()
  })
})

describe('Clean AbortSignal teardown via unregisterPack(packId, world)', () => {
  it('leaves zero residual badges, widget UI patches, menus, keybindings, completions, or observers while preserving peer packs', async () => {
    const world = new EcsWorld()
    const registries = new EcsRegistries({ world })
    const n1 = nid('teardown-node')
    world.addNode(n1, makeNodeMeta(n1, 'KSampler'))

    const targetComponent = defineComponent<string>('target:comp', {
      target: 'node',
      persist: true,
      schema: t.string()
    })
    const targetSetting = defineSetting('target:enabled', {
      name: 'Enabled',
      schema: t.boolean(),
      defaultValue: true
    })
    const targetCommand = defineCommand('target:run', { label: 'Target Run' })
    const targetAction = defineAction<string>('target:act')
    const survivorCommand = defineCommand('survivor:run', {
      label: 'Survivor Run'
    })

    const targetDef = defineExtension({
      id: 'pack:teardown-target',
      version: '1.0.0',
      components: [targetComponent],
      settings: [targetSetting],
      commands: [{ token: targetCommand, run: () => {} }],
      actions: [targetAction],
      menus: [
        {
          target: 'node',
          items: [{ id: 'target-menu', label: 'Target Menu' }]
        }
      ],
      completions: [
        {
          id: 'target-comp',
          triggers: ['<lora:'],
          provide: () => [{ label: 'target_lora', insertText: '<lora:t:1>' }]
        }
      ],
      keybindings: [
        {
          id: 'target-kb',
          shortcut: 'Ctrl+ArrowUp',
          scope: 'editor',
          run: () => {}
        }
      ],
      promptTransforms: [
        {
          id: 'target-pt',
          stage: 'prepare',
          transform: (input) => `${String(input.value)} [target]`
        }
      ],
      observers: [
        observe('execution:nodeExecuted', () => {}),
        observe('action', targetAction, () => {}),
        observe('command', targetCommand, () => {})
      ],
      systems: {
        load: [() => {}],
        edit: [() => {}],
        present: [() => {}],
        exec: [() => {}]
      }
    })

    const survivorDef = defineExtension({
      id: 'pack:survivor',
      version: '1.0.0',
      commands: [{ token: survivorCommand, run: () => {} }],
      menus: [
        {
          target: 'node',
          items: [{ id: 'survivor-menu', label: 'Survivor Menu' }]
        }
      ],
      completions: [
        {
          id: 'survivor-comp',
          triggers: ['<lora:'],
          provide: () => [{ label: 'survivor_lora', insertText: '<lora:s:1>' }]
        }
      ],
      keybindings: [
        {
          id: 'survivor-kb',
          shortcut: 'Ctrl+ArrowUp',
          scope: 'editor',
          run: () => {}
        }
      ],
      observers: [observe('execution:nodeExecuted', () => {})]
    })

    const targetSignal = registries.registerDefinition(targetDef)
    const survivorSignal = registries.registerDefinition(survivorDef)
    const onAbort = vi.fn()
    targetSignal.addEventListener('abort', onAbort)

    // Write presentation & execution outputs for both packs
    const targetPresent = world.createPresentCtx('pack:teardown-target')
    const targetExec = world.createExecCtx('pack:teardown-target')
    targetPresent.setBadge(n1, 'p-badge', { text: 'Target Present' })
    targetExec.setBadge(n1, 'e-badge', { text: 'Target Exec' })
    targetPresent.setWidgetUI(n1, 'steps', { state: 'hidden' })
    targetPresent.setNodeUI(n1, { fitHeight: true, minSize: [400, 300] })
    targetPresent.setSlotDecoration(n1, {
      direction: 'input',
      name: 'model',
      badge: 'T'
    })
    targetPresent.setAppChrome({
      topBarBadges: [{ id: 'target-top', text: 'Target' }]
    })
    targetExec.setPreview(n1, { text: 'Target preview' })

    const survivorPresent = world.createPresentCtx('pack:survivor')
    survivorPresent.setBadge(n1, 's-badge', { text: 'Survivor Badge' })
    survivorPresent.setWidgetUI(n1, 'steps', { state: 'disabled' })

    // Unregister the target pack
    expect(registries.unregisterPack('pack:teardown-target', world)).toBe(true)

    // 1. AbortSignal fired
    expect(targetSignal.aborted).toBe(true)
    expect(onAbort).toHaveBeenCalledTimes(1)
    expect(survivorSignal.aborted).toBe(false)

    // 2. Zero residual world presentation/execution outputs for target pack
    expect(world.getMergedNodeBadges(n1).map((b) => b.key)).toEqual([
      'pack:survivor:s-badge'
    ])
    expect(world.getMergedWidgetPresentationFor(n1, 'steps')?.state).toBe(
      'disabled'
    )
    expect(world.getMergedNodePresentation(n1)).toEqual({})
    expect(world.getMergedAppChrome().topBarBadges).toEqual([])
    expect(world.getMergedNodePreview(n1)).toBeUndefined()

    // 3. Zero residual registry entries for target pack
    expect(registries.hasPack('pack:teardown-target')).toBe(false)
    expect(registries.listPacks()).toEqual(['pack:survivor'])
    expect(registries.getComponent('target:comp')).toBeUndefined()
    expect(registries.getCommand('target:run')).toBeUndefined()
    expect(registries.getAction('target:act')).toBeUndefined()

    const menus = registries.collectMenuActions('node', {
      world: world.createWorldReader(),
      cmd: new EcsCommandBuffer(),
      nodeId: n1,
      selectedNodeIds: [n1]
    })
    expect(menus.map((m) => `${m.packId}:${m.id}`)).toEqual([
      'pack:survivor:survivor-menu'
    ])

    const completions = await registries.queryCompletions(
      {
        text: '<lora:',
        cursor: 6,
        trigger: '<lora:',
        nodeType: 'CLIPTextEncode'
      },
      world.createWorldReader()
    )
    expect(completions.map((c) => c.label)).toEqual(['survivor_lora'])

    expect(registries.listKeybindings().map((k) => k.packId)).toEqual([
      'pack:survivor'
    ])
    expect(registries.getKeybindingConflicts()).toEqual([])
    expect(registries.hasPromptTransforms()).toBe(false)

    expect(
      registries
        .listExecutionObservers('execution:nodeExecuted')
        .map((o) => o.packId)
    ).toEqual(['pack:survivor'])
    expect(registries.listActionObservers()).toEqual([])
    expect(registries.listCommandObservers()).toEqual([])

    const diag = registries.getDiagnostics()
    expect(diag.counts.systems).toEqual({
      load: 0,
      edit: 0,
      present: 0,
      exec: 0
    })
  })
})
