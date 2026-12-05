import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { EXT_ECS_STORAGE_KEY } from '@/platform/extApiEcs/hostAdapter'
import type {
  EcsHostGraphLike,
  EcsHostGroupLike,
  EcsHostLinkLike,
  EcsHostNodeLike,
  EcsHostServices
} from '@/platform/extApiEcs/hostAdapter'
import {
  canEcsDropOnNode,
  collectEcsMenuActions,
  createEcsAttachedWidgetBinding,
  createEcsWidgetBinding,
  dispatchEcsNodeDoubleClick,
  dispatchEcsNodeDrop,
  executeEcsTextKeybinding,
  getEcsAppChrome,
  getEcsAttachedWidgetsForNode,
  getEcsNodeBadges,
  getEcsNodePresentation,
  getEcsSlotDecorations,
  getEcsWidgetPresentation,
  getEcsWidgetRenderer,
  normalizeEcsWidgetValue,
  notifyEcsExecutionEvent,
  queryEcsCompletions,
  runEcsPromptTransforms,
  tryEcsImportWorkflow,
  validateEcsConnection
} from '@/platform/extApiEcs/registryAccess'
import {
  getEcsExtensionRuntime,
  resetEcsExtensionRuntime
} from '@/platform/extApiEcs/runtime'
import {
  ECS_SIMULACRUM_PACKS,
  disableAllEcsSimulacra,
  disableEcsSimulacrum,
  enableAllEcsSimulacra,
  enableEcsSimulacrum,
  getEcsSimulacrumEntry,
  toggleEcsSimulacrum
} from '@/platform/extApiEcs/simulacra/catalog'
import { defineExtension } from '@/platform/extApiEcs/tokens'
import type {
  DialogSpec,
  NodeId,
  SettingToken,
  ToastMessage
} from '@/platform/extApiEcs/types'

const nid = (id: string | number): NodeId => String(id) as NodeId

type MutableMockGraph = EcsHostGraphLike & {
  nodes: EcsHostNodeLike[]
  groups: EcsHostGroupLike[]
  links: Map<number | string, EcsHostLinkLike>
  extra: Record<string, unknown>
  getNodeById(id: number | string): EcsHostNodeLike | undefined
  setDirtyCanvas: ReturnType<typeof vi.fn<(fg?: boolean, bg?: boolean) => void>>
}

interface MockServicesBundle {
  readonly services: EcsHostServices
  readonly notifications: ToastMessage[]
  readonly dialogs: DialogSpec[]
  readonly undoCalls: ReturnType<
    typeof vi.fn<
      (label: string, opts?: { readonly coalesceKey?: string }) => void
    >
  >
}

function createGraph(
  nodes: EcsHostNodeLike[],
  opts?: {
    readonly groups?: EcsHostGroupLike[]
    readonly links?: readonly EcsHostLinkLike[]
  }
): MutableMockGraph {
  const linkMap = new Map<number | string, EcsHostLinkLike>()
  for (const link of opts?.links ?? []) {
    linkMap.set(link.id, link)
  }
  const setDirtyCanvas = vi.fn<(fg?: boolean, bg?: boolean) => void>()
  return {
    id: 'simulacra-test-graph',
    nodes,
    groups: [...(opts?.groups ?? [])],
    links: linkMap,
    extra: {},
    getNodeById(id: number | string) {
      return this.nodes.find((node) => String(node.id) === String(id))
    },
    setDirtyCanvas
  }
}

function createServices(
  overrides?: Partial<EcsHostServices>
): MockServicesBundle {
  const notifications: ToastMessage[] = []
  const dialogs: DialogSpec[] = []
  const undoCalls =
    vi.fn<(label: string, opts?: { readonly coalesceKey?: string }) => void>()
  const services: EcsHostServices = {
    notify(msg) {
      notifications.push(msg)
    },
    openDialog(spec) {
      dialogs.push(spec)
      return { close() {} }
    },
    runUndoTransaction(label, fn, opts) {
      undoCalls(label, opts)
      return fn()
    },
    ...overrides
  }
  return { services, notifications, dialogs, undoCalls }
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

function dispatchPointerEvent(
  target: EventTarget,
  type: string,
  init: {
    readonly clientX?: number
    readonly clientY?: number
    readonly button?: number
    readonly pointerId?: number
    readonly shiftKey?: boolean
  }
): void {
  const EventCtor = typeof PointerEvent !== 'undefined' ? PointerEvent : Event
  const ev = new EventCtor(type, { bubbles: true, cancelable: true })
  Object.defineProperties(ev, {
    clientX: { value: init.clientX ?? 50 },
    clientY: { value: init.clientY ?? 50 },
    button: { value: init.button ?? 0 },
    pointerId: { value: init.pointerId ?? 1 },
    shiftKey: { value: init.shiftKey ?? false }
  })
  target.dispatchEvent(ev)
}

function findSettingToken<T>(settingId: string): SettingToken<T> {
  const runtime = getEcsExtensionRuntime()
  const entry = runtime.registries
    .listSettings()
    .find((item) => item.token.id === settingId)
  if (!entry) {
    throw new Error(`Expected setting "${settingId}" to be registered`)
  }
  return entry.token as SettingToken<T>
}

describe('ECS Simulacra Catalog & End-to-End Suites (14 Packs)', () => {
  beforeEach(() => {
    resetEcsExtensionRuntime()
  })

  afterEach(() => {
    resetEcsExtensionRuntime()
  })

  describe('Catalog registration & clean zero-leak teardown', () => {
    it('registers all 14 simulacra cleanly and unregisters with zero residual state', () => {
      const runtime = getEcsExtensionRuntime()
      const graph = createGraph([
        {
          id: 1,
          type: 'KSampler',
          title: 'Main Sampler',
          pos: [0, 0],
          size: [280, 180],
          mode: 4,
          widgets: [
            {
              name: 'lora_stack',
              type: 'LORA_STACK',
              value: [
                { name: 'flux_cinematic_v2', strength: 0.8, enabled: true }
              ]
            }
          ]
        }
      ])
      runtime.attachGraph(graph)

      expect(ECS_SIMULACRUM_PACKS).toHaveLength(14)
      const uniqueIds = new Set(ECS_SIMULACRUM_PACKS.map((p) => p.id))
      expect(uniqueIds.size).toBe(14)

      for (const entry of ECS_SIMULACRUM_PACKS) {
        expect(entry.id).toBe(entry.definition.id)
        expect(getEcsSimulacrumEntry(entry.id)).toBe(entry)
      }

      const enabled = enableAllEcsSimulacra(runtime)
      expect(enabled).toHaveLength(14)
      expect(runtime.getDiagnostics().registries.counts.packs).toBe(14)
      expect(getEcsNodeBadges(1).length).toBeGreaterThan(0)
      expect(getEcsAppChrome().topBarBadges.length).toBeGreaterThan(0)

      // Toggle single pack off & back on
      expect(toggleEcsSimulacrum('ecs-simulacra/rgthree', runtime)).toBe(false)
      expect(runtime.registries.hasPack('ecs-simulacra/rgthree')).toBe(false)
      expect(toggleEcsSimulacrum('ecs-simulacra/rgthree', runtime)).toBe(true)
      expect(runtime.registries.hasPack('ecs-simulacra/rgthree')).toBe(true)

      // Unknown pack IDs return false safely
      expect(enableEcsSimulacrum('ecs-simulacra/does-not-exist', runtime)).toBe(
        false
      )
      expect(
        disableEcsSimulacrum('ecs-simulacra/does-not-exist', runtime)
      ).toBe(false)

      const disabled = disableAllEcsSimulacra(runtime)
      expect(disabled).toHaveLength(14)

      const counts = runtime.getDiagnostics().registries.counts
      expect(counts.packs).toBe(0)
      expect(counts.components).toBe(0)
      expect(counts.commands).toBe(0)
      expect(counts.actions).toBe(0)
      expect(counts.menus).toBe(0)
      expect(counts.completions).toBe(0)
      expect(counts.keybindings).toBe(0)
      expect(counts.promptTransforms).toBe(0)
      expect(counts.connectionValidators).toBe(0)
      expect(counts.dropHandlers).toBe(0)
      expect(counts.importHandlers).toBe(0)
      expect(counts.doubleClickHandlers).toBe(0)
      expect(counts.widgetRenderers).toBe(0)
      expect(counts.attachedWidgets).toBe(0)
      expect(counts.observers).toBe(0)
      expect(counts.systems).toEqual({ load: 0, edit: 0, present: 0, exec: 0 })

      expect(getEcsNodeBadges(1)).toEqual([])
      expect(getEcsAppChrome()).toEqual({
        actionBarButtons: [],
        topBarBadges: [],
        sidebarTabs: []
      })
    })
  })

  describe('1. LoRA Manager', () => {
    it('provides <lora: completions, Ctrl+Shift+L insert, LORA_STACK renderer, and AppChrome tab', async () => {
      const runtime = getEcsExtensionRuntime()
      const loraNode: EcsHostNodeLike = {
        id: 1,
        type: 'LoraStacker',
        title: 'LoRA Stack',
        widgets: [
          {
            name: 'lora_stack',
            type: 'LORA_STACK',
            value: [
              { name: 'flux_cinematic_v2', strength: 0.8, enabled: true },
              { name: 'studio_lighting_v1', strength: 0.55, enabled: false }
            ]
          }
        ],
        outputs: [{ name: 'lora_stack', type: 'LORA_STACK', links: [] }]
      }
      const graph = createGraph([loraNode])
      const { services } = createServices({
        models: {
          async list(folder) {
            return folder === 'loras' ? ['custom/anime_style.safetensors'] : []
          },
          async folders() {
            return ['loras']
          }
        }
      })
      runtime.attachGraph(graph, services)
      enableEcsSimulacrum('ecs-simulacra/lora-manager', runtime)

      // <lora: completions include both catalog and Models resource entries
      const items = await queryEcsCompletions({
        text: 'portrait <lora:anime',
        cursor: 20,
        trigger: '<lora:',
        nodeType: 'CLIPTextEncode'
      })
      expect(items.some((item) => item.label === 'anime_style')).toBe(true)

      // Ctrl+Shift+L text command inserts default LoRA tag
      const edit = executeEcsTextKeybinding(
        'Ctrl+Shift+L',
        {
          text: 'portrait ',
          selectionStart: 9,
          selectionEnd: 9,
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )
      expect(edit?.text).toBe('portrait <lora:flux_cinematic_v2:0.8>')

      // AppChrome sidebar tab & top-bar badge + active LoRA node badge
      const chrome = getEcsAppChrome()
      expect(chrome.sidebarTabs.map((tab) => tab.id)).toContain(
        'ecs-lora-library'
      )
      expect(chrome.topBarBadges.map((badge) => badge.id)).toContain(
        'ecs-lora-manager-count'
      )
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('1 LoRA')

      // Mount LORA_STACK widget renderer and toggle second entry on
      const renderer = getEcsWidgetRenderer('LORA_STACK')
      expect(renderer).toBeDefined()
      const hostEl = document.createElement('div')
      const controller = new AbortController()
      const binding = createEcsWidgetBinding(1, 'lora_stack', 'LORA_STACK')
      renderer?.contribution.render(hostEl, binding, controller.signal)

      const checkboxes = hostEl.querySelectorAll<HTMLInputElement>(
        'input[type="checkbox"]'
      )
      expect(checkboxes).toHaveLength(2)
      checkboxes[1].checked = true
      checkboxes[1].dispatchEvent(new Event('change'))

      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('2 LoRAs')
      controller.abort()
      expect(hostEl.children).toHaveLength(0)
    })
  })

  describe('2. KJNodes', () => {
    it('grows and prunes SmartSwitch trailing slots on local edits, renders SPLINE_COORDS, and aligns rows', async () => {
      const runtime = getEcsExtensionRuntime()
      const smartSwitch: EcsHostNodeLike = {
        id: 1,
        type: 'SmartSwitch',
        title: 'Switch',
        pos: [100, 120],
        size: [200, 100],
        selected: true,
        inputs: [{ name: 'input_1', type: '*', link: null }]
      }
      const splineNode: EcsHostNodeLike = {
        id: 2,
        type: 'SplineEditor',
        title: 'Spline',
        pos: [400, 310],
        size: [220, 180],
        selected: true,
        widgets: [
          {
            name: 'spline_coords',
            type: 'SPLINE_COORDS',
            value: [
              { x: 10, y: 20 },
              { x: 90, y: 40 }
            ]
          }
        ]
      }
      const graph = createGraph([smartSwitch, splineNode])
      const { services } = createServices()
      runtime.attachGraph(graph, services)
      enableEcsSimulacrum('ecs-simulacra/kjnodes', runtime)

      // Connect input_1 -> local edit grows trailing input_2
      smartSwitch.inputs![0].link = 101
      runtime.syncAndTick('remote')
      expect(smartSwitch.inputs?.map((s) => s.name)).toEqual(['input_1'])

      runtime.syncAndTick('local')
      expect(smartSwitch.inputs?.map((s) => s.name)).toEqual([
        'input_1',
        'input_2'
      ])

      // Disconnect input_1 -> local edit prunes redundant trailing input_2
      smartSwitch.inputs![0].link = null
      runtime.syncAndTick('local')
      expect(smartSwitch.inputs?.map((s) => s.name)).toEqual(['input_1'])

      // Render SPLINE_COORDS and click SVG to dispatch coalesced action
      expect(getEcsNodeBadges(2).map((b) => b.spec.text)).toContain('2 pts')
      const renderer = getEcsWidgetRenderer('SPLINE_COORDS')
      expect(renderer).toBeDefined()
      const hostEl = document.createElement('div')
      const controller = new AbortController()
      renderer?.contribution.render(
        hostEl,
        createEcsWidgetBinding(2, 'spline_coords', 'SPLINE_COORDS'),
        controller.signal
      )
      const svg = hostEl.querySelector('svg')
      expect(svg).not.toBeNull()
      svg?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      await flushMicrotasks()

      expect(getEcsNodeBadges(2).map((b) => b.spec.text)).toContain('3 pts')
      controller.abort()

      // Alignment command aligns node 2's y to node 1's y (120)
      const aligned = await runtime.dispatchCommand('kjnodes:alignRow')
      expect(aligned).toBe(true)
      expect(splineNode.pos?.[1]).toBe(120)
    })
  })

  describe('3. rgthree', () => {
    it('toggles bypass/mute with persisted RgthreeState, inspects notes on double-click, vetoes self-loops, and handles JSON drops', async () => {
      const runtime = getEcsExtensionRuntime()
      const node1: EcsHostNodeLike = {
        id: 1,
        type: 'KSampler',
        title: 'Sampler',
        mode: 0,
        selected: true,
        properties: {}
      }
      const graph = createGraph([node1])
      const { services, notifications } = createServices()
      runtime.attachGraph(graph, services)
      enableEcsSimulacrum('ecs-simulacra/rgthree', runtime)

      // Toggle bypass command
      await runtime.dispatchCommand('rgthree:toggleBypass')
      expect(node1.mode).toBe(4)
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain(
        'RG3 Bypass'
      )
      const bag = node1.properties?.[EXT_ECS_STORAGE_KEY] as Record<
        string,
        { fastBypassed?: boolean; fastMuted?: boolean; note?: string }
      >
      expect(bag['rgthree:state']?.fastBypassed).toBe(true)

      // Toggle mute command
      await runtime.dispatchCommand('rgthree:toggleMute')
      expect(node1.mode).toBe(2)
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('RG3 Mute')

      // Self-loop connection veto
      const selfLoop = validateEcsConnection({
        origin: {
          nodeId: nid(1),
          nodeType: 'KSampler',
          slot: 'LATENT',
          slotType: 'LATENT'
        },
        target: {
          nodeId: nid(1),
          nodeType: 'KSampler',
          slot: 'latent',
          slotType: 'LATENT'
        }
      })
      expect(selfLoop.allowed).toBe(false)
      expect(selfLoop.reason).toContain('Self-loop')

      // JSON drop handler attaches note to RgthreeState and renders Note badge
      const jsonFile = new File(['{}'], 'cinema-preset.json', {
        type: 'application/json'
      })
      expect(canEcsDropOnNode({ nodeType: 'KSampler', file: jsonFile })).toBe(
        true
      )
      const claimed = await dispatchEcsNodeDrop({
        nodeId: 1,
        nodeType: 'KSampler',
        file: jsonFile
      })
      expect(claimed).toBe(true)
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('Note')

      // Double-click note inspector notifies with note content
      notifications.length = 0
      const handled = await dispatchEcsNodeDoubleClick(1)
      expect(handled).toBe(true)
      expect(
        notifications.some((n) => n.detail === 'preset:cinema-preset.json')
      ).toBe(true)
    })
  })

  describe('4. VideoHelperSuite (VHS)', () => {
    it('drives conditional crf/loop_count UI, respects connected-crf guard, fits height, and migrates + deletes legacy vhs_kv', async () => {
      const runtime = getEcsExtensionRuntime()
      const vhsNode: EcsHostNodeLike = {
        id: 1,
        type: 'VHS_VideoCombine',
        title: 'Video Combine',
        widgets: [
          { name: 'format', type: 'combo', value: 'video/h264-mp4' },
          { name: 'crf', type: 'number', value: 19 },
          { name: 'loop_count', type: 'number', value: 0 }
        ],
        inputs: [{ name: 'crf', type: 'INT', link: null }],
        outputs: [{ name: 'VHS_FILENAMES', type: 'VHS_FILENAMES', links: [] }],
        properties: {
          vhs_kv: { codec: 'h264', preset: 'slow' },
          unrelated: 'keep'
        }
      }
      const graph = createGraph([vhsNode])
      runtime.attachGraph(graph)
      enableEcsSimulacrum('ecs-simulacra/vhs', runtime)

      // Legacy vhs_kv migrated to __extEcs['vhs:meta'] and deleted from node.properties
      expect('vhs_kv' in (vhsNode.properties ?? {})).toBe(false)
      expect(vhsNode.properties?.unrelated).toBe('keep')
      const bag = vhsNode.properties?.[EXT_ECS_STORAGE_KEY] as Record<
        string,
        unknown
      >
      expect(bag['vhs:meta']).toEqual({ kv: { codec: 'h264', preset: 'slow' } })

      // MP4: crf visible, loop_count disabled, fitHeight true
      expect(getEcsNodePresentation(1).fitHeight).toBe(true)
      expect(getEcsWidgetPresentation(1, 'crf')?.state).toBe('visible')
      expect(getEcsWidgetPresentation(1, 'loop_count')?.state).toBe('disabled')

      // Switch to image/gif with unconnected crf -> crf hidden, loop_count visible
      vhsNode.widgets![0].value = 'image/gif'
      runtime.syncAndTick('local')
      expect(getEcsWidgetPresentation(1, 'crf')?.state).toBe('hidden')
      expect(getEcsWidgetPresentation(1, 'loop_count')?.state).toBe('visible')

      // Connect crf input -> connected-crf guard downgrades hidden to disabled
      vhsNode.inputs![0].link = 77
      graph.links.set(77, {
        id: 77,
        origin_id: 99,
        origin_slot: 0,
        target_id: 1,
        target_slot: 'crf',
        type: 'INT'
      })
      runtime.syncAndTick('local')
      expect(getEcsWidgetPresentation(1, 'crf')?.state).toBe('disabled')
      expect(getEcsWidgetPresentation(1, 'crf')?.reason).toContain('linked')

      // .vhs.json sidecar importer parses workflow payload
      const imported = await tryEcsImportWorkflow({
        name: 'clip.vhs.json',
        type: 'application/json',
        bytes: new TextEncoder().encode(
          JSON.stringify({ workflow: { nodes: [], links: [] } })
        )
      })
      expect(
        imported && 'workflow' in imported ? imported.workflow : undefined
      ).toEqual({ nodes: [], links: [] })
    })
  })

  describe('5. Easy-Use', () => {
    it('emits ephemeral ExecCtx timing badges with zero undo/dirty mutations and clears them when toggled off', () => {
      const runtime = getEcsExtensionRuntime()
      const node1: EcsHostNodeLike = {
        id: 1,
        type: 'KSampler',
        title: 'Sampler',
        properties: {}
      }
      const graph = createGraph([node1])
      const { services, undoCalls } = createServices()
      runtime.attachGraph(graph, services)
      enableEcsSimulacrum('ecs-simulacra/easy-use', runtime)
      graph.setDirtyCanvas.mockClear()
      undoCalls.mockClear()

      notifyEcsExecutionEvent('execution:nodeExecuting', {
        docUid: runtime.world.docUid,
        nodeId: nid(1),
        at: 1000
      })
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain(
        'Running...'
      )

      notifyEcsExecutionEvent('execution:nodeExecuted', {
        docUid: runtime.world.docUid,
        nodeId: nid(1),
        output: {},
        at: 1185
      })
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('185ms')

      // Ephemeral-only: zero undo transactions, zero dirty canvas calls, zero persisted writes
      expect(undoCalls).not.toHaveBeenCalled()
      expect(graph.setDirtyCanvas).not.toHaveBeenCalled()
      expect(node1.properties?.[EXT_ECS_STORAGE_KEY]).toBeUndefined()

      // Toggle setting off -> clears timing badges on next present pass
      const timingSetting = findSettingToken<boolean>(
        'easyUse.showExecutionTiming'
      )
      runtime.registries.setSetting(timingSetting, false)
      runtime.syncAndTick('local')
      expect(getEcsNodeBadges(1)).toEqual([])
    })
  })

  describe('6. Custom-Scripts', () => {
    it('adjusts token weight on Ctrl+ArrowUp/Down, completes tags/embeddings, and resolves template variables', async () => {
      const runtime = getEcsExtensionRuntime()
      const promptNode: EcsHostNodeLike = {
        id: 1,
        type: 'SaveImage',
        title: 'Hero Output',
        widgets: [{ name: 'prefix', type: 'text', value: 'batchA' }]
      }
      const graph = createGraph([promptNode])
      runtime.attachGraph(graph)
      enableEcsSimulacrum('ecs-simulacra/custom-scripts', runtime)

      // Ctrl+ArrowUp & Ctrl+ArrowDown weight adjustment
      const up = executeEcsTextKeybinding(
        'Ctrl+ArrowUp',
        {
          text: 'red cat, sunset',
          selectionStart: 0,
          selectionEnd: 7,
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )
      expect(up?.text).toBe('(red cat:1.05), sunset')

      const down = executeEcsTextKeybinding(
        'Ctrl+ArrowDown',
        {
          text: up!.text,
          selectionStart: up!.selectionStart,
          selectionEnd: up!.selectionEnd,
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )
      expect(down?.text).toBe('red cat, sunset')

      // Danbooru & embedding completions
      const danbooru = await queryEcsCompletions(
        {
          text: 'portrait, master',
          cursor: 16,
          trigger: ', ',
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )
      expect(danbooru.some((c) => c.label === 'masterpiece')).toBe(true)

      const embeddings = await queryEcsCompletions(
        {
          text: 'embedding:easy',
          cursor: 14,
          trigger: 'embedding:',
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )
      expect(embeddings.some((c) => c.label === 'easynegative')).toBe(true)

      // Template-stage prompt transform (%date:, %node:type%, %node:title%, %widget:)
      const transformed = await runEcsPromptTransforms({
        nodeId: nid(1),
        nodeType: 'SaveImage',
        widgetName: 'filename_prefix',
        value: '%date:yyyy-MM-dd%_%node:type%_%node:title%_%widget:prefix%'
      })
      expect(transformed.aborted).toBe(false)
      if (!transformed.aborted) {
        expect(String(transformed.output)).toMatch(
          /^\d{4}-\d{2}-\d{2}_SaveImage_Hero Output_batchA$/
        )
      }
    })
  })

  describe('7. Impact-Pack', () => {
    it('expands wildcards, validates SEGS connections, opens double-click detailer dialog, and locks fixed seed', async () => {
      const runtime = getEcsExtensionRuntime()
      const detailerNode: EcsHostNodeLike = {
        id: 1,
        type: 'FaceDetailer',
        title: 'Face Pass',
        widgets: [
          { name: 'seed', type: 'number', value: 2 },
          { name: 'mode', type: 'combo', value: 'fixed' }
        ],
        inputs: [{ name: 'segs', type: 'SEGS', link: null }]
      }
      const graph = createGraph([detailerNode])
      const { services, dialogs } = createServices()
      runtime.attachGraph(graph, services)
      enableEcsSimulacrum('ecs-simulacra/impact-pack', runtime)

      // Conditional fixed seed UI + badge
      expect(getEcsWidgetPresentation(1, 'seed')?.state).toBe('disabled')
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain(
        'Fixed Seed'
      )

      // SEGS connection validator
      expect(
        validateEcsConnection({
          origin: {
            nodeId: nid(2),
            nodeType: 'LoadImage',
            slot: 'IMAGE',
            slotType: 'IMAGE'
          },
          target: {
            nodeId: nid(1),
            nodeType: 'FaceDetailer',
            slot: 'segs',
            slotType: 'SEGS'
          }
        }).allowed
      ).toBe(false)
      expect(
        validateEcsConnection({
          origin: {
            nodeId: nid(2),
            nodeType: 'BboxDetectorSEGS',
            slot: 'SEGS',
            slotType: 'SEGS'
          },
          target: {
            nodeId: nid(1),
            nodeType: 'FaceDetailer',
            slot: 'segs',
            slotType: 'SEGS'
          }
        }).allowed
      ).toBe(true)

      // Double-click detailer opens dialog
      const handled = await dispatchEcsNodeDoubleClick(1)
      expect(handled).toBe(true)
      expect(dialogs).toHaveLength(1)
      expect(dialogs[0].id).toBe('impact-mask-editor-1')

      // Expand-stage wildcard transform uses node seed (2 -> 'midnight blue')
      const res = await runEcsPromptTransforms({
        nodeId: nid(1),
        nodeType: 'FaceDetailer',
        widgetName: 'prompt',
        value: 'hero with __hair_color__ hair'
      })
      expect(res.aborted).toBe(false)
      if (!res.aborted) {
        expect(res.output).toBe('hero with midnight blue hair')
      }
    })
  })

  describe('8. Efficiency Nodes', () => {
    it('controls preview_scale/tile_size/hideOutputImages and mounts companion attachedWidget preview', () => {
      const runtime = getEcsExtensionRuntime()
      const samplerNode: EcsHostNodeLike = {
        id: 1,
        type: 'KSampler (Efficient)',
        title: 'Efficient Sampler',
        widgets: [
          { name: 'preview_method', type: 'combo', value: 'none' },
          { name: 'vae_decode', type: 'combo', value: 'true' },
          { name: 'preview_scale', type: 'number', value: 1 },
          { name: 'tile_size', type: 'number', value: 512 }
        ]
      }
      const graph = createGraph([samplerNode])
      runtime.attachGraph(graph)
      enableEcsSimulacrum('ecs-simulacra/efficiency-nodes', runtime)

      // preview_method='none' hides output images & preview_scale; non-tiled disables tile_size
      expect(getEcsNodePresentation(1).hideOutputImages).toBe(true)
      expect(getEcsWidgetPresentation(1, 'preview_scale')?.state).toBe('hidden')
      expect(getEcsWidgetPresentation(1, 'tile_size')?.state).toBe('disabled')

      // Mount companion attached widget and react to widget changes
      const attached = getEcsAttachedWidgetsForNode('KSampler (Efficient)')
      expect(attached).toHaveLength(1)
      const hostEl = document.createElement('div')
      const controller = new AbortController()
      attached[0].contribution.render(
        hostEl,
        createEcsAttachedWidgetBinding(1, 'KSampler (Efficient)'),
        controller.signal
      )
      expect(
        hostEl.querySelector('[data-role="eff-summary-status"]')?.textContent
      ).toBe('HIDDEN')

      // Enable auto preview + tiled decode -> updates presentation & companion DOM
      samplerNode.widgets![0].value = 'auto'
      samplerNode.widgets![1].value = 'true (tiled)'
      runtime.syncAndTick('local')
      expect(getEcsNodePresentation(1).hideOutputImages).toBe(false)
      expect(getEcsWidgetPresentation(1, 'preview_scale')?.state).toBe(
        'visible'
      )
      expect(getEcsWidgetPresentation(1, 'tile_size')?.state).toBe('visible')
      expect(
        hostEl.querySelector('[data-role="eff-summary-status"]')?.textContent
      ).toBe('LIVE')
      controller.abort()
    })
  })

  describe('9. Crystools', () => {
    it('renders AppChrome telemetry badges from QueueStatus and emits execution resource badges', () => {
      const runtime = getEcsExtensionRuntime()
      const node1: EcsHostNodeLike = {
        id: 1,
        type: 'KSampler',
        title: 'Sampler'
      }
      const graph = createGraph([node1])
      runtime.attachGraph(graph)
      enableEcsSimulacrum('ecs-simulacra/crystools', runtime)

      // Idle AppChrome telemetry badges
      const idleBadges = getEcsAppChrome().topBarBadges
      expect(idleBadges.map((b) => b.id)).toEqual([
        'crystools-sys-telemetry',
        'crystools-queue-telemetry'
      ])
      expect(idleBadges[1].text).toContain('Idle')

      // Start execution + tick present -> AppChrome reflects running queue
      notifyEcsExecutionEvent('execution:start', {
        docUid: runtime.world.docUid,
        promptId: 'p-1',
        at: 1500
      })
      runtime.syncAndTick('local')
      const runningBadges = getEcsAppChrome().topBarBadges
      expect(runningBadges[0].label).toBe('SYS·RUN')
      expect(runningBadges[1].text).toContain('Running')

      // Per-node execution resource badge
      notifyEcsExecutionEvent('execution:nodeExecuting', {
        docUid: runtime.world.docUid,
        nodeId: nid(1),
        at: 2000
      })
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('GPU …')

      notifyEcsExecutionEvent('execution:nodeExecuted', {
        docUid: runtime.world.docUid,
        nodeId: nid(1),
        output: { execution_time_ms: 6200, vram_used_percent: 82 },
        at: 8200
      })
      const badge = getEcsNodeBadges(1).find(
        (b) => b.badgeId === 'crystools-resource'
      )
      expect(badge?.spec.text).toBe('6.20s · 82% VRAM')
      expect(badge?.spec.tone).toBe('warn')
    })
  })

  describe('10. Use Everywhere', () => {
    it('adds dashed slot decorations, resolves virtual broadcast prompts in expand stage, and guards cross-group links', async () => {
      const runtime = getEcsExtensionRuntime()
      const broadcaster: EcsHostNodeLike = {
        id: 1,
        type: 'CheckpointLoaderSimple',
        title: 'Base Model',
        outputs: [{ name: 'MODEL', type: 'MODEL', links: [] }],
        properties: {
          ue_properties: {
            title_regex: 'Sampler',
            input_regex: 'model',
            group_restricted: false,
            color_restricted: false
          }
        }
      }
      const receiver: EcsHostNodeLike = {
        id: 2,
        type: 'KSampler',
        title: 'Main Sampler',
        inputs: [{ name: 'model', type: 'MODEL', link: null }]
      }
      const outsider: EcsHostNodeLike = {
        id: 3,
        type: 'KSampler',
        title: 'Outside Sampler',
        inputs: [{ name: 'model', type: 'MODEL', link: null }]
      }
      const group1: EcsHostGroupLike = {
        id: 'g1',
        title: 'Core Group',
        _nodes: [broadcaster, receiver]
      }
      const graph = createGraph([broadcaster, receiver, outsider], {
        groups: [group1]
      })
      runtime.attachGraph(graph)
      enableEcsSimulacrum('ecs-simulacra/use-everywhere', runtime)

      // Dashed slot decorations on broadcaster output & receiver input
      const outDecorations = getEcsSlotDecorations(1, 'output', 'MODEL')
      const inDecorations = getEcsSlotDecorations(2, 'input', 'model')
      expect(outDecorations[0]?.dashed).toBe(true)
      expect(outDecorations[0]?.badge).toBe('UE')
      expect(inDecorations[0]?.dashed).toBe(true)

      // Expand-stage virtual broadcast prompt resolution
      const resolved = await runEcsPromptTransforms({
        nodeId: nid(2),
        nodeType: 'KSampler',
        widgetName: 'model',
        value: 'ue://MODEL'
      })
      expect(resolved.aborted).toBe(false)
      if (!resolved.aborted) {
        expect(resolved.output).toEqual(['1', 0])
      }

      // Toggle group restriction via node menu -> cross-group connection vetoed
      const menus = collectEcsMenuActions('node', { nodeId: 1 })
      const toggleRestrict = menus.find(
        (action) => action.id === 'ue-toggle-group-restriction'
      )
      expect(toggleRestrict).toBeDefined()
      await toggleRestrict?.run?.()

      expect(
        validateEcsConnection({
          origin: {
            nodeId: nid(1),
            nodeType: 'CheckpointLoaderSimple',
            slot: 'MODEL',
            slotType: 'MODEL'
          },
          target: {
            nodeId: nid(3),
            nodeType: 'KSampler',
            slot: 'model',
            slotType: 'MODEL'
          }
        }).allowed
      ).toBe(false)
      expect(
        validateEcsConnection({
          origin: {
            nodeId: nid(1),
            nodeType: 'CheckpointLoaderSimple',
            slot: 'MODEL',
            slotType: 'MODEL'
          },
          target: {
            nodeId: nid(2),
            nodeType: 'KSampler',
            slot: 'model',
            slotType: 'MODEL'
          }
        }).allowed
      ).toBe(true)
    })
  })

  describe('11. Prompt Travel', () => {
    it('expands choice groups and schedules, aborts on malformed syntax, and renders companion preview widget', async () => {
      const runtime = getEcsExtensionRuntime()
      const scheduleNode: EcsHostNodeLike = {
        id: 1,
        type: 'BatchPromptSchedule',
        title: 'Travel Schedule',
        widgets: [
          {
            name: 'prompt_schedule',
            type: 'FIZZ_PROMPT_SCHEDULE',
            value: {
              '0': 'sunrise over {snowy|misty} peaks',
              '24': 'golden hour {alpine|forest} valley'
            }
          }
        ]
      }
      const graph = createGraph([scheduleNode])
      runtime.attachGraph(graph)
      enableEcsSimulacrum('ecs-simulacra/prompt-travel', runtime)

      // Companion preview widget displays expanded frames
      const attached = getEcsAttachedWidgetsForNode('BatchPromptSchedule')
      expect(attached).toHaveLength(1)
      const hostEl = document.createElement('div')
      const controller = new AbortController()
      attached[0].contribution.render(
        hostEl,
        createEcsAttachedWidgetBinding(1, 'BatchPromptSchedule'),
        controller.signal
      )
      const frameEls = hostEl.querySelectorAll('[data-preview-frame]')
      expect(frameEls).toHaveLength(2)
      expect(frameEls[0].textContent).toBe('F0: sunrise over snowy peaks')
      expect(frameEls[1].textContent).toBe('F24: golden hour forest valley')
      controller.abort()

      // Expand-stage single prompt choice group
      const choiceRes = await runEcsPromptTransforms({
        nodeId: nid(1),
        nodeType: 'CLIPTextEncode',
        widgetName: 'text',
        value: 'a {blue|green|gold} skyline'
      })
      expect(choiceRes.aborted).toBe(false)
      if (!choiceRes.aborted) {
        expect(choiceRes.output).toBe('a blue skyline')
      }

      // Expand-stage schedule text
      const schedRes = await runEcsPromptTransforms({
        nodeId: nid(1),
        nodeType: 'BatchPromptSchedule',
        widgetName: 'prompt_schedule',
        value: '0: "dawn {a|b}"\n24: "dusk {c|d}"'
      })
      expect(schedRes.aborted).toBe(false)
      if (!schedRes.aborted) {
        expect(schedRes.output).toBe('"0": "dawn a",\n"24": "dusk d"')
      }

      // Malformed syntax triggers abortPrompt cleanly
      const badRes = await runEcsPromptTransforms({
        nodeId: nid(1),
        nodeType: 'BatchPromptSchedule',
        widgetName: 'prompt_schedule',
        value: '0: "broken {unclosed"'
      })
      expect(badRes.aborted).toBe(true)
      if (badRes.aborted) {
        expect(badRes.reason).toContain('Unclosed')
      }
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain(
        'Schedule Err'
      )
    })
  })

  describe('12 & 13. SAM Points & Audio Region', () => {
    it('enforces minSize/hideOutputImages, dispatches coalesced interactive widget actions, and updates badges', async () => {
      const runtime = getEcsExtensionRuntime()
      const samNode: EcsHostNodeLike = {
        id: 1,
        type: 'SAMPointsEditor',
        title: 'SAM2 Points',
        widgets: [
          {
            name: 'sam_points',
            type: 'SAM_POINTS',
            value: {
              positive: [{ x: 0.5, y: 0.5 }],
              negative: []
            }
          }
        ]
      }
      const audioNode: EcsHostNodeLike = {
        id: 2,
        type: 'AudioRegionTrim',
        title: 'Audio Trim',
        widgets: [
          {
            name: 'audio_region',
            type: 'AUDIO_REGION',
            value: { startSec: 1, endSec: 5, durationSec: 10 }
          }
        ]
      }
      const graph = createGraph([samNode, audioNode])
      const { services, undoCalls } = createServices()
      runtime.attachGraph(graph, services)
      enableEcsSimulacrum('ecs-simulacra/sam-points', runtime)
      enableEcsSimulacrum('ecs-simulacra/audio-region', runtime)

      // Node presentation constraints + initial badges
      expect(getEcsNodePresentation(1)).toMatchObject({
        minSize: [280, 260],
        hideOutputImages: true
      })
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('+1 / -0')

      expect(getEcsNodePresentation(2)).toMatchObject({
        minSize: [300, 220],
        hideOutputImages: true
      })
      expect(getEcsNodeBadges(2).map((b) => b.spec.text)).toContain(
        '4.0s (1.0–5.0s)'
      )

      // SAM widget pointer interaction dispatches coalesced sam:setPoints action
      const samRenderer = getEcsWidgetRenderer('SAM_POINTS')
      const samHost = document.createElement('div')
      const samAbort = new AbortController()
      samRenderer?.contribution.render(
        samHost,
        createEcsWidgetBinding(1, 'sam_points', 'SAM_POINTS'),
        samAbort.signal
      )
      const samSvg = samHost.querySelector('svg')!
      undoCalls.mockClear()
      dispatchPointerEvent(samSvg, 'pointerdown', {
        clientX: 40,
        clientY: 60,
        button: 2,
        pointerId: 3
      })
      await flushMicrotasks()
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('+1 / -1')
      expect(undoCalls).toHaveBeenCalledWith(
        'ECS Action: sam:setPoints',
        expect.objectContaining({ coalesceKey: 'action:sam:setPoints' })
      )
      samAbort.abort()

      // Audio widget slider interaction dispatches coalesced audioRegion:setRegion action
      const audioRenderer = getEcsWidgetRenderer('AUDIO_REGION')
      const audioHost = document.createElement('div')
      const audioAbort = new AbortController()
      audioRenderer?.contribution.render(
        audioHost,
        createEcsWidgetBinding(2, 'audio_region', 'AUDIO_REGION'),
        audioAbort.signal
      )
      const endSlider = audioHost.querySelector<HTMLInputElement>(
        'input[aria-label="Audio trim end seconds"]'
      )!
      undoCalls.mockClear()
      endSlider.value = '8'
      endSlider.dispatchEvent(new Event('input', { bubbles: true }))
      await flushMicrotasks()

      expect(getEcsNodeBadges(2).map((b) => b.spec.text)).toContain(
        '7.0s (1.0–8.0s)'
      )
      expect(undoCalls).toHaveBeenCalledWith(
        'ECS Action: audioRegion:setRegion',
        expect.objectContaining({ coalesceKey: 'action:audioRegion:setRegion' })
      )
      audioAbort.abort()
    })
  })

  describe('14. LayerStyle', () => {
    it('sets minSize [300, 400], normalizes stale widget values, handles LUT drop, and imports A1111 workflows', async () => {
      const runtime = getEcsExtensionRuntime()
      const gradeNode: EcsHostNodeLike = {
        id: 1,
        type: 'LayerStyle_ColorGrade',
        title: 'Color Grade',
        widgets: [
          { name: 'blend_mode', type: 'combo', value: 'multiply_v1' },
          { name: 'lut_file', type: 'text', value: '' },
          {
            name: 'color_grade',
            type: 'LAYERSTYLE_COLOR_GRADE',
            value: {
              exposure: 0.5,
              contrast: 1.1,
              saturation: 1.0,
              tint: '#ff9e44'
            }
          }
        ]
      }
      const graph = createGraph([gradeNode])
      runtime.attachGraph(graph)
      enableEcsSimulacrum('ecs-simulacra/layer-style', runtime)

      // minSize [300, 400]
      expect(getEcsNodePresentation(1).minSize).toEqual([300, 400])
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('EV +0.5')

      // Normalizers clean stale blend_mode & out-of-range color_grade values
      expect(normalizeEcsWidgetValue(1, 'blend_mode', 'multiply_v1')).toBe(
        'multiply'
      )
      expect(
        normalizeEcsWidgetValue(1, 'color_grade', {
          exposure: 9,
          contrast: -4,
          saturation: 5,
          tint: 'not-a-hex'
        })
      ).toEqual({
        exposure: 2,
        contrast: 0.2,
        saturation: 2,
        tint: '#ff9e44'
      })

      // File drop (.cube LUT) updates lut_file widget
      const lutFile = new File(['TITLE "Film"'], 'kodak_2383.cube', {
        type: 'application/octet-stream'
      })
      const dropped = await dispatchEcsNodeDrop({
        nodeId: 1,
        nodeType: 'LayerStyle_ColorGrade',
        file: lutFile
      })
      expect(dropped).toBe(true)
      expect(gradeNode.widgets?.[1].value).toBe('kodak_2383.cube')

      // A1111 workflow import handler parses generation parameters into a Comfy prompt
      const a1111Text = [
        'cinematic mountain sunrise, volumetric light',
        'Negative prompt: blurry, lowres',
        'Steps: 28, Sampler: dpmpp_2m, CFG scale: 7.5, Seed: 4242, Size: 832x1216, Model: flux_dev.safetensors'
      ].join('\n')
      const imported = await tryEcsImportWorkflow({
        name: 'render.a1111.txt',
        type: 'text/plain',
        bytes: new TextEncoder().encode(a1111Text)
      })
      expect(imported && 'prompt' in imported).toBe(true)
      const prompt = (
        imported && 'prompt' in imported ? imported.prompt : {}
      ) as Record<
        string,
        { class_type: string; inputs: Record<string, unknown> } | undefined
      >
      expect(prompt['2']?.inputs.text).toBe(
        'cinematic mountain sunrise, volumetric light'
      )
      expect(prompt['3']?.inputs.text).toBe('blurry, lowres')
      expect(prompt['5']?.inputs.steps).toBe(28)
      expect(prompt['4']?.inputs.width).toBe(832)
    })
  })

  describe('Multi-Pack Coexistence (All 14 Packs Active)', () => {
    it('coexists across badges, completions fan-out, and deterministic prepare -> expand -> template prompt pipeline', async () => {
      const runtime = getEcsExtensionRuntime()
      const sharedNode: EcsHostNodeLike = {
        id: 1,
        type: 'CLIPTextEncode',
        title: 'Hero Prompt',
        mode: 4, // bypassed -> rgthree badge
        selected: true,
        widgets: [
          { name: 'seed', type: 'number', value: 1 },
          { name: 'text', type: 'STRING', value: '' }
        ]
      }
      const graph = createGraph([sharedNode])
      runtime.attachGraph(graph)

      // Enable all 14 simulacra simultaneously
      expect(enableAllEcsSimulacra(runtime)).toHaveLength(14)

      // 1. Easy-Use + rgthree badges coexist on the same node
      notifyEcsExecutionEvent('execution:nodeExecuting', {
        docUid: runtime.world.docUid,
        nodeId: nid(1),
        at: 5000
      })
      notifyEcsExecutionEvent('execution:nodeExecuted', {
        docUid: runtime.world.docUid,
        nodeId: nid(1),
        output: {},
        at: 5140
      })
      const badges = getEcsNodeBadges(1)
      expect(badges.some((b) => b.packId === 'ecs-simulacra/rgthree')).toBe(
        true
      )
      expect(badges.some((b) => b.packId === 'ecs-simulacra/easy-use')).toBe(
        true
      )
      expect(badges.map((b) => b.spec.text)).toEqual(
        expect.arrayContaining(['RG3 Bypass', '140ms'])
      )

      // 2. LoRA Manager + Custom Scripts + Impact Pack completions fan out cleanly
      const loraCompletions = await queryEcsCompletions(
        {
          text: '<lora:flux',
          cursor: 10,
          trigger: '<lora:',
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )
      expect(loraCompletions.some((c) => c.label === 'flux_cinematic_v2')).toBe(
        true
      )

      const tagCompletions = await queryEcsCompletions(
        {
          text: 'hero, cinematic',
          cursor: 15,
          trigger: ', ',
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )
      expect(tagCompletions.some((c) => c.label === 'cinematic_lighting')).toBe(
        true
      )

      const wildcardCompletions = await queryEcsCompletions(
        {
          text: '__hair',
          cursor: 6,
          trigger: '__',
          nodeType: 'CLIPTextEncode'
        },
        { inputType: 'STRING' }
      )
      expect(
        wildcardCompletions.some((c) => c.label === '__hair_color__')
      ).toBe(true)

      // 3. Staged prompt pipeline runs prepare -> expand -> template in deterministic order
      const unregisterPrepare = runtime.registerExtension(
        defineExtension({
          id: 'test/prepare-trim',
          promptTransforms: [
            {
              id: 'trim-whitespace',
              stage: 'prepare',
              transform(input) {
                return typeof input.value === 'string'
                  ? input.value.trim()
                  : input.value
              }
            }
          ]
        })
      )

      const pipelineResult = await runEcsPromptTransforms({
        nodeId: nid(1),
        nodeType: 'CLIPTextEncode',
        widgetName: 'text',
        value:
          '  __hair_color__ hair at {dawn|dusk} [%node:title%:%node:type%]  '
      })
      unregisterPrepare()

      expect(pipelineResult.aborted).toBe(false)
      if (!pipelineResult.aborted) {
        expect(pipelineResult.output).toBe(
          'auburn hair at dawn [Hero Prompt:CLIPTextEncode]'
        )
        const stages = pipelineResult.appliedTransforms.map((t) => t.stage)
        const firstPrepare = stages.indexOf('prepare')
        const firstExpand = stages.indexOf('expand')
        const firstTemplate = stages.indexOf('template')
        expect(firstPrepare).toBeGreaterThanOrEqual(0)
        expect(firstExpand).toBeGreaterThan(firstPrepare)
        expect(firstTemplate).toBeGreaterThan(firstExpand)
      }
    })
  })
})
