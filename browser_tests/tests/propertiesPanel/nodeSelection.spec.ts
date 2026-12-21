import { expect } from '@playwright/test'

import { comfyPageFixture as test } from '@e2e/fixtures/ComfyPage'
import { PropertiesPanel } from '@e2e/fixtures/components/PropertiesPanel'

test.describe('Properties panel - Node selection', () => {
  let panel: PropertiesPanel

  test.beforeEach(async ({ comfyPage }) => {
    panel = new PropertiesPanel(comfyPage.page)
    await comfyPage.actionbar.propertiesButton.click()
  })

  test.describe('Single node', () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.nodeOps.selectNodes(['KSampler'])
    })

    test('should show node title in panel header', async () => {
      await expect(panel.panelTitle).toContainText('KSampler')
    })

    test('should show Parameters, Info, and Settings tabs', async () => {
      await expect(panel.getTab('Parameters')).toBeVisible()
      await expect(panel.getTab('Info')).toBeVisible()
      await expect(panel.getTab('Settings')).toBeVisible()
    })

    test('should not show Nodes tab for single node', async () => {
      await expect(panel.getTab('Nodes')).toBeHidden()
    })

    test('should display node widgets in Parameters tab', async () => {
      await expect(panel.contentArea.getByText('seed')).toBeVisible()
      await expect(panel.contentArea.getByText('steps')).toBeVisible()
    })

    test('renders a legacy widget with no type', async ({ comfyPage }) => {
      await comfyPage.page.evaluate(() => {
        const node = window.app!.graph.nodes.find(
          (candidate) => candidate.type === 'KSampler',
        )
        if (!node) throw new Error('KSampler node not found')
        const widget = {
          name: 'typeless_legacy',
          type: 'legacy_test',
          value: 0,
          options: {},
          y: 0,
          draw() {},
        }
        Reflect.deleteProperty(widget, 'type')
        node.addCustomWidget(widget)
      })

      await panel.getTab('Info').click()
      await panel.getTab('Parameters').click()
      await panel.searchWidgets('typeless_legacy')
      await expect(
        panel.contentArea.getByText('typeless_legacy', { exact: true }),
      ).toBeVisible()
    })

    test(
      'hideInPanel keeps a widget on the node but removes it from Parameters',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        const node = comfyPage.vueNodes.getNodeByTitle('KSampler')
        await comfyPage.page.evaluate(() => {
          const kSampler = window.app!.graph.nodes.find(
            (candidate) => candidate.type === 'KSampler',
          )
          if (!kSampler) throw new Error('KSampler node not found')
          window.app!.canvas.selectNode(kSampler)
        })
        await expect(panel.panelTitle).toContainText('KSampler')
        await panel.getTab('Parameters').click()
        const nodeWidget = node.getByLabel('steps', { exact: true })
        const panelWidget = panel.contentArea.getByText('steps', {
          exact: true,
        })

        await expect(nodeWidget).toBeVisible()
        await expect(panelWidget).toBeVisible()

        await comfyPage.page.evaluate(() => {
          const node = window.app!.graph.nodes.find(
            (candidate) => candidate.type === 'KSampler',
          )
          const widget = node?.widgets?.find(
            (candidate) => candidate.name === 'steps',
          )
          if (!widget) throw new Error('KSampler steps widget not found')
          widget.options.hideInPanel = true
        })

        await panel.getTab('Info').click()
        await panel.getTab('Parameters').click()
        await expect(nodeWidget).toBeVisible()
        await expect(panelWidget).toBeHidden()
      },
    )

    test(
      'should not display canvasOnly widgets',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        await comfyPage.contextMenu
          .openForVueNode(
            comfyPage.vueNodes
              .getNodeByTitle('KSampler')
              .getByTestId('node-title'),
          )
          .then((m) => m.clickMenuItemExact('Convert to Subgraph'))

        await panel.contentArea
          .getByRole('button', { name: 'ADVANCED INPUTS' })
          .click()
        await expect(panel.contentArea.getByText('steps')).toBeVisible()
        await expect(
          panel.contentArea.getByText('control after generate'),
        ).toBeHidden()
      },
    )

    test(
      'live canvasOnly writes update node and Parameters visibility',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        const nodeWidget = comfyPage.vueNodes
          .getNodeByTitle('KSampler')
          .getByLabel('steps', { exact: true })
        const panelWidget = panel.contentArea.getByText('steps', {
          exact: true,
        })

        await expect(nodeWidget).toBeVisible()
        await expect(panelWidget).toBeVisible()

        await comfyPage.page.evaluate(() => {
          const node = window.app!.graph.nodes.find(
            (candidate) => candidate.type === 'KSampler',
          )
          const widget = node?.widgets?.find(
            (candidate) => candidate.name === 'steps',
          )
          if (!widget) throw new Error('KSampler steps widget not found')
          widget.options.canvasOnly = true
        })
        await comfyPage.nextFrame()

        await expect(nodeWidget).toBeHidden()
        await expect(panelWidget).toBeHidden()

        await comfyPage.page.evaluate(() => {
          const node = window.app!.graph.nodes.find(
            (candidate) => candidate.type === 'KSampler',
          )
          const widget = node?.widgets?.find(
            (candidate) => candidate.name === 'steps',
          )
          if (!widget) throw new Error('KSampler steps widget not found')
          widget.options.canvasOnly = false
        })
        await comfyPage.nextFrame()

        await expect(nodeWidget).toBeVisible()
        await expect(panelWidget).toBeVisible()
      },
    )

    test(
      'a linked widget is suppressed while its slot remains connected',
      { tag: '@vue-nodes' },
      async ({ comfyPage }) => {
        const seed = panel.contentArea.getByRole('spinbutton', {
          name: 'seed',
          exact: true,
        })
        await comfyPage.searchBoxV2.addNode('Int')
        const intNode = await comfyPage.vueNodes.getFixtureByTitle(/Int/)
        const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')

        await ksampler.select()
        await expect(seed).toBeVisible()
        await expect(seed).toBeEnabled()
        const seedSlot = ksampler.getSlot('seed')
        await intNode.getSlot('INT').dragTo(seedSlot)
        await expect(seed).toHaveCount(0)
        await expect
          .poll(() => comfyPage.vueNodes.isSlotConnected(seedSlot))
          .toBe(true)
      },
    )
  })

  test.describe('Multi-node', () => {
    test('should show item count in title', async ({ comfyPage }) => {
      await comfyPage.nodeOps.selectNodes([
        'KSampler',
        'CLIP Text Encode (Prompt)',
      ])
      await expect(panel.panelTitle).toContainText('3 items selected')
    })

    test('should list all selected nodes in Parameters tab', async ({
      comfyPage,
    }) => {
      await comfyPage.nodeOps.selectNodes([
        'KSampler',
        'CLIP Text Encode (Prompt)',
      ])
      await expect(panel.root.getByText('KSampler')).toHaveCount(1)
      await expect(
        panel.root.getByText('CLIP Text Encode (Prompt)'),
      ).toHaveCount(2)
    })

    test('should not show Info tab for multi-selection', async ({
      comfyPage,
    }) => {
      await comfyPage.nodeOps.selectNodes([
        'KSampler',
        'CLIP Text Encode (Prompt)',
      ])
      await expect(panel.getTab('Info')).toBeHidden()
    })

    test('should toggle all sections with Expand all and Collapse all', async ({
      comfyPage,
    }) => {
      await comfyPage.nodeOps.selectNodes([
        'KSampler',
        'CLIP Text Encode (Prompt)',
      ])
      await expect(panel.expandAllButton).toBeVisible()
      await expect(panel.sectionWidgetsLists).toHaveCount(0)

      await panel.expandAllButton.click()
      await expect(panel.collapseAllButton).toBeVisible()
      await expect(panel.sectionWidgetsLists).toHaveCount(3)

      await panel.collapseAllButton.click()
      await expect(panel.expandAllButton).toBeVisible()
      await expect(panel.sectionWidgetsLists).toHaveCount(0)
    })
  })

  test.describe('Selection changes', () => {
    test('should update from no selection to node selection', async ({
      comfyPage,
    }) => {
      await expect(panel.panelTitle).toContainText('Workflow Overview')
      await comfyPage.nodeOps.selectNodes(['KSampler'])
      await expect(panel.panelTitle).toContainText('KSampler')
    })

    test('should update from node selection back to no selection', async ({
      comfyPage,
    }) => {
      await comfyPage.nodeOps.selectNodes(['KSampler'])
      await expect(panel.panelTitle).toContainText('KSampler')
      await comfyPage.page.evaluate(() => {
        window.app!.canvas.deselectAll()
      })
      await comfyPage.nextFrame()
      await expect(panel.panelTitle).toContainText('Workflow Overview')
    })

    test('should update between different single node selections', async ({
      comfyPage,
    }) => {
      await comfyPage.nodeOps.selectNodes(['KSampler'])
      await expect(panel.panelTitle).toContainText('KSampler')

      await comfyPage.page.evaluate(() => {
        window.app!.canvas.deselectAll()
      })
      await comfyPage.nextFrame()
      await comfyPage.nodeOps.selectNodes(['Empty Latent Image'])
      await expect(panel.panelTitle).toContainText('Empty Latent Image')
    })
  })

  test.describe('Tab labels', () => {
    test('should show "Parameters" tab for single node', async ({
      comfyPage,
    }) => {
      await comfyPage.nodeOps.selectNodes(['KSampler'])
      await expect(panel.getTab('Parameters')).toBeVisible()
    })

    test('should show "Nodes" tab label for multi-selection', async ({
      comfyPage,
    }) => {
      await comfyPage.nodeOps.selectNodes([
        'KSampler',
        'CLIP Text Encode (Prompt)',
      ])
      await expect(panel.getTab('Nodes')).toBeVisible()
    })
  })
})
