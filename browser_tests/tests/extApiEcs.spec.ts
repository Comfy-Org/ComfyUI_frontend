import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { EcsDevGlobal } from '@/platform/extApiEcs/runtime'
import type { NodeId as EcsNodeId } from '@/platform/extApiEcs/types'

interface EcsSimulacraDevGlobal {
  readonly packs: readonly string[]
  enable(id: string): boolean
  disable(id: string): boolean
  toggle(id: string): boolean
  enableAll(): readonly string[]
  disableAll(): readonly string[]
}

type WindowWithEcsGlobals = Window & {
  __comfyExtEcs?: EcsDevGlobal
  __comfyExtEcsSimulacra?: EcsSimulacraDevGlobal
}

test.describe(
  'Proposal D ECS Extension API',
  { tag: ['@ui', '@canvas'] },
  () => {
    test.afterEach(async ({ page }) => {
      await page.evaluate(() => {
        const win = window as WindowWithEcsGlobals
        win.__comfyExtEcsSimulacra?.disableAll()
      })
    })

    test('boots runtime dev globals and toggles all 14 simulacra cleanly from ECS API Lab panel', async ({
      comfyPage,
      page
    }) => {
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const bootState = await page.evaluate(() => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs
        const simulacra = win.__comfyExtEcsSimulacra
        const diagnostics = ecs?.getDiagnostics()
        return {
          hasEcsGlobal: ecs !== undefined,
          hasSimulacraGlobal: simulacra !== undefined,
          packCount: simulacra?.packs.length ?? 0,
          hasGraph: diagnostics?.hasGraph ?? false,
          initialActivePacks: diagnostics?.registries.counts.packs ?? -1
        }
      })

      expect(bootState).toEqual({
        hasEcsGlobal: true,
        hasSimulacraGlobal: true,
        packCount: 14,
        hasGraph: true,
        initialActivePacks: 0
      })

      await comfyPage.bottomPanel.toggleButton.click()
      await expect(comfyPage.bottomPanel.root).toBeVisible()

      const ecsLabTab = comfyPage.bottomPanel.root.getByRole('tab', {
        name: /ECS API Lab/i
      })
      await expect(ecsLabTab).toBeVisible()
      await ecsLabTab.click()

      const devPanel = page.getByTestId('ecs-dev-panel')
      await expect(devPanel).toBeVisible()
      await expect(devPanel.locator('[data-testid^="ecs-pack-"]')).toHaveCount(
        14
      )

      await page.getByTestId('ecs-enable-all').click()
      await expect(page.getByTestId('ecs-metric-packs')).toContainText('14')

      const enabledCount = await page.evaluate(() => {
        const win = window as WindowWithEcsGlobals
        return win.__comfyExtEcs?.getDiagnostics().registries.counts.packs
      })
      expect(enabledCount).toBe(14)

      await page.getByTestId('ecs-disable-all').click()
      await expect(page.getByTestId('ecs-metric-packs')).toContainText('0')

      const teardownState = await page.evaluate(() => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs!
        const diagnostics = ecs.getDiagnostics()
        const snapshot = ecs.getWorldSnapshot()
        return {
          counts: diagnostics.registries.counts,
          totalNodeBadges: snapshot.nodes.reduce(
            (sum, node) => sum + node.badges.length,
            0
          ),
          appChrome: {
            actionBarButtons: snapshot.appChrome.actionBarButtons.length,
            topBarBadges: snapshot.appChrome.topBarBadges.length,
            sidebarTabs: snapshot.appChrome.sidebarTabs.length
          }
        }
      })

      expect(teardownState).toEqual({
        counts: {
          packs: 0,
          components: 0,
          resources: 0,
          settings: 0,
          storage: 0,
          commands: 0,
          actions: 0,
          assetMetadataProviders: 0,
          menus: 0,
          completions: 0,
          keybindings: 0,
          promptTransforms: 0,
          connectionValidators: 0,
          dropHandlers: 0,
          importHandlers: 0,
          doubleClickHandlers: 0,
          widgetRenderers: 0,
          attachedWidgets: 0,
          typeColors: 0,
          observers: 0,
          systems: { load: 0, edit: 0, present: 0, exec: 0 }
        },
        totalNodeBadges: 0,
        appChrome: {
          actionBarButtons: 0,
          topBarBadges: 0,
          sidebarTabs: 0
        }
      })
      expect(pageErrors).toEqual([])
    })

    test('coexists Easy-Use execution timing badges with rgthree badges without dirtying workflow undo state', async ({
      comfyPage,
      page
    }) => {
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const setupResult = await page.evaluate(() => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs!
        const simulacra = win.__comfyExtEcsSimulacra!
        const graph = window.app!.rootGraph
        const NodeCtor = window.LGraphNode!

        const node = new NodeCtor('Coexistence Sampler')
        node.type = 'KSampler'
        node.comfyClass = 'KSampler'
        node.mode = 4 // BYPASS so rgthree emits its RG3 Bypass badge
        graph.add(node)

        simulacra.enable('ecs-simulacra/easy-use')
        simulacra.enable('ecs-simulacra/rgthree')
        ecs.syncAndTick('load')

        return {
          nodeId: String(node.id),
          docUid: ecs.getWorldSnapshot().docUid
        }
      })

      const undoBefore = await comfyPage.workflow.getUndoQueueSize()
      const changeCountBefore = await comfyPage.workflow.getChangeCount()

      const badgeSnapshots = await page.evaluate(({ nodeId, docUid }) => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs!
        const ecsNodeId = nodeId as EcsNodeId

        const readBadges = () => {
          const snapshot = ecs.getWorldSnapshot()
          const entry = snapshot.nodes.find((n) => n.id === ecsNodeId)
          return (entry?.badges ?? []).map((badge) => ({
            packId: badge.packId,
            badgeId: badge.badgeId,
            text: badge.spec.text,
            tone: badge.spec.tone
          }))
        }

        ecs.dispatchExecutionEvent('execution:start', {
          docUid,
          promptId: 'prompt-e2e-coexist',
          at: 1000
        })

        ecs.dispatchExecutionEvent('execution:nodeExecuting', {
          docUid,
          nodeId: ecsNodeId,
          nodeType: 'KSampler',
          at: 1000
        })
        const whileExecuting = readBadges()

        ecs.dispatchExecutionEvent('execution:nodeExecuted', {
          docUid,
          nodeId: ecsNodeId,
          nodeType: 'KSampler',
          at: 1245,
          output: {}
        })
        const afterExecuted = readBadges()

        return { whileExecuting, afterExecuted }
      }, setupResult)

      const undoAfter = await comfyPage.workflow.getUndoQueueSize()
      const changeCountAfter = await comfyPage.workflow.getChangeCount()

      expect(badgeSnapshots.whileExecuting).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            packId: 'ecs-simulacra/easy-use',
            badgeId: 'easyuse-timing',
            text: 'Running...'
          }),
          expect.objectContaining({
            packId: 'ecs-simulacra/rgthree',
            badgeId: 'rgthree-mode',
            text: 'RG3 Bypass'
          })
        ])
      )

      expect(badgeSnapshots.afterExecuted).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            packId: 'ecs-simulacra/easy-use',
            badgeId: 'easyuse-timing',
            text: '245ms',
            tone: 'ok'
          }),
          expect.objectContaining({
            packId: 'ecs-simulacra/rgthree',
            badgeId: 'rgthree-mode',
            text: 'RG3 Bypass',
            tone: 'warn'
          })
        ])
      )

      expect(undoAfter).toBe(undoBefore)
      expect(changeCountAfter).toBe(changeCountBefore)
      expect(pageErrors).toEqual([])
    })

    test('applies VHS conditional widget visibility lattice and connected-input guard on live LiteGraph nodes', async ({
      comfyPage
    }) => {
      const { page } = comfyPage
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const vhsResult = await page.evaluate(() => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs!
        const simulacra = win.__comfyExtEcsSimulacra!
        const graph = window.app!.rootGraph
        const NodeCtor = window.LGraphNode!

        simulacra.enable('ecs-simulacra/vhs')

        const vhsNode = new NodeCtor('Video Combine')
        vhsNode.type = 'VHS_VideoCombine'
        vhsNode.comfyClass = 'VHS_VideoCombine'
        const formatWidget = vhsNode.addWidget(
          'combo',
          'format',
          'image/gif',
          () => {},
          { values: ['video/h264-mp4', 'image/gif', 'image/webp'] }
        )
        vhsNode.addWidget('number', 'crf', 19, () => {})
        vhsNode.addWidget('number', 'loop_count', 0, () => {})
        vhsNode.addInput('crf', 'INT')
        vhsNode.addOutput('VHS_FILENAMES', 'VHS_FILENAMES')
        graph.add(vhsNode)

        ecs.syncAndTick('local')
        const nodeId = String(vhsNode.id) as EcsNodeId

        const readNodeView = () => {
          const snapshot = ecs.getWorldSnapshot()
          const entry = snapshot.nodes.find((n) => n.id === nodeId)
          return {
            fitHeight: entry?.presentation.fitHeight,
            crfState: entry?.widgetPresentation.crf?.state,
            crfReason: entry?.widgetPresentation.crf?.reason,
            loopCountState: entry?.widgetPresentation.loop_count?.state
          }
        }

        // Unlinked GIF: crf is hidden, loop_count is visible, fitHeight is true
        const gifUnlinked = readNodeView()

        // Verify monotone visibility lattice: a competing pack requesting 'visible'
        // cannot override VHS's 'hidden' state
        const disposeCompeting = ecs.registerExtension({
          id: 'e2e-test/competing-visible',
          version: '0.1.0',
          systems: {
            present: [
              {
                id: 'force-visible',
                run(ctx) {
                  ctx.setWidgetUI(nodeId, 'crf', { state: 'visible' })
                }
              }
            ]
          }
        })
        ecs.syncAndTick('local')
        const underLatticeCompetition = readNodeView()
        disposeCompeting()

        // Connect a real LiteGraph link to crf: connected-input guard prevents hiding crf
        const sourceNode = new NodeCtor('CRF Source')
        sourceNode.type = 'PrimitiveNode'
        sourceNode.addOutput('INT', 'INT')
        graph.add(sourceNode)
        const link = sourceNode.connect(0, vhsNode, 'crf')
        ecs.syncAndTick('local')
        const gifLinked = readNodeView()

        // Switch format back to mp4: crf is visible, loop_count is disabled
        formatWidget.value = 'video/h264-mp4'
        ecs.syncAndTick('local')
        const mp4Linked = readNodeView()

        return {
          linkCreated: link !== null,
          gifUnlinked,
          underLatticeCompetition,
          gifLinked,
          mp4Linked
        }
      })

      expect(vhsResult.linkCreated).toBe(true)
      expect(vhsResult.gifUnlinked).toEqual({
        fitHeight: true,
        crfState: 'hidden',
        crfReason: undefined,
        loopCountState: 'visible'
      })
      expect(vhsResult.underLatticeCompetition.crfState).toBe('hidden')
      expect(vhsResult.gifLinked.fitHeight).toBe(true)
      expect(vhsResult.gifLinked.crfState).toBe('disabled')
      expect(vhsResult.gifLinked.crfReason).toContain('linked')
      expect(vhsResult.mp4Linked.crfState).toBe('visible')
      expect(vhsResult.mp4Linked.loopCountState).toBe('disabled')
      expect(pageErrors).toEqual([])
    })

    test('grows and prunes KJNodes SmartSwitch trailing input slots on local commits only', async ({
      comfyPage
    }) => {
      const { page } = comfyPage
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const slotTransitions = await page.evaluate(() => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs!
        const simulacra = win.__comfyExtEcsSimulacra!
        const graph = window.app!.rootGraph
        const NodeCtor = window.LGraphNode!

        simulacra.enable('ecs-simulacra/kjnodes')

        const sourceNode = new NodeCtor('Source')
        sourceNode.type = 'TestSource'
        sourceNode.addOutput('out', '*')
        graph.add(sourceNode)

        const switchNode = new NodeCtor('Smart Switch')
        switchNode.type = 'SmartSwitch'
        switchNode.comfyClass = 'SmartSwitch'
        switchNode.addInput('input_1', '*')
        graph.add(switchNode)

        const inputNames = (node: LGraphNode) =>
          node.inputs.map((slot) => slot.name)

        ecs.syncAndTick('load')
        const initialSlots = inputNames(switchNode)

        // Connect input_1 and sync locally -> deferred ctx.cmd.addInput appends input_2
        const link = sourceNode.connect(0, switchNode, 'input_1')
        ecs.syncAndTick('local')
        const afterConnectLocal = inputNames(switchNode)

        // Disconnect input_1: remote sync must NOT mutate slots, local sync prunes input_2
        sourceNode.disconnectOutput(0)
        ecs.syncAndTick('remote')
        const afterDisconnectRemote = inputNames(switchNode)

        ecs.syncAndTick('local')
        const afterDisconnectLocal = inputNames(switchNode)

        return {
          linkCreated: link !== null,
          initialSlots,
          afterConnectLocal,
          afterDisconnectRemote,
          afterDisconnectLocal
        }
      })

      expect(slotTransitions).toEqual({
        linkCreated: true,
        initialSlots: ['input_1'],
        afterConnectLocal: ['input_1', 'input_2'],
        afterDisconnectRemote: ['input_1', 'input_2'],
        afterDisconnectLocal: ['input_1']
      })
      expect(pageErrors).toEqual([])
    })

    test('fans out prompt autocomplete and resolves single-winner text keybindings across LoRA Manager and Custom Scripts', async ({
      comfyPage
    }) => {
      const { page } = comfyPage
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const promptAssistResult = await page.evaluate(async () => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs!
        const simulacra = win.__comfyExtEcsSimulacra!

        simulacra.enable('ecs-simulacra/lora-manager')
        simulacra.enable('ecs-simulacra/custom-scripts')
        ecs.syncAndTick('local')

        const worldReader = ecs.runtime.world.createWorldReader()

        const loraCompletions = await ecs.runtime.registries.queryCompletions(
          {
            text: 'cinematic portrait <lora:flux',
            cursor: 29,
            trigger: '<lora:',
            nodeType: 'CLIPTextEncode'
          },
          worldReader,
          { inputType: 'STRING' }
        )

        const tagCompletions = await ecs.runtime.registries.queryCompletions(
          {
            text: 'portrait, master',
            cursor: 16,
            trigger: ', ',
            nodeType: 'CLIPTextEncode'
          },
          worldReader,
          { inputType: 'STRING' }
        )

        const weightUpEdit = ecs.runtime.registries.executeTextKeybinding(
          'Ctrl+ArrowUp',
          {
            text: 'red cat, sunset',
            selectionStart: 0,
            selectionEnd: 7,
            nodeType: 'CLIPTextEncode'
          },
          { inputType: 'STRING', world: worldReader }
        )

        const loraInsertEdit = ecs.runtime.registries.executeTextKeybinding(
          'Ctrl+Shift+L',
          {
            text: 'portrait ',
            selectionStart: 9,
            selectionEnd: 9,
            nodeType: 'CLIPTextEncode'
          },
          { inputType: 'STRING', world: worldReader }
        )

        return {
          loraLabels: loraCompletions.map((item) => item.label),
          loraInsertTexts: loraCompletions.map((item) => item.insertText),
          tagLabels: tagCompletions.map((item) => item.label),
          weightUpText: weightUpEdit?.text,
          loraInsertText: loraInsertEdit?.text,
          keybindingConflicts: ecs.getDiagnostics().keybindingConflicts.length
        }
      })

      expect(promptAssistResult.loraLabels).toContain('flux_cinematic_v2')
      expect(promptAssistResult.loraInsertTexts).toContain(
        '<lora:flux_cinematic_v2:0.8>'
      )
      expect(promptAssistResult.tagLabels).toContain('masterpiece')
      expect(promptAssistResult.weightUpText).toBe('(red cat:1.05), sunset')
      expect(promptAssistResult.loraInsertText).toBe(
        'portrait <lora:flux_cinematic_v2:0.8>'
      )
      expect(promptAssistResult.keybindingConflicts).toBe(0)
      expect(pageErrors).toEqual([])
    })

    test('executes staged prompt pipeline (expand -> template) and cleanly handles value-based abortPrompt via graphToPrompt', async ({
      comfyPage
    }) => {
      const { page } = comfyPage
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const pipelineResult = await page.evaluate(async () => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs!
        const simulacra = win.__comfyExtEcsSimulacra!
        const app = window.app!
        const graph = app.rootGraph
        const NodeCtor = window.LGraphNode!

        simulacra.enable('ecs-simulacra/prompt-travel')
        simulacra.enable('ecs-simulacra/custom-scripts')

        graph.clear()

        const promptNode = new NodeCtor('Prompt Encoder')
        promptNode.type = 'CLIPTextEncode'
        promptNode.comfyClass = 'CLIPTextEncode'
        const textWidget = promptNode.addWidget(
          'text',
          'text',
          '{cat|dog} in %date:yyyy%',
          () => {}
        )
        graph.add(promptNode)
        ecs.syncAndTick('local')

        const validPrompt = await app.graphToPrompt(graph)
        const nodeKey = String(promptNode.id)
        const expandedText = validPrompt.output[nodeKey]?.inputs.text

        // Malformed Prompt Travel syntax triggers value-based abortPrompt without throwing
        textWidget.value = '0: "broken {unclosed choice"'
        ecs.syncAndTick('local')
        const abortedPrompt = await app.graphToPrompt(graph)

        return {
          expectedYear: String(new Date().getUTCFullYear()),
          validAborted: validPrompt.aborted ?? false,
          expandedText,
          malformedAborted: abortedPrompt.aborted ?? false,
          malformedAbortReason: abortedPrompt.abortReason ?? '',
          malformedOutputKeys: Object.keys(abortedPrompt.output)
        }
      })

      expect(pipelineResult.validAborted).toBe(false)
      expect(pipelineResult.expandedText).toBe(
        `cat in ${pipelineResult.expectedYear}`
      )
      expect(pipelineResult.malformedAborted).toBe(true)
      expect(pipelineResult.malformedAbortReason).toContain('Unclosed')
      expect(pipelineResult.malformedOutputKeys).toEqual([])
      expect(pageErrors).toEqual([])
    })

    test('vetoes self-loop connections on live LiteGraph connectSlots and tears down cleanly', async ({
      comfyPage
    }) => {
      const { page } = comfyPage
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const vetoAndTeardown = await page.evaluate(() => {
        const win = window as WindowWithEcsGlobals
        const ecs = win.__comfyExtEcs!
        const simulacra = win.__comfyExtEcsSimulacra!
        const graph = window.app!.rootGraph
        const NodeCtor = window.LGraphNode!

        simulacra.enable('ecs-simulacra/rgthree')

        const loopNode = new NodeCtor('Self Loop Target')
        loopNode.type = 'KSampler'
        loopNode.comfyClass = 'KSampler'
        loopNode.mode = 4 // BYPASS to create a badge we verify clears on teardown
        loopNode.addInput('latent_in', 'LATENT')
        loopNode.addOutput('latent_out', 'LATENT')
        graph.add(loopNode)
        ecs.syncAndTick('local')

        const linksBefore = graph.links.size
        const selfLoopLink = loopNode.connectSlots(
          loopNode.outputs[0],
          loopNode,
          loopNode.inputs[0],
          undefined
        )
        const linksAfter = graph.links.size

        const validationOutcome = ecs.runtime.registries.validateConnection({
          origin: {
            nodeId: String(loopNode.id) as EcsNodeId,
            nodeType: loopNode.type,
            slot: 'latent_out',
            slotType: 'LATENT'
          },
          target: {
            nodeId: String(loopNode.id) as EcsNodeId,
            nodeType: loopNode.type,
            slot: 'latent_in',
            slotType: 'LATENT'
          },
          world: ecs.runtime.world.createWorldReader()
        })

        const badgesBeforeDisable =
          ecs.getWorldSnapshot().nodes.find((n) => n.id === String(loopNode.id))
            ?.badges.length ?? 0

        simulacra.disableAll()
        ecs.syncAndTick('local')

        const diagnosticsAfter = ecs.getDiagnostics()
        const snapshotAfter = ecs.getWorldSnapshot()
        const residualBadges = snapshotAfter.nodes.reduce(
          (sum, node) => sum + node.badges.length,
          0
        )
        const residualWidgetOverrides = snapshotAfter.nodes.reduce(
          (sum, node) => sum + Object.keys(node.widgetPresentation).length,
          0
        )

        return {
          selfLoopLinkIsNull: selfLoopLink === null,
          linksUnchanged: linksBefore === linksAfter,
          validationAllowed: validationOutcome.allowed,
          validationReason: validationOutcome.reason ?? '',
          badgesBeforeDisable,
          remainingPacks: diagnosticsAfter.registries.counts.packs,
          remainingValidators:
            diagnosticsAfter.registries.counts.connectionValidators,
          residualBadges,
          residualWidgetOverrides
        }
      })

      expect(vetoAndTeardown).toEqual({
        selfLoopLinkIsNull: true,
        linksUnchanged: true,
        validationAllowed: false,
        validationReason: 'Self-loop connections are not allowed',
        badgesBeforeDisable: 1,
        remainingPacks: 0,
        remainingValidators: 0,
        residualBadges: 0,
        residualWidgetOverrides: 0
      })
      expect(pageErrors).toEqual([])
    })
  }
)
