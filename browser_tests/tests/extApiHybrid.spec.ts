import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type {
  ExtApiDevGlobal,
  ExtApiSimulacraDevGlobal
} from '@/platform/extApi/devGlobal'

type WindowWithExtApiGlobals = Window & {
  __comfyExtApi?: ExtApiDevGlobal
  __comfyExtApiSimulacra?: ExtApiSimulacraDevGlobal
}

test.describe(
  'Proposal H Hybrid Extension API',
  { tag: ['@ui', '@canvas'] },
  () => {
    test.afterEach(async ({ page }) => {
      await page.evaluate(() => {
        const win = window as WindowWithExtApiGlobals
        win.__comfyExtApiSimulacra?.disableAll()
      })
    })

    test('boots runtime dev globals and toggles all simulacra cleanly from Ext API Lab panel', async ({
      comfyPage,
      page
    }) => {
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const bootState = await page.evaluate(() => {
        const win = window as WindowWithExtApiGlobals
        const extApi = win.__comfyExtApi
        const simulacra = win.__comfyExtApiSimulacra
        return {
          hasExtApiGlobal: extApi !== undefined,
          hasSimulacraGlobal: simulacra !== undefined,
          packCount: simulacra?.packs.length ?? 0,
          hasActiveDoc: extApi?.runtime.getActiveDocumentReader() !== undefined,
          initialActivePacks: extApi?.activePacks().length ?? -1
        }
      })

      expect(bootState).toEqual({
        hasExtApiGlobal: true,
        hasSimulacraGlobal: true,
        packCount: 19,
        hasActiveDoc: true,
        initialActivePacks: 0
      })

      await comfyPage.bottomPanel.toggleButton.click()
      await expect(comfyPage.bottomPanel.root).toBeVisible()

      const extLabTab = comfyPage.bottomPanel.root.getByRole('tab', {
        name: /Ext API Lab/i
      })
      await expect(extLabTab).toBeVisible()
      await extLabTab.click()

      const devPanel = page.getByTestId('ext-api-dev-panel')
      await expect(devPanel).toBeVisible()
      await expect(
        devPanel.locator('[data-testid^="ext-api-pack-"]')
      ).toHaveCount(19)

      await page.getByTestId('ext-api-enable-all').click()
      await expect(page.getByTestId('ext-api-active-count')).toHaveText('19')

      const enabledCount = await page.evaluate(() => {
        const win = window as WindowWithExtApiGlobals
        return win.__comfyExtApi?.activePacks().length
      })
      expect(enabledCount).toBe(19)

      await page.getByTestId('ext-api-disable-all').click()
      await expect(page.getByTestId('ext-api-active-count')).toHaveText('0')

      const teardownState = await page.evaluate(() => {
        const win = window as WindowWithExtApiGlobals
        const extApi = win.__comfyExtApi!
        const graph = window.app!.rootGraph
        const totalBadges = graph.nodes.reduce(
          (sum, node) => sum + extApi.getNodeBadges(graph, node).length,
          0
        )
        return {
          activePacks: extApi.activePacks().length,
          widgetTypes: extApi.runtime.registries.listWidgetTypes().length,
          hasCompletions: extApi.runtime.registries.hasCompletionProviders(),
          hasAssetMeta: extApi.runtime.registries.hasAssetMetadataProviders(),
          hasConnectionRules: extApi.runtime.registries.hasConnectionRules(),
          hasTransforms: extApi.runtime.promptPipeline.hasTransforms(),
          totalBadges
        }
      })

      expect(teardownState).toEqual({
        activePacks: 0,
        widgetTypes: 0,
        hasCompletions: false,
        hasAssetMeta: false,
        hasConnectionRules: false,
        hasTransforms: false,
        totalBadges: 0
      })
      expect(pageErrors).toEqual([])
    })

    test('coexists Easy-Use/Timing badges with rgthree badges without dirtying workflow undo state', async ({
      comfyPage,
      page
    }) => {
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const setupResult = await page.evaluate(async () => {
        const win = window as WindowWithExtApiGlobals
        const simulacra = win.__comfyExtApiSimulacra!
        const graph = window.app!.rootGraph
        const NodeCtor = window.LGraphNode!

        const node = new NodeCtor('Coexistence Sampler')
        node.type = 'KSampler'
        node.comfyClass = 'KSampler'
        node.mode = 4 // BYPASS so rgthree emits its RG3 Bypass badge
        graph.add(node)

        await simulacra.enable('simulacra/easy-use')
        await simulacra.enable('simulacra/rgthree')
        await simulacra.enable('simulacra/hybrid-timing-badges')

        return {
          nodeId: String(node.id)
        }
      })

      const undoBefore = await comfyPage.workflow.getUndoQueueSize()
      const changeCountBefore = await comfyPage.workflow.getChangeCount()

      const badgeSnapshots = await page.evaluate(({ nodeId }) => {
        const win = window as WindowWithExtApiGlobals
        const extApi = win.__comfyExtApi!
        const app = window.app!
        const graph = app.rootGraph
        const node = graph.nodes.find((n) => String(n.id) === nodeId)!

        const readBadges = () =>
          extApi.getNodeBadges(graph, node).map((badge) => ({
            packId: badge.packId,
            text: badge.text,
            tone: badge.tone
          }))

        extApi.notifyExecutionStart(graph.id, 'prompt-e2e-coexist')
        app.api.dispatchCustomEvent('executing', nodeId)
        const whileExecuting = readBadges()

        app.api.dispatchCustomEvent('executed', {
          node: nodeId,
          display_node: nodeId,
          output: { duration_ms: 245 },
          prompt_id: 'prompt-e2e-coexist'
        })
        const afterExecuted = readBadges()

        return { whileExecuting, afterExecuted }
      }, setupResult)

      const undoAfter = await comfyPage.workflow.getUndoQueueSize()
      const changeCountAfter = await comfyPage.workflow.getChangeCount()

      expect(badgeSnapshots.whileExecuting).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            packId: 'simulacra/rgthree',
            text: 'RG3 Bypass'
          }),
          expect.objectContaining({
            packId: 'simulacra/hybrid-timing-badges',
            text: '…'
          })
        ])
      )

      expect(badgeSnapshots.afterExecuted).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            packId: 'simulacra/rgthree',
            text: 'RG3 Bypass',
            tone: 'warn'
          }),
          expect.objectContaining({
            packId: 'simulacra/hybrid-timing-badges',
            text: '245ms',
            tone: 'ok'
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

      const vhsResult = await page.evaluate(async () => {
        const win = window as WindowWithExtApiGlobals
        const extApi = win.__comfyExtApi!
        const simulacra = win.__comfyExtApiSimulacra!
        const graph = window.app!.rootGraph
        const NodeCtor = window.LGraphNode!

        await simulacra.enable('simulacra/vhs')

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
        // Ensure node has an extension identity registered
        extApi.getNodeId(graph, vhsNode)

        const readNodeView = () => {
          const pres = extApi.evaluateNodePresentation(graph, vhsNode)
          return {
            crfState: pres?.widgets.crf?.state,
            crfReason: pres?.widgets.crf?.reason,
            loopCountState: pres?.widgets.loop_count?.state
          }
        }

        // Unlinked GIF: crf is hidden, loop_count is visible
        const gifUnlinked = readNodeView()

        // Monotone lattice: a competing pack requesting 'visible' cannot override 'hidden'
        await extApi.activatePack('e2e-test/competing-visible', (ctx) => {
          ctx.present.forNode('VHS_VideoCombine', () => ({
            widgets: { crf: { state: 'visible' } }
          }))
        })
        const underLatticeCompetition = readNodeView()
        extApi.deactivatePack('e2e-test/competing-visible')

        // Connect a real LiteGraph link to crf: connected-input guard prevents hiding crf
        const sourceNode = new NodeCtor('CRF Source')
        sourceNode.type = 'PrimitiveNode'
        sourceNode.addOutput('INT', 'INT')
        graph.add(sourceNode)
        const link = sourceNode.connect(0, vhsNode, 'crf')
        const gifLinked = readNodeView()

        // Switch format back to mp4: crf is visible, loop_count is disabled
        formatWidget.value = 'video/h264-mp4'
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
        crfState: 'hidden',
        crfReason: undefined,
        loopCountState: 'visible'
      })
      expect(vhsResult.underLatticeCompetition.crfState).toBe('hidden')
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

      const slotTransitions = await page.evaluate(async () => {
        const win = window as WindowWithExtApiGlobals
        const extApi = win.__comfyExtApi!
        const simulacra = win.__comfyExtApiSimulacra!
        const graph = window.app!.rootGraph
        const NodeCtor = window.LGraphNode!

        await simulacra.enable('simulacra/hybrid-smart-switch')

        const sourceNode = new NodeCtor('Source')
        sourceNode.type = 'TestSource'
        sourceNode.addOutput('out', '*')

        const switchNode = new NodeCtor('Smart Switch')
        switchNode.type = 'SmartSwitch'
        switchNode.comfyClass = 'SmartSwitch'
        switchNode.addInput('input_1', '*')

        const inputNames = (node: LGraphNode) =>
          node.inputs.map((slot) => slot.name)

        // Adding under 'load' source must not trigger reactive mutations
        extApi.withGraphIntentSource('load', () => {
          graph.add(sourceNode)
          graph.add(switchNode)
        })
        const initialSlots = inputNames(switchNode)

        // Connecting locally triggers onLocalCommit -> appends input_2
        const link = sourceNode.connect(0, switchNode, 'input_1')
        const afterConnectLocal = inputNames(switchNode)

        // Disconnecting under 'agent-remote' must NOT prune input_2
        extApi.withGraphIntentSource('agent-remote', () => {
          sourceNode.disconnectOutput(0)
        })
        const afterDisconnectRemote = inputNames(switchNode)

        // A subsequent local mutation triggers onLocalCommit -> prunes trailing spare input_2
        switchNode.title = 'Smart Switch (Local)'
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
        const win = window as WindowWithExtApiGlobals
        const extApi = win.__comfyExtApi!
        const simulacra = win.__comfyExtApiSimulacra!

        await simulacra.enable('simulacra/lora-manager')
        await simulacra.enable('simulacra/custom-scripts')
        await simulacra.enable('simulacra/hybrid-core-bundle')

        const loraCompletions = await extApi.queryCompletions(
          {
            text: 'cinematic portrait <lora:flux',
            cursor: 29,
            trigger: '<lora:',
            nodeType: 'CLIPTextEncode'
          },
          { inputType: 'STRING' }
        )

        const tagCompletions = await extApi.queryCompletions(
          {
            text: 'portrait, master',
            cursor: 16,
            trigger: ', ',
            nodeType: 'CLIPTextEncode'
          },
          { inputType: 'STRING' }
        )

        const weightUpEdit = extApi.executeTextCommand(
          'Ctrl+ArrowUp',
          {
            text: 'red cat, sunset',
            selectionStart: 0,
            selectionEnd: 7,
            nodeType: 'CLIPTextEncode'
          },
          { inputType: 'STRING' }
        )

        const loraInsertEdit = extApi.executeTextCommand(
          'Ctrl+Shift+L',
          {
            text: 'portrait ',
            selectionStart: 9,
            selectionEnd: 9,
            nodeType: 'CLIPTextEncode'
          },
          { inputType: 'STRING' }
        )

        return {
          loraLabels: loraCompletions.map((item) => item.label),
          loraInsertTexts: loraCompletions.map((item) => item.insertText),
          tagLabels: tagCompletions.map((item) => item.label),
          weightUpText: weightUpEdit?.text,
          loraInsertText: loraInsertEdit?.text,
          keybindingConflicts:
            extApi.runtime.registries.getKeymapConflicts().length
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

    test('vetoes self-loop connections on live LiteGraph connectSlots and tears down cleanly', async ({
      comfyPage
    }) => {
      const { page } = comfyPage
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const vetoAndTeardown = await page.evaluate(async () => {
        const win = window as WindowWithExtApiGlobals
        const extApi = win.__comfyExtApi!
        const simulacra = win.__comfyExtApiSimulacra!
        const graph = window.app!.rootGraph
        const NodeCtor = window.LGraphNode!

        await simulacra.enable('simulacra/rgthree')

        const loopNode = new NodeCtor('Self Loop Target')
        loopNode.type = 'KSampler'
        loopNode.comfyClass = 'KSampler'
        loopNode.mode = 4 // BYPASS to create a badge we verify clears on teardown
        loopNode.addInput('latent_in', 'LATENT')
        loopNode.addOutput('latent_out', 'LATENT')
        graph.add(loopNode)
        extApi.getNodeId(graph, loopNode)

        const linksBefore = graph.links.size
        const selfLoopLink = loopNode.connectSlots(
          loopNode.outputs[0],
          loopNode,
          loopNode.inputs[0],
          undefined
        )
        const linksAfter = graph.links.size

        const badgesBeforeDisable = extApi.getNodeBadges(graph, loopNode).length

        simulacra.disableAll()

        const residualBadges = graph.nodes.reduce(
          (sum, node) => sum + extApi.getNodeBadges(graph, node).length,
          0
        )

        return {
          selfLoopLinkIsNull: selfLoopLink === null,
          linksUnchanged: linksBefore === linksAfter,
          badgesBeforeDisable,
          remainingPacks: extApi.activePacks().length,
          hasConnectionRulesAfter:
            extApi.runtime.registries.hasConnectionRules(),
          residualBadges
        }
      })

      expect(vetoAndTeardown).toEqual({
        selfLoopLinkIsNull: true,
        linksUnchanged: true,
        badgesBeforeDisable: 1,
        remainingPacks: 0,
        hasConnectionRulesAfter: false,
        residualBadges: 0
      })
      expect(pageErrors).toEqual([])
    })

    test('executes staged prompt pipeline with node-targeted-before-wildcard ordering and value-based abortPrompt via graphToPrompt', async ({
      comfyPage
    }) => {
      const { page } = comfyPage
      const pageErrors: string[] = []
      page.on('pageerror', (error) => {
        pageErrors.push(error.message)
      })

      const pipelineResult = await page.evaluate(async () => {
        const win = window as WindowWithExtApiGlobals
        const extApi = win.__comfyExtApi!
        const app = window.app!
        const graph = app.rootGraph
        const NodeCtor = window.LGraphNode!

        graph.clear()

        const vhsNode = new NodeCtor('Video Combine')
        vhsNode.type = 'VHS_VideoCombine'
        vhsNode.comfyClass = 'VHS_VideoCombine'
        vhsNode.addWidget(
          'text',
          'filename_prefix',
          '{cat|dog}_%date:yyyy-MM-dd_hh-mm-ss%',
          () => {}
        )
        graph.add(vhsNode)

        const saveNode = new NodeCtor('Save Image')
        saveNode.type = 'SaveImage'
        saveNode.comfyClass = 'SaveImage'
        saveNode.addWidget(
          'text',
          'filename_prefix',
          '{cat|dog}_%date:yyyy-MM-dd_hh-mm-ss%',
          () => {}
        )
        graph.add(saveNode)

        const runOrderCase = async (wildcardFirst: boolean) => {
          extApi.deactivatePack('e2e/wildcard-date')
          extApi.deactivatePack('e2e/vhs-date')
          extApi.deactivatePack('e2e/expand-choice')

          const activateWildcard = () =>
            extApi.activatePack('e2e/wildcard-date', (ctx) => {
              ctx.queue.registerPromptTransform({
                id: 'custom-scripts:date',
                stage: 'template',
                transform: ({ value }) =>
                  typeof value === 'string'
                    ? value.replace('%date:yyyy-MM-dd_hh-mm-ss%', 'GLOBAL_DATE')
                    : value
              })
            })
          const activateVhs = () =>
            extApi.activatePack('e2e/vhs-date', (ctx) => {
              ctx.queue.registerPromptTransform({
                id: 'vhs:date',
                stage: 'template',
                nodeTypes: ['VHS_VideoCombine'],
                transform: ({ value }) =>
                  typeof value === 'string'
                    ? value.replace('%date:yyyy-MM-dd_hh-mm-ss%', 'VHS_DATE')
                    : value
              })
            })

          if (wildcardFirst) {
            await activateWildcard()
            await activateVhs()
          } else {
            await activateVhs()
            await activateWildcard()
          }

          // Register expand stage AFTER template stage to prove stage ordering too
          await extApi.activatePack('e2e/expand-choice', (ctx) => {
            ctx.queue.registerPromptTransform({
              id: 'expand:choice',
              stage: 'expand',
              transform: ({ value }) =>
                typeof value === 'string'
                  ? value.replace(/\{([^{}|]+)\|[^}]+\}/g, '$1')
                  : value
            })
          })

          const prompt = await app.graphToPrompt(graph)
          return {
            vhsPrefix:
              prompt.output[String(vhsNode.id)]?.inputs.filename_prefix,
            savePrefix:
              prompt.output[String(saveNode.id)]?.inputs.filename_prefix
          }
        }

        const wildFirstResult = await runOrderCase(true)
        const targetedFirstResult = await runOrderCase(false)

        // Verify value-based abortPrompt cleanly rejects graphToPrompt
        await extApi.activatePack('e2e/abort-prepare', (ctx) => {
          ctx.queue.registerPromptTransform({
            id: 'prepare:abort-check',
            stage: 'prepare',
            transform: () => extApi.abortPrompt('Unclosed choice syntax')
          })
        })

        let abortErrorMessage = ''
        try {
          await app.graphToPrompt(graph)
        } catch (error) {
          abortErrorMessage =
            error instanceof Error ? error.message : String(error)
        }

        return {
          wildFirstResult,
          targetedFirstResult,
          abortErrorMessage
        }
      })

      expect(pipelineResult.wildFirstResult).toEqual({
        vhsPrefix: 'cat_VHS_DATE',
        savePrefix: 'cat_GLOBAL_DATE'
      })
      expect(pipelineResult.targetedFirstResult).toEqual({
        vhsPrefix: 'cat_VHS_DATE',
        savePrefix: 'cat_GLOBAL_DATE'
      })
      expect(pipelineResult.abortErrorMessage).toContain(
        'Unclosed choice syntax'
      )
      expect(pageErrors).toEqual([])
    })
  }
)
