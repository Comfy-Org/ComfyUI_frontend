// @vitest-environment happy-dom
import { afterEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

import {
  Defs,
  NodeMeta,
  NodeMode,
  NodeProgress,
  QueueStatus,
  Selection,
  Slots,
  WORKSPACE,
  Widgets,
  defineAction,
  defineCommand,
  defineComponent,
  defineExtension,
  defineSetting,
  observe
} from '@/platform/extApiEcs/tokens'
import type {
  EcsHostGraphLike,
  EcsHostLinkLike,
  EcsHostNodeLike
} from '@/platform/extApiEcs/hostAdapter'
import {
  createEcsSidebarTabContext,
  executeEcsTextKeybinding,
  getEcsAppChrome,
  getEcsNodeBadges,
  getEcsNodeProgress,
  getEcsSlotDecorations,
  notifyEcsBackendMessage,
  notifyEcsExecutionEvent,
  queryEcsAssetMetadata,
  queryEcsCompletions,
  runEcsPromptTransforms
} from '@/platform/extApiEcs/registryAccess'
import {
  getEcsExtensionRuntime,
  resetEcsExtensionRuntime
} from '@/platform/extApiEcs/runtime'
import { t } from '@/platform/extApiEcs/schema'
import type {
  DefsResource,
  NodeId,
  SettingToken,
  ToastMessage
} from '@/platform/extApiEcs/types'

function nid(id: string | number): NodeId {
  return String(id) as NodeId
}

function createMockGraph(
  nodes: EcsHostNodeLike[] = [],
  links: EcsHostLinkLike[] = []
): EcsHostGraphLike {
  const linkMap = new Map<number | string, EcsHostLinkLike>()
  for (const link of links) {
    linkMap.set(link.id, link)
  }
  return {
    id: 'gap-closure-graph',
    nodes,
    groups: [],
    links: linkMap,
    extra: {},
    getNodeById(id) {
      return nodes.find((n) => String(n.id) === String(id)) ?? null
    }
  }
}

describe('Proposal D empirical 6-pack gap closures', () => {
  afterEach(() => {
    resetEcsExtensionRuntime()
  })

  describe('Gap 1 (P0): Generic backend WebSocket event observer (backend:message)', () => {
    it('routes filtered and unfiltered backend messages with ExecCtx and refreshes AppChrome', () => {
      const runtime = getEcsExtensionRuntime()
      const toasts: ToastMessage[] = []
      const graph = createMockGraph([
        { id: 1, type: 'KSampler', title: 'Sampler', widgets: [] }
      ])
      runtime.attachGraph(graph, {
        notify: (msg) => toasts.push(msg)
      })

      const seenAll: Array<{ event: string; data: unknown }> = []
      const seenLora: unknown[] = []
      const latestTriggerWord = defineComponent<string, false, 'workspace'>(
        'lm:latestTrigger',
        {
          target: 'workspace',
          persist: false
        }
      )

      const unsub = runtime.registerExtension(
        defineExtension({
          id: 'pack:lora-and-easyuse',
          components: [latestTriggerWord],
          observers: [
            observe('backend:message', (payload) => {
              seenAll.push({ event: payload.event, data: payload.data })
            }),
            observe(
              'backend:message',
              { event: 'trigger_word_update' },
              (payload, ctx) => {
                const detail = payload.data as { word: string }
                seenLora.push(detail)
                ctx.set(WORKSPACE, latestTriggerWord, detail.word)
              }
            ),
            observe('backend:message', 'easyuse-toast', (payload, ctx) => {
              const detail = payload.data as { summary: string }
              ctx.notify({ severity: 'info', summary: detail.summary })
            }),
            observe('backend:message', 'progress', (payload, ctx) => {
              const detail = payload.data as {
                node: string
                value: number
                max: number
              }
              ctx.setProgress(nid(detail.node), {
                value: detail.value,
                max: detail.max,
                label: `${detail.value}/${detail.max}`
              })
            })
          ],
          systems: {
            present: [
              (ctx) => {
                const word = ctx.get(WORKSPACE, latestTriggerWord)
                ctx.setAppChrome({
                  topBarBadges: word
                    ? [{ id: 'trigger-word', text: `TW: ${word}`, tone: 'ok' }]
                    : []
                })
              }
            ]
          }
        })
      )

      expect(runtime.registries.listObservedBackendMessageEvents()).toEqual([
        'easyuse-toast',
        'progress',
        'trigger_word_update'
      ])

      notifyEcsBackendMessage('trigger_word_update', { word: 'cyberpunk' })
      notifyEcsBackendMessage('easyuse-toast', { summary: 'Saved preset' })
      notifyEcsBackendMessage('progress', { node: '1', value: 7, max: 20 })
      notifyEcsBackendMessage('lora_code_update', { hash: 'abc' })

      expect(seenAll.map((e) => e.event)).toEqual([
        'trigger_word_update',
        'easyuse-toast',
        'progress',
        'lora_code_update'
      ])
      expect(seenLora).toEqual([{ word: 'cyberpunk' }])
      expect(toasts).toEqual([{ severity: 'info', summary: 'Saved preset' }])
      expect(getEcsNodeProgress(1)).toEqual({
        value: 7,
        max: 20,
        label: '7/20'
      })
      // AppChrome refreshed live without a separate syncAndTick()
      expect(getEcsAppChrome().topBarBadges).toEqual([
        { id: 'trigger-word', text: 'TW: cyberpunk', tone: 'ok' }
      ])

      unsub()
      expect(runtime.registries.listObservedBackendMessageEvents()).toEqual([])
      expect(getEcsNodeProgress(1)).toBeUndefined()
      expect(getEcsAppChrome().topBarBadges).toEqual([])
    })
  })

  describe('Gap 2 (P0): AssetMetadataProvider registry', () => {
    it('merges metadata across matching providers deterministically and cleans up on unregister', async () => {
      const runtime = getEcsExtensionRuntime()
      runtime.attachGraph(createMockGraph())

      const unsubBase = runtime.registerExtension(
        defineExtension({
          id: 'pack:a-lora-meta',
          assetMetadataProviders: [
            {
              id: 'lora-civitai',
              folders: ['loras'],
              getMetadata: async (asset) => ({
                previewUrl: `/preview/${asset.name}.webp`,
                description: 'Base LoRA description',
                baseModel: 'SDXL',
                triggerWords: ['cinematic', 'bokeh'],
                tags: ['style', 'photo'],
                extra: { civitaiId: 12345 }
              })
            },
            {
              id: 'checkpoint-only',
              folders: ['checkpoints'],
              getMetadata: () => ({
                description: 'Should not match loras'
              })
            }
          ]
        })
      )

      const unsubOverlay = runtime.registerExtension(
        defineExtension({
          id: 'pack:z-user-tags',
          assetMetadataProviders: [
            {
              id: 'wildcard-user-notes',
              folders: ['*'],
              getMetadata: () => ({
                triggerWords: ['bokeh', 'film_grain'],
                tags: ['favorite'],
                extra: { rating: 5 }
              })
            }
          ]
        })
      )

      const merged = await queryEcsAssetMetadata({
        folder: 'loras',
        name: 'detail_tweaker.safetensors'
      })
      expect(merged).toEqual({
        previewUrl: '/preview/detail_tweaker.safetensors.webp',
        description: 'Base LoRA description',
        baseModel: 'SDXL',
        triggerWords: ['cinematic', 'bokeh', 'film_grain'],
        tags: ['style', 'photo', 'favorite'],
        extra: { civitaiId: 12345, rating: 5 }
      })

      unsubBase()
      const afterBaseUnregister = await queryEcsAssetMetadata({
        folder: 'loras',
        name: 'detail_tweaker.safetensors'
      })
      expect(afterBaseUnregister).toEqual({
        triggerWords: ['bokeh', 'film_grain'],
        tags: ['favorite'],
        extra: { rating: 5 }
      })

      unsubOverlay()
      expect(
        await queryEcsAssetMetadata({
          folder: 'loras',
          name: 'detail_tweaker.safetensors'
        })
      ).toBeUndefined()
    })
  })

  describe('Gap 3 (P0): Viewport navigation commands & interactive SidebarTabSpec', () => {
    it('supports centerOn/selectNodes and interactive SidebarTabContext for Easy-Use Nodes Map', async () => {
      const runtime = getEcsExtensionRuntime()
      const centered: NodeId[] = []
      let hostSelected: readonly NodeId[] = []

      const graph = createMockGraph([
        { id: 1, type: 'KSampler', title: 'Sampler A', mode: 0 },
        { id: 2, type: 'SaveImage', title: 'Output B', mode: 0 }
      ])
      runtime.attachGraph(graph, {
        centerOnNode: (id) => centered.push(id),
        selectNodes: (ids) => {
          hostSelected = [...ids]
        },
        getSelectedNodeIds: () => hostSelected
      })

      const toggleBypassAction = defineAction<{ readonly nodeId: NodeId }>(
        'easyuse:toggleBypass'
      )

      let renderCount = 0
      runtime.registerExtension(
        defineExtension({
          id: 'pack:easyuse-nodes-map',
          actions: [toggleBypassAction],
          observers: [
            observe('action', toggleBypassAction, ({ payload, world, cmd }) => {
              const current = world.get(payload.nodeId, NodeMode)
              cmd.setMode(
                payload.nodeId,
                current === 'bypass' ? 'always' : 'bypass'
              )
            })
          ],
          systems: {
            present: [
              (ctx) => {
                ctx.setAppChrome({
                  sidebarTabs: [
                    {
                      id: 'easyuse-nodes-map',
                      title: 'Nodes Map',
                      render(container, signal, tabCtx) {
                        if (!tabCtx) return
                        const draw = () => {
                          renderCount += 1
                          container.innerHTML = ''
                          const world = tabCtx.getWorld()
                          for (const id of world.query()) {
                            const meta = world.get(id, NodeMeta)
                            const mode = world.get(id, NodeMode)
                            const btn = document.createElement('button')
                            btn.dataset.nodeId = id
                            btn.textContent = `${meta?.title}:${mode}`
                            btn.addEventListener('click', () => {
                              tabCtx.runCommand((cmd) => {
                                cmd.selectNodes([id])
                                cmd.centerOn(id)
                              })
                            })
                            container.appendChild(btn)
                          }
                        }
                        draw()
                        const unsub = tabCtx.onWorldChange(draw)
                        signal.addEventListener('abort', unsub, { once: true })
                      }
                    }
                  ]
                })
              }
            ]
          }
        })
      )

      const tab = getEcsAppChrome().sidebarTabs[0]
      expect(tab.id).toBe('easyuse-nodes-map')

      const container = document.createElement('div')
      const ac = new AbortController()
      const tabCtx = createEcsSidebarTabContext()
      tab.render(container, ac.signal, tabCtx)

      expect(renderCount).toBe(1)
      const secondBtn = container.querySelector<HTMLButtonElement>(
        'button[data-node-id="2"]'
      )
      expect(secondBtn?.textContent).toBe('Output B:always')

      // Clicking jumps to node 2 via selectNodes + centerOn
      secondBtn?.click()
      expect(centered).toEqual([nid(2)])
      expect(hostSelected).toEqual([nid(2)])
      expect(runtime.world.get(WORKSPACE, Selection)?.nodeIds).toEqual([nid(2)])

      // Preflight rejects viewport navigation targeting nonexistent nodes
      const errorSpy = vi.mocked(console.error)
      errorSpy.mockClear()
      tabCtx.runCommand((cmd) => {
        cmd.centerOn(nid(999))
      })
      expect(centered).toEqual([nid(2)])
      expect(errorSpy).toHaveBeenCalledTimes(1)

      // Dispatching action through SidebarTabContext mutates mode & triggers live re-render
      await tabCtx.dispatchAction(toggleBypassAction, { nodeId: nid(2) })
      expect(runtime.world.get(nid(2), NodeMode)).toBe('bypass')
      const updatedBtn = container.querySelector<HTMLButtonElement>(
        'button[data-node-id="2"]'
      )
      expect(updatedBtn?.textContent).toBe('Output B:bypass')
      expect(renderCount).toBeGreaterThan(1)

      ac.abort()
    })
  })

  describe('Gap 4 (P0): Live execution present refresh, Defs resource, and node/slot parity', () => {
    it('refreshes AppChrome and node progress live during execution without manual syncAndTick', () => {
      const runtime = getEcsExtensionRuntime()
      const graph = createMockGraph([
        { id: 1, type: 'KSampler', title: 'Sampler' }
      ])
      runtime.attachGraph(graph)

      runtime.registerExtension(
        defineExtension({
          id: 'pack:live-telemetry',
          observers: [
            observe('execution:nodeExecuting', (ev, ctx) => {
              ctx.setProgress(ev.nodeId, 0.25)
              ctx.setBadge(ev.nodeId, 'exec-state', {
                text: 'Running',
                tone: 'active'
              })
            }),
            observe('execution:nodeExecuted', (ev, ctx) => {
              ctx.setProgress(ev.nodeId, null)
            })
          ],
          systems: {
            present: [
              (ctx) => {
                const queue = ctx.resource(QueueStatus)
                ctx.setAppChrome({
                  topBarBadges: [
                    {
                      id: 'queue-state',
                      text: queue.isExecuting ? 'RUNNING' : 'IDLE',
                      tone: queue.isExecuting ? 'warn' : 'ok'
                    }
                  ]
                })
              }
            ]
          }
        })
      )

      expect(getEcsAppChrome().topBarBadges[0]?.text).toBe('IDLE')

      // Execution start immediately updates AppChrome without calling syncAndTick()
      notifyEcsExecutionEvent('execution:start', {
        docUid: runtime.world.docUid,
        promptId: 'p-100',
        at: 1000
      })
      expect(getEcsAppChrome().topBarBadges[0]?.text).toBe('RUNNING')

      notifyEcsExecutionEvent('execution:nodeExecuting', {
        docUid: runtime.world.docUid,
        nodeId: nid(1),
        at: 1100
      })
      expect(getEcsNodeProgress(1)).toEqual({ value: 0.25, max: 1 })
      expect(runtime.world.get(nid(1), NodeProgress)).toEqual({
        value: 0.25,
        max: 1
      })
      expect(getEcsNodeBadges(1).map((b) => b.spec.text)).toContain('Running')

      notifyEcsExecutionEvent('execution:nodeExecuted', {
        docUid: runtime.world.docUid,
        nodeId: nid(1),
        output: {},
        at: 1500
      })
      expect(getEcsNodeProgress(1)).toBeUndefined()

      notifyEcsExecutionEvent('execution:afterRun', {
        docUid: runtime.world.docUid,
        promptIds: ['p-100'],
        at: 1600
      })
      expect(getEcsAppChrome().topBarBadges[0]?.text).toBe('IDLE')
    })

    it('exposes Defs resource, pinned/collapsed NodeMeta, SlotDecoration.label, addOutput/removeOutput, and LoadCtx connect/disconnect', () => {
      const runtime = getEcsExtensionRuntime()
      const defsResource: DefsResource = {
        get(type) {
          if (type === 'SaveImage') {
            return {
              type: 'SaveImage',
              isOutputNode: true,
              displayName: 'Save Image',
              category: 'image',
              description: 'Writes output images'
            }
          }
          return undefined
        },
        list() {
          return [
            {
              type: 'SaveImage',
              isOutputNode: true,
              displayName: 'Save Image',
              category: 'image',
              description: 'Writes output images'
            }
          ]
        }
      }

      const sourceNode: EcsHostNodeLike = {
        id: 1,
        type: 'VHS_BatchManager',
        title: 'Batch',
        outputs: [{ name: 'batch', type: 'VHS_BATCHMANAGER', links: [10] }]
      }
      const targetNode: EcsHostNodeLike = {
        id: 2,
        type: 'VHS_VideoCombine',
        title: 'Combine',
        inputs: [{ name: 'batch_manager', type: 'VHS_BATCHMANAGER', link: 10 }],
        outputs: [],
        flags: {}
      }
      const saveNode: EcsHostNodeLike = {
        id: 3,
        type: 'SaveImage',
        title: 'Save'
      }
      const legacyLink: EcsHostLinkLike = {
        id: 10,
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: 'VHS_BATCHMANAGER'
      }

      const graph = createMockGraph(
        [sourceNode, targetNode, saveNode],
        [legacyLink]
      )
      runtime.attachGraph(graph, { defs: defsResource })

      const pinAndCollapseCmd = defineCommand('test:pin-and-collapse', {
        label: 'Pin & Collapse'
      })

      let observedOutputNodeFlag = false
      runtime.registerExtension(
        defineExtension({
          id: 'pack:parity-check',
          commands: [
            {
              token: pinAndCollapseCmd,
              run({ cmd }) {
                cmd.setNodeMeta(nid(2), {
                  title: 'Combine (Pinned)',
                  pinned: true,
                  collapsed: true
                })
                cmd.addOutput(nid(2), {
                  name: 'audio_out',
                  type: 'AUDIO',
                  label: 'Audio'
                })
              }
            }
          ],
          systems: {
            load: [
              (ctx) => {
                // Verify Defs resource & getNodeDef helper
                const saveDef = ctx.getNodeDef('SaveImage')
                const fromResource = ctx.resource(Defs).get('SaveImage')
                observedOutputNodeFlag = Boolean(
                  saveDef?.isOutputNode && fromResource?.isOutputNode
                )

                // VHS wired legacy slot migration: batch_manager -> meta_batch
                const slots = ctx.get(nid(2), Slots)
                const legacySlot = slots?.inputs.find(
                  (s) => s.name === 'batch_manager'
                )
                if (!legacySlot) return
                const incoming = ctx
                  .linksTo(nid(2))
                  .find((l) => l.targetSlot === 0)
                ctx.cmd.addInput(nid(2), {
                  name: 'meta_batch',
                  type: 'VHS_BATCHMANAGER',
                  label: 'Meta Batch'
                })
                if (incoming) {
                  ctx.cmd.disconnect(incoming.id)
                  ctx.cmd.connect(
                    { nodeId: incoming.originId, slot: incoming.originSlot },
                    { nodeId: nid(2), slot: 'meta_batch' }
                  )
                }
                ctx.cmd.removeInput(nid(2), 'batch_manager')
              }
            ],
            present: [
              (ctx) => {
                ctx.setSlotDecoration(nid(2), {
                  direction: 'input',
                  name: 'meta_batch',
                  label: 'Meta Batch (Migrated)',
                  badge: 'v2'
                })
              }
            ]
          }
        })
      )

      expect(observedOutputNodeFlag).toBe(true)

      // Legacy slot migrated AND wire reconnected during load
      const migratedSlots = runtime.world.get(nid(2), Slots)
      expect(migratedSlots?.inputs.map((s) => s.name)).toEqual(['meta_batch'])
      expect(migratedSlots?.inputs[0]?.isConnected).toBe(true)

      // SlotDecoration.label preserved
      expect(getEcsSlotDecorations(2, 'input', 'meta_batch')).toEqual([
        {
          direction: 'input',
          name: 'meta_batch',
          label: 'Meta Batch (Migrated)',
          badge: 'v2'
        }
      ])

      // setNodeMeta (pinned/collapsed) + addOutput + removeOutput
      return runtime.dispatchCommand(pinAndCollapseCmd).then(async () => {
        const meta = runtime.world.get(nid(2), NodeMeta)
        expect(meta?.title).toBe('Combine (Pinned)')
        expect(meta?.pinned).toBe(true)
        expect(meta?.collapsed).toBe(true)
        expect(
          runtime.world.get(nid(2), Slots)?.outputs.map((s) => s.name)
        ).toEqual(['audio_out'])

        const tabCtx = createEcsSidebarTabContext()
        tabCtx.runCommand((cmd) => {
          cmd.removeOutput(nid(2), 'audio_out')
          cmd.setNodeMeta(nid(2), { pinned: false, collapsed: false })
        })
        expect(runtime.world.get(nid(2), Slots)?.outputs).toEqual([])
        expect(runtime.world.get(nid(2), NodeMeta)?.pinned).toBeUndefined()
        expect(runtime.world.get(nid(2), NodeMeta)?.collapsed).toBeUndefined()
      })
    })
  })

  describe('Gap 5 (P1): Completion ordering, scope-aware keybindings, prompt transform specificity, and DX fixes', () => {
    it('preserves Danbooru tag popularity order for equal-priority completions and honors item.priority', async () => {
      const runtime = getEcsExtensionRuntime()
      runtime.attachGraph(createMockGraph())

      runtime.registerExtension(
        defineExtension({
          id: 'pack:danbooru-tags',
          completions: [
            {
              id: 'danbooru-popularity',
              triggers: [''],
              triggerOnWord: true,
              provide: () => [
                { label: '1girl', insertText: '1girl' },
                { label: 'solo', insertText: 'solo' },
                { label: 'long_hair', insertText: 'long_hair' },
                { label: 'blue_eyes', insertText: 'blue_eyes' },
                { label: 'aaa_rare_tag', insertText: 'aaa_rare_tag' },
                {
                  label: 'pinned_favorite',
                  insertText: 'pinned_favorite',
                  priority: 100
                }
              ]
            }
          ]
        })
      )

      const items = await queryEcsCompletions({
        text: '1g',
        cursor: 2,
        trigger: '',
        nodeType: 'CLIPTextEncode',
        widgetName: 'text'
      })

      expect(items.map((item) => item.label)).toEqual([
        'pinned_favorite',
        '1girl',
        'solo',
        'long_hair',
        'blue_eyes',
        'aaa_rare_tag'
      ])
    })

    it('deduplicates keybindings per scope so global and editor Ctrl+Shift+L coexist cleanly', () => {
      const warnSpy = vi.mocked(console.warn)
      warnSpy.mockClear()
      const runtime = getEcsExtensionRuntime()
      runtime.attachGraph(createMockGraph())

      const openManagerCmd = defineCommand('lm:openManager', {
        label: 'Open LoRA Manager'
      })

      runtime.registerExtension(
        defineExtension({
          id: 'pack:lora-manager',
          commands: [{ token: openManagerCmd, run: () => {} }],
          keybindings: [
            {
              id: 'a-global-open-manager',
              shortcut: 'Ctrl+Shift+L',
              scope: 'global',
              command: openManagerCmd
            },
            {
              id: 'z-editor-insert-lora',
              shortcut: 'Ctrl+Shift+L',
              scope: 'editor',
              applyText: (input) => ({
                text: `${input.text}<lora:>`,
                selectionStart: input.text.length + 6,
                selectionEnd: input.text.length + 6
              })
            }
          ]
        })
      )

      // Zero false conflicts between global and editor scopes
      expect(runtime.registries.getKeybindingConflicts()).toEqual([])
      expect(warnSpy).not.toHaveBeenCalled()

      // Global scope resolves global command; editor scope executes text edit
      expect(
        runtime.registries.resolveKeybinding('Ctrl+Shift+L', {
          scope: 'global'
        })?.contribution.id
      ).toBe('a-global-open-manager')

      const edit = executeEcsTextKeybinding('Ctrl+Shift+L', {
        text: 'portrait ',
        selectionStart: 9,
        selectionEnd: 9,
        nodeType: 'CLIPTextEncode'
      })
      expect(edit?.text).toBe('portrait <lora:>')

      // Same-scope conflict is still detected
      runtime.registerExtension(
        defineExtension({
          id: 'pack:rival-editor',
          keybindings: [
            {
              id: 'rival-editor-lora',
              shortcut: 'Ctrl+Shift+L',
              scope: 'editor',
              applyText: (input) => input
            }
          ]
        })
      )
      expect(runtime.registries.getKeybindingConflicts()).toHaveLength(1)
      expect(warnSpy).toHaveBeenCalledTimes(1)
    })

    it('runs node-targeted prompt transforms before wildcard transforms regardless of pack-ID sort order', async () => {
      for (const [customScriptsPackId, vhsPackId] of [
        ['pack:a-custom-scripts', 'pack:z-vhs'],
        ['pack:z-custom-scripts', 'pack:a-vhs']
      ] as const) {
        resetEcsExtensionRuntime()
        const runtime = getEcsExtensionRuntime()
        runtime.attachGraph(
          createMockGraph([
            {
              id: 1,
              type: 'VHS_VideoCombine',
              title: 'Video Combine',
              widgets: [{ name: 'filename_prefix', value: '%date:yyyy-MM-dd%' }]
            }
          ])
        )

        const order: string[] = []
        runtime.registerExtension(
          defineExtension({
            id: customScriptsPackId,
            promptTransforms: [
              {
                id: 'wildcard-date',
                stage: 'template',
                transform: (input) => {
                  order.push('wildcard')
                  return String(input.value).replace(
                    '%date:yyyy-MM-dd%',
                    '2026-12-06-generic'
                  )
                }
              }
            ]
          })
        )

        runtime.registerExtension(
          defineExtension({
            id: vhsPackId,
            promptTransforms: [
              {
                id: 'vhs-date',
                stage: 'template',
                nodeTypes: ['VHS_VideoCombine'],
                transform: (input) => {
                  order.push('targeted')
                  return String(input.value).replace(
                    '%date:yyyy-MM-dd%',
                    '2026-12-06-vhs'
                  )
                }
              }
            ]
          })
        )

        const result = await runEcsPromptTransforms({
          nodeId: nid(1),
          nodeType: 'VHS_VideoCombine',
          widgetName: 'filename_prefix',
          value: '%date:yyyy-MM-dd%'
        })

        expect(result.aborted).toBe(false)
        if (!result.aborted) {
          expect(order).toEqual(['targeted', 'wildcard'])
          expect(result.output).toBe('2026-12-06-vhs')
        }
      }
    })

    it('tracks per-tick changedWidgets(nodeId) and preserves enum literal union types in defineSetting', () => {
      const modeSetting = defineSetting('test:qualityMode', {
        name: 'Quality Mode',
        schema: t.enum(['fast', 'balanced', 'quality']),
        defaultValue: 'balanced'
      })
      expectTypeOf(modeSetting).toEqualTypeOf<
        SettingToken<'fast' | 'balanced' | 'quality'>
      >()

      const runtime = getEcsExtensionRuntime()
      const node: EcsHostNodeLike = {
        id: 1,
        type: 'KSampler',
        title: 'Sampler',
        widgets: [
          { name: 'steps', value: 20 },
          { name: 'cfg', value: 7 },
          { name: 'sampler_name', value: 'euler' }
        ]
      }
      const graph = createMockGraph([node])
      runtime.attachGraph(graph)

      const observedChanged: Array<readonly string[]> = []
      runtime.registerExtension(
        defineExtension({
          id: 'pack:widget-diff-watcher',
          settings: [modeSetting],
          systems: {
            edit: [
              (ctx) => {
                const mode = ctx.setting(modeSetting)
                expectTypeOf(mode).toEqualTypeOf<
                  'fast' | 'balanced' | 'quality'
                >()
                observedChanged.push(ctx.changedWidgets(nid(1)))
              }
            ]
          }
        })
      )

      // No widget changed on an idle sync tick
      runtime.syncAndTick('local')
      expect(observedChanged.at(-1)).toEqual([])

      // Mutating only `cfg` reports only `['cfg']`
      if (node.widgets) {
        node.widgets[1].value = 8.5
      }
      runtime.syncAndTick('local')
      expect(observedChanged.at(-1)).toEqual(['cfg'])
      expect(runtime.world.get(nid(1), Widgets)?.cfg).toBe(8.5)

      // Subsequent tick with no changes clears changedWidgets
      runtime.syncAndTick('local')
      expect(observedChanged.at(-1)).toEqual([])
    })
  })
})
