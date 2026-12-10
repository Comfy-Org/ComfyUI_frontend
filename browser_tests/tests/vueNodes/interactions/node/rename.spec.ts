import {
  comfyExpect as expect,
  comfyPageFixture as test
} from '@e2e/fixtures/ComfyPage'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'

const testWithOpener = test.extend<{
  openerNodeType: string
  openerNode: VueNodeFixture
}>({
  openerNodeType: ['CheckpointLoaderSimple', { option: true }],
  openerNode: async ({ comfyPage, openerNodeType }, use) => {
    const refs = await comfyPage.nodeOps.getNodeRefsByType(openerNodeType)
    expect(refs, `one ${openerNodeType} in the graph`).toHaveLength(1)
    const [ref] = refs
    await comfyPage.page.evaluate((id) => {
      const node = window.app!.graph.getNodeById(id)!
      let opened = 0
      node.onDblClick = () => {
        node.title = `Opened ${++opened}`
      }
    }, ref.id)
    await use(
      new VueNodeFixture(comfyPage.vueNodes.getNodeLocator(String(ref.id)))
    )
  }
})

test.describe('Vue Nodes Renaming', { tag: '@vue-nodes' }, () => {
  test('should display node title', async ({ comfyPage }) => {
    const vueNode = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
    await expect(vueNode.header).toContainText('KSampler')
  })

  test('should allow title renaming by double clicking on the node header', async ({
    comfyPage
  }) => {
    const vueNode = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
    // Test renaming with Enter
    await vueNode.setTitle('My Custom Sampler')
    await expect(vueNode.title).toHaveText('My Custom Sampler')
    await expect(vueNode.header).toContainText('My Custom Sampler')

    // Test cancel with Escape
    await vueNode.title.dblclick()
    await comfyPage.nextFrame()
    await vueNode.titleEditor.input.fill('This Should Be Cancelled')
    await vueNode.titleEditor.cancel()
    await comfyPage.nextFrame()

    // Title should remain as the previously saved value
    await expect(vueNode.title).toHaveText('My Custom Sampler')
  })

  testWithOpener(
    'Double click node body calls the node onDblClick without editing the title, and a widget double click does not',
    async ({ comfyPage, openerNode }) => {
      const header = await openerNode.header.boundingBox()
      if (!header) throw new Error('Node header not found')

      await testWithOpener.step('Double click the node body', async () => {
        await openerNode.root.dblclick({
          position: { x: header.width / 3, y: header.height + 8 }
        })
        await comfyPage.titleEditor.expectHidden()
        await expect(openerNode.title).toHaveText('Opened 1')
      })

      await testWithOpener.step('Double click a widget', async () => {
        await openerNode.widgets.first().dblclick()
        await comfyPage.nextFrame()
        await expect(openerNode.title).toHaveText('Opened 1')
      })
    }
  )

  testWithOpener.describe('on a node with inputs', () => {
    testWithOpener.use({ openerNodeType: 'KSampler' })

    testWithOpener(
      'Double click an input slot label renames the slot without calling the node onDblClick',
      async ({ openerNode }) => {
        await openerNode.renameInputSlot('model', 'base model')

        await expect(
          openerNode.root.getByText('base model', { exact: true })
        ).toBeVisible()
        await expect(openerNode.title).toHaveText('KSampler')
      }
    )

    testWithOpener(
      'Double click an input slot label does not reach a bubbling double click listener on the node element, as a pack adds one',
      async ({ openerNode }) => {
        await openerNode.root.evaluate((element: HTMLElement) => {
          function record(event: MouseEvent) {
            if (event.detail < 2) return
            element.dataset.repeatClicks = String(
              Number(element.dataset.repeatClicks ?? 0) + 1
            )
          }
          element.addEventListener('click', record)
          element.addEventListener('dblclick', record)
        })

        await testWithOpener.step(
          'Rename the slot from its label',
          async () => {
            await openerNode.renameInputSlot('model', 'base model')
            await expect(
              openerNode.root.getByText('base model', { exact: true })
            ).toBeVisible()
            await expect(openerNode.root).not.toHaveAttribute(
              'data-repeat-clicks'
            )
          }
        )

        await testWithOpener.step(
          'Double click the node body reaches the listener',
          async () => {
            const header = await openerNode.header.boundingBox()
            if (!header) throw new Error('Node header not found')
            await openerNode.root.dblclick({
              position: { x: header.width / 3, y: header.height + 8 }
            })
            await expect(openerNode.root).toHaveAttribute(
              'data-repeat-clicks',
              '2'
            )
            await expect(openerNode.title).toHaveText('Opened 1')
          }
        )
      }
    )
  })
})
