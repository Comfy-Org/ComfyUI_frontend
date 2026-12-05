import { render, screen } from '@testing-library/vue'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { badgeDrawObjects } from '@/lib/litegraph/src/nodeBadgeDraw'
import { abortPrompt } from '@/platform/extApiEcs/promptPipeline'
import {
  canEcsDropOnNode,
  dispatchEcsNodeDoubleClick,
  executeEcsTextKeybinding,
  getEcsAttachedWidgetsForNode,
  getEcsNodeBadges,
  getEcsNodeExecState,
  getEcsNodePresentation,
  getEcsSlotDecorations,
  getEcsTypeColor,
  getEcsWidgetPresentation,
  getEcsWidgetRenderer,
  normalizeEcsWidgetValue,
  notifyEcsExecutionEvent,
  queryEcsCompletions
} from '@/platform/extApiEcs/registryAccess'
import {
  getEcsExtensionRuntime,
  installEcsDevGlobal,
  resetEcsExtensionRuntime
} from '@/platform/extApiEcs/runtime'
import { NodeMeta, QueueStatus, Widgets } from '@/platform/extApiEcs/tokens'
import type {
  DocumentUid,
  NodeId as EcsNodeId
} from '@/platform/extApiEcs/types'
import SlotConnectionDot from '@/renderer/extensions/vueNodes/components/SlotConnectionDot.vue'
import WidgetExtEcsAttachedHost from '@/renderer/extensions/vueNodes/widgets/components/WidgetExtEcsAttachedHost.vue'
import { applyEcsCompletionItem } from '@/renderer/extensions/vueNodes/widgets/composables/useExtEcsCompletionPopover'
import {
  getComponent,
  shouldExpand
} from '@/renderer/extensions/vueNodes/widgets/registry/widgetRegistry'
import {
  dispatchEcsCanvasDrop,
  forwardEcsExecutionStart,
  forwardEcsNodeExecuted,
  forwardEcsNodeExecuting,
  importEcsWorkflowFromFile,
  installEcsConnectionValidator
} from '@/scripts/ecsHostBridge'
import { computeBadges } from '@/systems/badgeSystem'
import { NodeBadgeMode } from '@/types/nodeSource'
import { graphToPrompt } from '@/utils/executionUtil'

function createAttachedGraph(): {
  graph: LGraph
  node: LGraphNode
  toastSpy: ReturnType<typeof vi.fn>
} {
  const graph = new LGraph()
  const node = new LGraphNode('Demo')
  node.type = 'CLIPTextEncode'
  node.comfyClass = 'CLIPTextEncode'
  node.id = toNodeId(1)
  node.addWidget('text', 'text', 'cat', () => {})
  graph.add(node)

  const toastSpy = vi.fn()
  getEcsExtensionRuntime().attachGraph(
    graph as unknown as Parameters<
      ReturnType<typeof getEcsExtensionRuntime>['attachGraph']
    >[0],
    {
      notify: toastSpy
    },
    { docUid: `doc:${graph.id}` as DocumentUid }
  )

  return { graph, node, toastSpy }
}

describe('extApiEcs host UI & execution wiring', () => {
  let uninstallValidator: (() => void) | undefined

  beforeEach(() => {
    resetEcsExtensionRuntime()
  })

  afterEach(() => {
    uninstallValidator?.()
    uninstallValidator = undefined
    resetEcsExtensionRuntime()
  })

  it('merges ECS node badges into computeBadges and Classic Canvas draw objects without credits icons', () => {
    const { node } = createAttachedGraph()
    const runtime = getEcsExtensionRuntime()

    runtime.registerExtension({
      id: 'pack.badges',
      systems: {
        present: [
          (ctx) => {
            for (const id of ctx.query({ type: 'CLIPTextEncode' })) {
              ctx.setBadge(id, 'status', {
                text: 'Active',
                tone: 'active',
                priority: 10
              })
              ctx.setBadge(id, 'health', {
                text: 'OK',
                tone: 'ok',
                priority: 5
              })
            }
          }
        ]
      }
    })

    const ecsBadges = getEcsNodeBadges(node.id)
    expect(ecsBadges.map((b) => b.spec.text)).toEqual(['OK', 'Active'])

    const rows = computeBadges({
      nodeId: node.id,
      nodeDef: null,
      badgeModes: {
        id: NodeBadgeMode.None,
        lifecycle: NodeBadgeMode.None,
        source: NodeBadgeMode.None
      },
      colors: { fgColor: '#fff', bgColor: '#000', creditsBgColor: '#8D6932' },
      pricing: { kind: 'none' },
      trayBadges: ecsBadges.map((b) => ({
        id: b.key,
        text: b.spec.text,
        tone: b.spec.tone,
        icon: b.spec.icon
      }))
    })

    expect(rows).toHaveLength(2)
    expect(rows[0]).toMatchObject({
      kind: 'tray',
      text: 'OK',
      tone: 'ok',
      bgColor: '#059669'
    })

    const drawObjects = badgeDrawObjects(node, rows)
    expect(drawObjects).toHaveLength(2)
    expect(drawObjects[0].text).toBe('OK')
    expect(drawObjects[0].icon).toBeUndefined()
  })

  it('enforces monotone widget presentation lattice (hidden > disabled > visible) and normalizer chains', () => {
    const { node } = createAttachedGraph()
    const runtime = getEcsExtensionRuntime()

    runtime.registerExtension({
      id: 'pack.alpha',
      systems: {
        present: [
          (ctx) => {
            for (const id of ctx.query()) {
              ctx.setWidgetUI(id, 'text', {
                state: 'disabled',
                label: 'Prompt Text',
                tooltip: 'Locked by alpha',
                normalize: (raw) => (typeof raw === 'string' ? raw.trim() : raw)
              })
            }
          }
        ]
      }
    })

    runtime.registerExtension({
      id: 'pack.beta',
      systems: {
        present: [
          (ctx) => {
            for (const id of ctx.query()) {
              ctx.setWidgetUI(id, 'text', {
                state: 'hidden',
                normalize: (raw) =>
                  typeof raw === 'string' ? raw.toUpperCase() : raw
              })
            }
          }
        ]
      }
    })

    const pres = getEcsWidgetPresentation(node.id, 'text')
    expect(pres?.state).toBe('hidden')
    expect(pres?.label).toBe('Prompt Text')
    expect(pres?.tooltip).toBe('Locked by alpha')
    expect(normalizeEcsWidgetValue(node.id, 'text', '  hello  ')).toBe('HELLO')
  })

  it('applies slot decorations and custom type colors in SlotConnectionDot', () => {
    const { node } = createAttachedGraph()
    const runtime = getEcsExtensionRuntime()

    runtime.registerExtension({
      id: 'pack.slots',
      typeColors: {
        MY_CUSTOM_PIPE: '#12ab34'
      },
      systems: {
        present: [
          (ctx) => {
            for (const id of ctx.query()) {
              ctx.setSlotDecoration(id, {
                direction: 'input',
                name: 'pipe',
                color: '#ff5500',
                badge: 'BUS',
                tooltip: 'Rerouted bus',
                dashed: true
              })
            }
          }
        ]
      }
    })

    expect(getEcsTypeColor('MY_CUSTOM_PIPE')).toBe('#12ab34')
    const decs = getEcsSlotDecorations(node.id, 'input', 'pipe')
    expect(decs).toHaveLength(1)
    expect(decs[0]).toMatchObject({
      color: '#ff5500',
      badge: 'BUS',
      dashed: true
    })

    const typeColorRender = render(SlotConnectionDot, {
      props: {
        slotData: {
          name: 'pipe',
          type: 'MY_CUSTOM_PIPE',
          boundingRect: [0, 0, 0, 0]
        }
      }
    })
    const dotEl = screen.getByTestId('slot-dot')
    expect(dotEl.getAttribute('style')).toContain('#12ab34')
    typeColorRender.unmount()

    const overrideRender = render(SlotConnectionDot, {
      props: {
        slotData: {
          name: 'pipe',
          type: 'MY_CUSTOM_PIPE',
          boundingRect: [0, 0, 0, 0]
        },
        colorOverride: '#ff5500',
        dashed: true
      }
    })
    const overrideDot = screen.getByTestId('slot-dot')
    expect(overrideDot.getAttribute('style')).toContain('#ff5500')
    expect(overrideDot.classList.contains('border-dashed')).toBe(true)
    overrideRender.unmount()
  })

  it('dispatches node double-click handlers and flushes buffered commands to the live graph', async () => {
    const { node } = createAttachedGraph()
    const runtime = getEcsExtensionRuntime()

    runtime.registerExtension({
      id: 'pack.dblclick',
      doubleClickHandlers: [
        {
          id: 'rename-on-dblclick',
          nodeTypes: ['CLIPTextEncode'],
          onDoubleClick(ctx) {
            ctx.cmd.setNodeTitle(ctx.nodeId, 'Edited via DoubleClick')
            return true
          }
        }
      ]
    })

    const handled = await dispatchEcsNodeDoubleClick(node.id)
    expect(handled).toBe(true)
    expect(node.title).toBe('Edited via DoubleClick')
  })

  it('enforces ECS connection validators through connectivitySystem connectSlots', () => {
    const graph = new LGraph()
    const sourceNode = new LGraphNode('Source')
    sourceNode.type = 'SourceType'
    sourceNode.id = toNodeId(10)
    sourceNode.addOutput('out', 'STRING')
    const targetNode = new LGraphNode('Target')
    targetNode.type = 'BlockedTarget'
    targetNode.id = toNodeId(11)
    targetNode.addInput('in', 'STRING')
    graph.add(sourceNode)
    graph.add(targetNode)

    const runtime = getEcsExtensionRuntime()
    runtime.attachGraph(
      graph as unknown as Parameters<typeof runtime.attachGraph>[0]
    )
    uninstallValidator = installEcsConnectionValidator()

    runtime.registerExtension({
      id: 'pack.conn',
      connectionValidators: [
        {
          id: 'block-target',
          validate(req) {
            if (req.target.nodeType === 'BlockedTarget') {
              return { allow: false, reason: 'Blocked by ECS rule' }
            }
            return true
          }
        }
      ]
    })

    const blockedLink = sourceNode.connect(0, targetNode, 0)
    expect(blockedLink).toBeNull()

    runtime.unregisterExtension('pack.conn')
    const allowedLink = sourceNode.connect(0, targetNode, 0)
    expect(allowedLink).not.toBeNull()
  })

  it('routes node file drops and workflow imports through ECS registries', async () => {
    const { node } = createAttachedGraph()
    const runtime = getEcsExtensionRuntime()

    runtime.registerExtension({
      id: 'pack.drop-import',
      dropHandlers: [
        {
          id: 'lora-drop',
          nodeTypes: ['CLIPTextEncode'],
          accept: (file) => Boolean(file.name?.endsWith('.safetensors')),
          onDrop(payload) {
            payload.cmd.setWidgets(payload.nodeId, {
              text: `<lora:${payload.file.name}:1>`
            })
            return true
          }
        }
      ],
      importHandlers: [
        {
          id: 'custom-yaml-import',
          extensions: ['.cwf'],
          maxBytes: 1024,
          async parse(payload) {
            const decoded = new TextDecoder().decode(payload.bytes)
            return { workflow: { importedFrom: decoded } }
          }
        }
      ]
    })

    expect(
      canEcsDropOnNode({
        nodeType: 'CLIPTextEncode',
        file: { name: 'anime.safetensors', type: 'application/octet-stream' }
      })
    ).toBe(true)

    const droppedFile = new File(['weights'], 'anime.safetensors', {
      type: 'application/octet-stream'
    })
    const claimed = await dispatchEcsCanvasDrop(node, [droppedFile])
    expect(claimed).toBe(true)
    expect(node.widgets?.[0]?.value).toBe('<lora:anime.safetensors:1>')

    const importFile = new File(['hello-workflow'], 'demo.cwf', {
      type: 'application/octet-stream'
    })
    const imported = await importEcsWorkflowFromFile(importFile)
    expect(imported).toEqual({ workflow: { importedFrom: 'hello-workflow' } })
  })

  it('runs staged ECS prompt transforms in graphToPrompt and cleanly aborts with notification', async () => {
    const { graph, node, toastSpy } = createAttachedGraph()
    const runtime = getEcsExtensionRuntime()

    runtime.registerExtension({
      id: 'pack.prompt',
      promptTransforms: [
        {
          id: 'stage-prepare',
          stage: 'prepare',
          widgetNames: ['text'],
          transform: (input) => `${String(input.value)} [prepared]`
        },
        {
          id: 'stage-expand',
          stage: 'expand',
          widgetNames: ['text'],
          transform: (input) => `${String(input.value)} [expanded]`
        },
        {
          id: 'stage-template',
          stage: 'template',
          widgetNames: ['text'],
          transform: (input) => `${String(input.value)} [templated]`
        }
      ]
    })

    const promptResult = await graphToPrompt(graph)
    expect(promptResult.output[String(node.id)].inputs.text).toBe(
      'cat [prepared] [expanded] [templated]'
    )

    runtime.registerExtension({
      id: 'pack.abort',
      promptTransforms: [
        {
          id: 'guard-empty',
          stage: 'prepare',
          widgetNames: ['text'],
          transform: () => abortPrompt('Blocked unsafe prompt')
        }
      ]
    })

    const abortedResult = await graphToPrompt(graph)
    expect(abortedResult.aborted).toBe(true)
    expect(abortedResult.abortReason).toBe('Blocked unsafe prompt')
    expect(abortedResult.output).toEqual({})
    expect(toastSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: 'warn',
        detail: 'Blocked unsafe prompt'
      })
    )
  })

  it('forwards execution lifecycle events and exposes window.__comfyExtEcs diagnostics', () => {
    const { graph, node } = createAttachedGraph()
    const runtime = getEcsExtensionRuntime()
    const devGlobal = installEcsDevGlobal(runtime)

    const seenEvents: string[] = []
    runtime.registerExtension({
      id: 'pack.exec',
      observers: [
        {
          event: 'execution:start',
          handler: (ev) => {
            seenEvents.push(`start:${ev.promptId ?? ''}`)
          }
        },
        {
          event: 'execution:nodeExecuting',
          handler: (ev) => {
            seenEvents.push(`executing:${ev.nodeId}`)
          }
        },
        {
          event: 'execution:nodeExecuted',
          handler: (ev) => {
            seenEvents.push(`executed:${ev.nodeId}`)
          }
        },
        {
          event: 'execution:afterRun',
          handler: (ev) => {
            seenEvents.push(`afterRun:${ev.promptIds.join(',')}`)
          }
        },
        {
          event: 'execution:rejected',
          handler: (ev) => {
            seenEvents.push(`rejected:${ev.reason ?? ''}`)
          }
        }
      ]
    })

    forwardEcsExecutionStart(graph, 'prompt-42', 1000)
    forwardEcsNodeExecuting(graph, node.id)
    forwardEcsNodeExecuted(graph, node.id, node.type, { text: ['done'] })
    notifyEcsExecutionEvent('execution:afterRun', {
      docUid: `doc:${graph.id}` as DocumentUid,
      promptIds: ['prompt-42'],
      at: 2000
    })
    notifyEcsExecutionEvent('execution:rejected', {
      docUid: `doc:${graph.id}` as DocumentUid,
      reason: 'quota'
    })

    expect(seenEvents).toEqual([
      'start:prompt-42',
      `executing:${node.id}`,
      `executed:${node.id}`,
      'afterRun:prompt-42',
      'rejected:quota'
    ])
    expect(getEcsNodeExecState(node.id)?.status).toBe('executed')
    expect(runtime.world.resource(QueueStatus).isExecuting).toBe(false)
    expect(window.__comfyExtEcs).toBe(devGlobal)
    expect(devGlobal?.getDiagnostics().entities.nodes).toBe(1)
    expect(devGlobal?.getWorldSnapshot().nodes).toHaveLength(1)
  })

  it('wires prompt completions and single-winner editor text keybindings', async () => {
    createAttachedGraph()
    const runtime = getEcsExtensionRuntime()

    runtime.registerExtension({
      id: 'pack.text',
      completions: [
        {
          id: 'lora-ac',
          triggers: ['<lora:'],
          provide: () => [
            {
              label: 'detail_tweaker',
              insertText: '<lora:detail_tweaker:0.8>',
              detail: 'LoRA'
            }
          ]
        }
      ],
      keybindings: [
        {
          id: 'weight-up',
          shortcut: 'Ctrl+ArrowUp',
          scope: 'editor',
          inputTypes: ['STRING'],
          applyText: (input) => ({
            text: `(${input.text}:1.1)`,
            selectionStart: 0,
            selectionEnd: input.text.length + 6
          })
        }
      ]
    })

    const completions = await queryEcsCompletions(
      {
        text: 'portrait <lora:det',
        cursor: 18,
        trigger: '<lora:',
        nodeType: 'CLIPTextEncode'
      },
      { inputType: 'STRING' }
    )
    expect(completions).toHaveLength(1)

    const spliced = applyEcsCompletionItem(
      'portrait <lora:det',
      18,
      '<lora:',
      completions[0]
    )
    expect(spliced.nextText).toBe('portrait <lora:detail_tweaker:0.8>')

    const edited = executeEcsTextKeybinding(
      'Ctrl+ArrowUp',
      {
        text: 'sunset',
        selectionStart: 0,
        selectionEnd: 6,
        nodeType: 'CLIPTextEncode',
        widgetName: 'text'
      },
      { inputType: 'STRING' }
    )
    expect(edited?.text).toBe('(sunset:1.1)')
  })

  it('mounts and cleanly unmounts both custom widget renderers and companion attached widgets in WidgetExtEcsAttachedHost', () => {
    const { node } = createAttachedGraph()
    const runtime = getEcsExtensionRuntime()

    let rendererAborted = false
    let attachedAborted = false
    let attachedReadValue: unknown

    runtime.registerExtension({
      id: 'pack.widgets',
      systems: {
        present: [
          (ctx) => {
            for (const id of ctx.query()) {
              ctx.setNodeUI(id, {
                hideOutputImages: true,
                resizable: false,
                minSize: [320, 180],
                tint: '#112233',
                previewText: '3 LoRAs active'
              })
            }
          }
        ]
      },
      widgetRenderers: [
        {
          widgetType: 'ECS_CUSTOM_SLIDER',
          sizing: { minHeight: 48, grow: true },
          interaction: { captureDrag: true, captureWheel: true },
          defaultValue: 42,
          render(container, binding, signal) {
            const btn = document.createElement('button')
            btn.dataset.testid = 'custom-ecs-btn'
            btn.textContent = String(binding.getValue())
            btn.addEventListener('click', () => binding.setValue(99))
            container.appendChild(btn)
            signal.addEventListener('abort', () => {
              rendererAborted = true
            })
          }
        }
      ],
      attachedWidgets: [
        {
          id: 'companion-bar',
          nodeTypes: ['CLIPTextEncode'],
          sizing: { minHeight: 36 },
          render(container, binding, signal) {
            attachedReadValue = binding.getWidgetValue('text')
            const tag = document.createElement('div')
            tag.dataset.testid = 'attached-ecs-bar'
            tag.textContent = `${binding.nodeType}:${String(attachedReadValue)}`
            container.appendChild(tag)
            binding.setWidgetValue('text', 'updated-by-attached')
            signal.addEventListener('abort', () => {
              attachedAborted = true
            })
          }
        }
      ]
    })

    // Node presentation checks
    const nodePres = getEcsNodePresentation(node.id)
    expect(nodePres).toMatchObject({
      hideOutputImages: true,
      resizable: false,
      minSize: [320, 180],
      tint: '#112233',
      previewText: '3 LoRAs active'
    })

    // widgetRegistry integration for custom ECS widget renderers
    expect(getEcsWidgetRenderer('ECS_CUSTOM_SLIDER')).toBeDefined()
    expect(getComponent('ECS_CUSTOM_SLIDER')).toBe(WidgetExtEcsAttachedHost)
    expect(shouldExpand('ECS_CUSTOM_SLIDER')).toBe(true)

    // Mount custom widget renderer mode
    const rendererView = render(WidgetExtEcsAttachedHost, {
      props: {
        widgetType: 'ECS_CUSTOM_SLIDER',
        widgetName: 'strength',
        nodeId: node.id,
        nodeType: 'CLIPTextEncode'
      }
    })
    const btn = screen.getByTestId('custom-ecs-btn')
    expect(btn.textContent).toBe('42')
    btn.click()

    rendererView.unmount()
    expect(rendererAborted).toBe(true)

    // Mount companion attached widget mode
    const attachedList = getEcsAttachedWidgetsForNode('CLIPTextEncode')
    expect(attachedList).toHaveLength(1)

    const attachedView = render(WidgetExtEcsAttachedHost, {
      props: {
        attached: attachedList[0],
        nodeId: node.id,
        nodeType: 'CLIPTextEncode'
      }
    })
    const bar = screen.getByTestId('attached-ecs-bar')
    expect(bar.textContent).toBe('CLIPTextEncode:cat')
    expect(runtime.world.get(String(node.id) as EcsNodeId, Widgets)?.text).toBe(
      'updated-by-attached'
    )
    expect(
      runtime.world.get(String(node.id) as EcsNodeId, NodeMeta)?.type
    ).toBe('CLIPTextEncode')

    attachedView.unmount()
    expect(attachedAborted).toBe(true)
  })
})
