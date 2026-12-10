import {
  comfyPageFixture as test,
  comfyExpect as expect
} from '@e2e/fixtures/ComfyPage'
import { PropertiesPanel } from '@e2e/fixtures/components/PropertiesPanel'
import {
  mockCompatibilityReplacements,
  mockDeprecatedNodeReplacements,
  mockDynamicInputReplacements,
  mockNodeReplacements,
  mockNodeReplacementsSingle
} from '@e2e/fixtures/data/nodeReplacements'
import {
  loadWorkflowAndOpenErrorsTab,
  openErrorsTab
} from '@e2e/fixtures/helpers/ErrorsTabHelper'
import {
  addSliders,
  getDeprecatedNodesGroup,
  getSwapNodesGroup,
  setupNodeReplacement
} from '@e2e/fixtures/helpers/NodeReplacementHelper'
import { TestIds } from '@e2e/fixtures/selectors'
import { getInputNames } from '@e2e/fixtures/utils/nodeInputLinks'
import { routeObjectInfoFromSetupApi } from '@e2e/fixtures/utils/objectInfo'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

const renderModes = [
  { name: 'vue nodes', vueNodesEnabled: true },
  { name: 'litegraph', vueNodesEnabled: false }
] as const

test.describe('Node replacement', { tag: ['@node', '@ui'] }, () => {
  test.use({
    initialSettings: { 'Comfy.RightSidePanel.ShowErrorsTab': true }
  })

  test.describe('Core equivalents', { tag: ['@vue-nodes', '@oss'] }, () => {
    const workflow = 'missing/core_equivalents'
    const replaceOne = 'Replace with Core Equivalent'
    const replaceSelection = 'Replace Eligible Selection with Core Nodes'

    test.describe('Installed nodes', () => {
      test.beforeEach(async ({ comfyPage }) => {
        await routeObjectInfoFromSetupApi(comfyPage.page, (objectInfo) => {
          for (const multiline of [false, true]) {
            const name = multiline ? 'JWStringMultiline' : 'JWString'
            objectInfo[name] = {
              name,
              display_name: name,
              description: '',
              category: 'utils',
              output_node: false,
              python_module: 'custom_nodes.comfyui-various',
              input: { required: { text: ['STRING', { multiline }] } },
              output: ['STRING']
            }
          }
        })
        await comfyPage.workflow.reloadAndWaitForApp()
        await comfyPage.workflow.loadWorkflow(workflow)
      })

      test('Replaces one installed node outside the selection and keeps its text and connection', async ({
        comfyPage
      }) => {
        await test.step('Select two other nodes', async () => {
          await comfyPage.vueNodes.selectNodes(['2', '3'])
        })

        await test.step('Replace the first JWString from its menu', async () => {
          const { header } =
            await comfyPage.vueNodes.getFixtureByTitle(/^JWString$/)
          await comfyPage.contextMenu.openFor(header)
          await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
          await comfyPage.contextMenu.clickMenuItemExact(replaceOne)
        })

        await test.step('Only that node becomes a core String', async () => {
          const saved = await comfyPage.workflow.getExportedWorkflow()
          expect(saved.nodes).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: 1,
                type: 'PrimitiveString',
                widgets_values: ['A quiet forest']
              }),
              expect.objectContaining({ id: 2, type: 'JWString' })
            ])
          )
          expect(saved.links).toEqual([[1, 1, 0, 4, 0, 'STRING']])
        })
      })

      test('Replaces only eligible selected nodes and undoes the batch in one step', async ({
        comfyPage
      }) => {
        const { header } =
          await comfyPage.vueNodes.getFixtureByTitle('Concatenate Text')

        await test.step('Select both JWString nodes and Concatenate Text', async () => {
          await comfyPage.vueNodes.selectNodes(['1', '2', '4'])
        })

        await test.step('Replace the eligible selection', async () => {
          await comfyPage.contextMenu.openFor(header)
          await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
          await comfyPage.contextMenu.clickMenuItemExact(replaceSelection)
          const swapped = await comfyPage.workflow.getExportedWorkflow()
          expect(swapped.nodes).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: 1,
                type: 'PrimitiveString',
                widgets_values: ['A quiet forest']
              }),
              expect.objectContaining({
                id: 2,
                type: 'PrimitiveString',
                widgets_values: ['Warm afternoon light']
              }),
              expect.objectContaining({ id: 3, type: 'JWStringMultiline' }),
              expect.objectContaining({ id: 4, type: 'StringConcatenate' })
            ])
          )
        })

        await test.step('Undo restores both nodes in one step', async () => {
          await comfyPage.keyboard.undo()
          await expect(
            comfyPage.vueNodes.getNodeByTitle(/^JWString$/)
          ).toHaveCount(2)
        })

        await test.step('The menu no longer offers replacement', async () => {
          await comfyPage.contextMenu.openForVueNode(header)
          await expect(
            comfyPage.contextMenu.menuItem(replaceSelection)
          ).toBeHidden()
          await expect(comfyPage.contextMenu.menuItem(replaceOne)).toBeHidden()
          await expect(comfyPage.contextMenu.menuItem('Repair')).toBeHidden()
        })
      })
    })

    test.describe('Missing nodes', () => {
      test.beforeEach(async ({ comfyPage }) => {
        await loadWorkflowAndOpenErrorsTab(comfyPage, workflow)
      })

      for (const { title, action, remainingType } of [
        {
          title: 'Replaces one missing type without changing the other',
          action: 'Replace Node',
          remainingType: 'JWStringMultiline'
        },
        {
          title: 'Replaces all eligible missing types',
          action: 'Replace All',
          remainingType: 'PrimitiveStringMultiline'
        }
      ]) {
        test(title, async ({ comfyPage }) => {
          const swapGroup = getSwapNodesGroup(comfyPage.page)

          await test.step('Issues lists the missing JWString types', async () => {
            await expect(swapGroup).toContainText('JWStringMultiline')
          })

          await test.step(`Click ${action}`, async () => {
            await swapGroup
              .getByRole('button', { name: action, exact: true })
              .first()
              .click()
          })

          await test.step('Replaced nodes keep their text and link', async () => {
            const saved = await comfyPage.workflow.getExportedWorkflow()
            expect(saved.nodes).toEqual(
              expect.arrayContaining([
                expect.objectContaining({
                  id: 1,
                  type: 'PrimitiveString',
                  widgets_values: ['A quiet forest']
                }),
                expect.objectContaining({
                  id: 2,
                  type: 'PrimitiveString',
                  widgets_values: ['Warm afternoon light']
                }),
                expect.objectContaining({
                  id: 3,
                  type: remainingType,
                  widgets_values: ['Layered hills\nSoft shadows']
                })
              ])
            )
            expect(saved.links).toEqual([[1, 1, 0, 4, 0, 'STRING']])
          })
        })
      }
    })
  })

  test.describe('API workflow replacement', () => {
    test.beforeEach(async ({ comfyPage }) => {
      await setupNodeReplacement(comfyPage, mockNodeReplacementsSingle)
      await loadWorkflowAndOpenErrorsTab(
        comfyPage,
        'missing/node_replacement_api'
      )
    })

    test('SaveImage filename substitutions survive replacing an API placeholder', async ({
      comfyPage
    }) => {
      const swapGroup = getSwapNodesGroup(comfyPage.page)
      await swapGroup.getByRole('button', { name: /replace node/i }).click()
      await expect(swapGroup).toBeHidden()

      await expect
        .poll(async () => {
          const prompt = await comfyPage.workflow.getExportedWorkflow({
            api: true
          })
          return prompt['2'].inputs.filename_prefix
        })
        .toBe('replacement-7')
    })
  })

  test.describe('Dynamic input replacement', () => {
    test.beforeEach(async ({ comfyPage }) => {
      await setupNodeReplacement(comfyPage, mockDynamicInputReplacements)
      await loadWorkflowAndOpenErrorsTab(
        comfyPage,
        'missing/node_replacement_dynamic'
      )
    })

    test('Replacing into Autogrow and DynamicCombo inputs keeps links and values', async ({
      comfyPage
    }) => {
      const swapGroup = getSwapNodesGroup(comfyPage.page)
      await swapGroup
        .getByRole('button', { name: 'Replace All', exact: true })
        .click()
      await expect(swapGroup).toBeHidden()

      const prompt = await comfyPage.workflow.getExportedWorkflow({ api: true })
      expect(prompt['2']).toMatchObject({
        class_type: 'BatchImagesNode',
        inputs: { 'images.image0': ['1', 0], 'images.image1': ['6', 0] }
      })
      await expect
        .poll(() => getInputNames(comfyPage, '2', 'images.'), {
          message: 'Autogrow should offer an empty slot after the moved links'
        })
        .toEqual(['images.image0', 'images.image1', 'images.image2'])
      expect(prompt['3']).toMatchObject({
        class_type: 'ResizeImageMaskNode',
        inputs: {
          input: ['2', 0],
          resize_type: 'scale by multiplier',
          'resize_type.multiplier': 1.5,
          scale_method: 'lanczos'
        }
      })
      expect(prompt['5']).toMatchObject({
        class_type: 'ControlNetLoader',
        inputs: { control_net_name: 't2iadapter_model.safetensors' }
      })
    })
  })

  test.describe('Compatible replacements', { tag: '@vue-nodes' }, () => {
    test.beforeEach(async ({ comfyPage }) => {
      await routeObjectInfoFromSetupApi(comfyPage.page, (objectInfo) =>
        addSliders(objectInfo, ['E2E_Slider', 'E2E_Slider (Compat)'])
      )
      await setupNodeReplacement(comfyPage, mockCompatibilityReplacements)
      await comfyPage.workflow.loadWorkflow('nodes/compatible_sliders')
    })

    test('Swaps one node to its compatible replacement and back from the Repair menu', async ({
      comfyPage
    }) => {
      async function savedNodes() {
        return (await comfyPage.workflow.getExportedWorkflow()).nodes.map(
          ({ id, type, widgets_values }) => ({ id, type, widgets_values })
        )
      }

      await test.step('Use the compatible replacement for the first slider', async () => {
        const { header } =
          await comfyPage.vueNodes.getFixtureByTitle(/^E2E_Slider$/)
        await comfyPage.contextMenu.openFor(header)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
        await comfyPage.contextMenu.clickMenuItemExact(
          'Use Compatible Replacement'
        )
        await expect.poll(savedNodes).toEqual([
          { id: 1, type: 'E2E_Slider (Compat)', widgets_values: [0.25] },
          { id: 2, type: 'E2E_Slider', widgets_values: [0.75] }
        ])
      })

      await test.step('Use the original node again', async () => {
        const { header } = await comfyPage.vueNodes.getFixtureByTitle(
          'E2E_Slider (Compat)'
        )
        await comfyPage.contextMenu.openFor(header)
        await comfyPage.contextMenu.clickMenuItemExact('Use Original Node')
        await expect.poll(savedNodes).toEqual([
          { id: 1, type: 'E2E_Slider', widgets_values: [0.25] },
          { id: 2, type: 'E2E_Slider', widgets_values: [0.75] }
        ])
      })

      await test.step('Undo takes back only the restore', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(savedNodes).toEqual([
          { id: 1, type: 'E2E_Slider (Compat)', widgets_values: [0.25] },
          { id: 2, type: 'E2E_Slider', widgets_values: [0.75] }
        ])
      })
    })
  })

  test.describe(
    'Compatible replacements loaded late',
    { tag: '@vue-nodes' },
    () => {
      test('Offers the compatible replacement once the compatibility pack loads, without a reload', async ({
        comfyPage
      }) => {
        const served: Parameters<typeof addSliders>[1] = ['E2E_Slider']
        await routeObjectInfoFromSetupApi(comfyPage.page, (objectInfo) =>
          addSliders(objectInfo, served)
        )
        await setupNodeReplacement(comfyPage, mockCompatibilityReplacements)
        await comfyPage.workflow.loadWorkflow('nodes/compatible_sliders')
        const { header } =
          await comfyPage.vueNodes.getFixtureByTitle(/^E2E_Slider$/)

        await test.step('Before the compatibility pack loads, the Repair menu has no compatible replacement', async () => {
          await comfyPage.contextMenu.openFor(header)
          await expect(
            comfyPage.contextMenu.menuItem('Use Compatible Replacement')
          ).toBeHidden()
          await comfyPage.page.keyboard.press('Escape')
          await comfyPage.contextMenu.waitForHidden()
        })

        await test.step('Load the compatibility pack late: fetch the node definitions and reload them, as late custom-node loading does', async () => {
          served.push('E2E_Slider (Compat)')
          await comfyPage.page.evaluate(async () => {
            const app = window.app!
            await app.reloadNodeDefs(await app.getNodeDefs())
          })
        })

        await test.step('The Repair menu now offers the compatible replacement', async () => {
          await comfyPage.contextMenu.openFor(header)
          await expect(
            comfyPage.contextMenu.menuItem('Use Compatible Replacement')
          ).toBeVisible()
        })
      })
    }
  )

  test.describe('Compatible replacements in the Issues tab', () => {
    const workflow = 'nodes/compatible_sliders'

    test.beforeEach(async ({ comfyPage }) => {
      await routeObjectInfoFromSetupApi(comfyPage.page, (objectInfo) =>
        addSliders(objectInfo, ['E2E_Slider', 'E2E_Slider (Compat)'])
      )
      await setupNodeReplacement(comfyPage, mockCompatibilityReplacements)
    })

    test(
      'Lists compatible replacements in the Issues tab and swaps them all in one undo step',
      {
        tag: '@vue-nodes'
      },
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow(workflow)
        const panel = new PropertiesPanel(comfyPage.page)
        const offer = comfyPage.page.getByTestId(
          TestIds.dialogs.compatibilityOfferGroup
        )

        await test.step('The Issues tab lists the offer', async () => {
          await panel.open(comfyPage.actionbar.propertiesButton)
          await expect(panel.errorsTabIcon).toHaveAccessibleName(
            'Compatible replacements are available'
          )
          await panel.errorsTab.click()
          await expect(offer).toContainText(
            'Some nodes in this workflow are incompatible with the latest version of ComfyUI.'
          )
        })

        await test.step('Accepting swaps both nodes and keeps their values', async () => {
          await offer
            .getByRole('button', {
              name: 'Use Compatible Replacements for 2 Nodes'
            })
            .click()
          await expect(offer).toBeHidden()
          const saved = await comfyPage.workflow.getExportedWorkflow()
          expect(saved.nodes).toHaveLength(2)
          expect(saved.nodes).toEqual(
            expect.arrayContaining([
              expect.objectContaining({
                id: 1,
                type: 'E2E_Slider (Compat)',
                widgets_values: [0.25]
              }),
              expect.objectContaining({
                id: 2,
                type: 'E2E_Slider (Compat)',
                widgets_values: [0.75]
              })
            ])
          )
        })

        await test.step('Undo restores both originals in one step', async () => {
          await comfyPage.keyboard.undo()
          await expect
            .poll(async () =>
              (await comfyPage.workflow.getExportedWorkflow()).nodes.map(
                (node) => node.type
              )
            )
            .toEqual(['E2E_Slider', 'E2E_Slider'])
        })
      }
    )

    test(
      'Skip for Now leaves the workflow unchanged',
      {
        tag: '@vue-nodes'
      },
      async ({ comfyPage }) => {
        await comfyPage.workflow.loadWorkflow(workflow)
        await openErrorsTab(comfyPage)
        const offer = comfyPage.page.getByTestId(
          TestIds.dialogs.compatibilityOfferGroup
        )

        await test.step('Skip for Now hides the offer', async () => {
          await offer.getByRole('button', { name: 'Skip for Now' }).click()
          await expect(offer).toBeHidden()
        })

        await test.step('The workflow keeps its original nodes', async () => {
          const saved = await comfyPage.workflow.getExportedWorkflow()
          expect(saved.nodes.map((node) => node.type)).toEqual([
            'E2E_Slider',
            'E2E_Slider'
          ])
          expect(await comfyPage.workflow.isCurrentWorkflowModified()).toBe(
            false
          )
        })
      }
    )

    test('Never lists compatible replacements on the classic canvas', async ({
      comfyPage
    }) => {
      await comfyPage.workflow.loadWorkflow(workflow)
      const panel = new PropertiesPanel(comfyPage.page)

      await test.step('The properties panel has no Issues tab', async () => {
        await panel.open(comfyPage.actionbar.propertiesButton)
        await expect(panel.errorsTab).toBeHidden()
      })
    })
  })

  test.describe('Deprecated node replacement', () => {
    test.beforeEach(async ({ comfyPage }) => {
      await setupNodeReplacement(comfyPage, mockDeprecatedNodeReplacements)
      await comfyPage.workflow.loadWorkflow('nodes/deprecated_image_batch')
    })

    test('Offers installed deprecated nodes for replacement without reporting an error', async ({
      comfyPage
    }) => {
      await expect(
        comfyPage.page.getByTestId(TestIds.dialogs.errorOverlay)
      ).toBeHidden()
      await openErrorsTab(comfyPage)

      const deprecatedGroup = getDeprecatedNodesGroup(comfyPage.page)
      await expect(deprecatedGroup).toContainText('ImageBatch')
      await deprecatedGroup
        .getByRole('button', { name: 'Replace All', exact: true })
        .click()
      await expect(deprecatedGroup).toBeHidden()

      const prompt = await comfyPage.workflow.getExportedWorkflow({ api: true })
      expect(prompt['2']).toMatchObject({
        class_type: 'BatchImagesNode',
        inputs: { 'images.image0': ['1', 0], 'images.image1': ['6', 0] }
      })
      expect(prompt['4']).toMatchObject({
        class_type: 'SaveImage',
        inputs: { images: ['2', 0] }
      })
    })
  })

  for (const mode of renderModes) {
    test.describe(
      `(${mode.name})`,
      { tag: mode.vueNodesEnabled ? ['@vue-nodes'] : [] },
      () => {
        test.describe('Single replacement', () => {
          test.beforeEach(async ({ comfyPage }) => {
            await setupNodeReplacement(comfyPage, mockNodeReplacementsSingle)
            await loadWorkflowAndOpenErrorsTab(
              comfyPage,
              'missing/node_replacement_simple'
            )
          })

          test('Swap Nodes group appears in errors tab for replaceable nodes', async ({
            comfyPage
          }) => {
            const swapGroup = getSwapNodesGroup(comfyPage.page)
            await expect(swapGroup).toBeVisible()
            await expect(
              swapGroup.getByTestId(TestIds.dialogs.errorGroupDisplayMessage)
            ).toHaveText(/\S/)
            await expect(swapGroup).toContainText('E2E_OldSampler')
            await expect(
              swapGroup.getByRole('button', {
                name: 'Replace All',
                exact: true
              })
            ).toBeVisible()
          })

          test('Shows direct row label and locate action for a single replacement group', async ({
            comfyPage
          }) => {
            const swapGroup = getSwapNodesGroup(comfyPage.page)
            const rowLabel = swapGroup.getByRole('button', {
              name: 'E2E_OldSampler',
              exact: true
            })

            await expect(rowLabel).toBeVisible()
            await expect(
              swapGroup.getByRole('button', {
                name: 'Locate node on canvas',
                exact: true
              })
            ).toBeVisible()
            await expect(
              swapGroup.getByTestId(TestIds.dialogs.swapNodeGroupCount)
            ).toHaveCount(0)

            await comfyPage.canvasOps.pan(
              { x: -800, y: -800 },
              { x: 200, y: 500 }
            )
            const offsetBeforeLocate = await comfyPage.canvasOps.getOffset()

            await rowLabel.click()

            await expect
              .poll(() => comfyPage.canvasOps.getOffset())
              .not.toEqual(offsetBeforeLocate)
          })

          test('Replace Node replaces a single group in-place', async ({
            comfyPage
          }) => {
            const swapGroup = getSwapNodesGroup(comfyPage.page)
            await swapGroup
              .getByRole('button', { name: /replace node/i })
              .click()
            await expect(swapGroup).toBeHidden()

            const workflow = await comfyPage.workflow.getExportedWorkflow()
            expect(
              workflow.nodes,
              'Node count should be unchanged after in-place replacement'
            ).toHaveLength(2)

            const nodeTypes = workflow.nodes.map((n) => n.type)
            expect(nodeTypes).not.toContain('E2E_OldSampler')
            expect(nodeTypes).toContain('KSampler')

            const ksampler = workflow.nodes.find((n) => n.type === 'KSampler')
            expect(
              ksampler?.id,
              'Replaced node should keep the original id'
            ).toBe(1)

            const linkFromReplacedToDecode = workflow.links?.find(
              (l) => l[1] === 1 && l[3] === 2
            )
            expect(
              linkFromReplacedToDecode,
              'Output link from replaced node to VAEDecode should be preserved'
            ).toBeDefined()
          })

          test('Widget values are preserved after replacement', async ({
            comfyPage
          }) => {
            await getSwapNodesGroup(comfyPage.page)
              .getByRole('button', { name: /replace node/i })
              .click()

            const workflow = await comfyPage.workflow.getExportedWorkflow()
            const ksampler = workflow.nodes.find((n) => n.type === 'KSampler')

            expect(ksampler?.widgets_values).toBeDefined()
            const widgetValues = ksampler!.widgets_values as unknown[]
            expect(widgetValues).toEqual([
              42,
              'randomize',
              20,
              7,
              'euler',
              'normal',
              1
            ])

            if (mode.vueNodesEnabled) {
              await expect(
                comfyPage.vueNodes.getWidgetByName('KSampler', 'denoise')
              ).toHaveValue(/^1(?:\.0+)?$/)
            }
          })

          test('Success toast is shown after replacement', async ({
            comfyPage
          }) => {
            await getSwapNodesGroup(comfyPage.page)
              .getByRole('button', { name: /replace node/i })
              .click()

            await expect(comfyPage.toast.visibleToasts.first()).toContainText(
              /replaced|swapped/i
            )
          })
        })

        test.describe('Same-type replacement group', () => {
          test.beforeEach(async ({ comfyPage }) => {
            await setupNodeReplacement(comfyPage, mockNodeReplacementsSingle)
            await loadWorkflowAndOpenErrorsTab(
              comfyPage,
              'missing/node_replacement_same_type'
            )
          })

          test('Groups same-type replacement rows behind the title disclosure', async ({
            comfyPage
          }) => {
            const swapGroup = getSwapNodesGroup(comfyPage.page)
            const countBadge = swapGroup.getByTestId(
              TestIds.dialogs.swapNodeGroupCount
            )
            const childRows = swapGroup.getByRole('listitem')
            const expandButton = swapGroup.getByRole('button', {
              name: 'Expand E2E_OldSampler',
              exact: true
            })

            await expect(expandButton).toBeVisible()
            await expect(countBadge).toHaveText('2')
            await expect(childRows).toHaveCount(0)

            await expandButton.click()
            await expect(childRows).toHaveCount(2)
            await expect(
              swapGroup.getByRole('button', {
                name: 'E2E_OldSampler',
                exact: true
              })
            ).toHaveCount(2)

            await swapGroup
              .getByRole('button', {
                name: 'Collapse E2E_OldSampler',
                exact: true
              })
              .click()
            await expect(childRows).toHaveCount(0)
          })
        })

        test.describe('Multi-type replacement', () => {
          test.beforeEach(async ({ comfyPage }) => {
            await setupNodeReplacement(comfyPage, mockNodeReplacements)
            await loadWorkflowAndOpenErrorsTab(
              comfyPage,
              'missing/node_replacement_multi'
            )
          })

          test('Replace All replaces all groups across multiple types', async ({
            comfyPage
          }) => {
            const swapGroup = getSwapNodesGroup(comfyPage.page)
            await expect(swapGroup).toBeVisible()
            await expect(swapGroup).toContainText('E2E_OldSampler')
            await expect(swapGroup).toContainText('E2E_OldUpscaler')

            await swapGroup
              .getByRole('button', { name: 'Replace All', exact: true })
              .click()
            await expect(swapGroup).toBeHidden()

            const workflow = await comfyPage.workflow.getExportedWorkflow()
            const nodeTypes = workflow.nodes.map((n) => n.type)
            expect(nodeTypes).not.toContain('E2E_OldSampler')
            expect(nodeTypes).not.toContain('E2E_OldUpscaler')
            expect(nodeTypes).toContain('KSampler')
            expect(nodeTypes).toContain('ImageScaleBy')
          })

          test('Output connections are preserved across replacement with output mapping', async ({
            comfyPage
          }) => {
            await getSwapNodesGroup(comfyPage.page)
              .getByRole('button', { name: 'Replace All', exact: true })
              .click()

            const replacedNodeOutputLinkCount = await comfyPage.page.evaluate(
              (nodeId) =>
                window.app!.graph.getNodeById(nodeId)?.outputs[0]?.links
                  ?.length ?? 0,
              toNodeId(2)
            )
            expect(
              replacedNodeOutputLinkCount,
              'Replaced upscaler should still drive its downstream consumer'
            ).toBeGreaterThan(0)
          })
        })
      }
    )
  }

  test(
    'Replacement keeps its position when enabling Vue Nodes',
    { tag: ['@vue-nodes'] },
    async ({ comfyPage }) => {
      test.slow()
      await setupNodeReplacement(comfyPage, mockNodeReplacementsSingle)
      await loadWorkflowAndOpenErrorsTab(
        comfyPage,
        'missing/node_replacement_simple'
      )
      await comfyPage.menu.topbar.setVueNodesEnabled(false)
      await comfyPage.nextFrame()

      await getSwapNodesGroup(comfyPage.page)
        .getByRole('button', { name: /replace node/i })
        .click()

      const [ksampler] = await comfyPage.nodeOps.getNodeRefsByTitle('KSampler')
      await ksampler.dragBy({ x: 120, y: 90 })
      await comfyPage.nextFrame()
      const draggedTitlePosition = await ksampler.getTitlePosition()

      await comfyPage.menu.topbar.setVueNodesEnabled(true)

      const { header } = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
      await expect
        .poll(async () => {
          const box = await header.boundingBox()
          if (!box) return Number.POSITIVE_INFINITY
          return Math.max(
            Math.abs(box.x + box.width / 2 - draggedTitlePosition.x),
            Math.abs(box.y + box.height / 2 - draggedTitlePosition.y)
          )
        })
        .toBeLessThanOrEqual(2)
    }
  )
})
