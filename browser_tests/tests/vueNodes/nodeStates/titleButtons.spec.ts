import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.describe(
  'Vue node title buttons',
  { tag: ['@vue-nodes', '@node'] },
  () => {
    test('a title button added by an extension renders in the header and reaches onTitleButtonClick', async ({
      comfyPage,
    }) => {
      await comfyPage.page.evaluate(() => {
        window.app!.registerExtension({
          name: 'TestTitleButtons',
          nodeCreated(node) {
            if (node.comfyClass !== 'ImageScale') return
            node.addTitleButton({
              name: 'help',
              text: '?',
              label: 'Show help',
              iconClass: 'icon-[lucide--circle-help]',
            })
            node.addTitleButton({ name: 'canvas-only', text: '!' })
            node.onTitleButtonClick = (button) => {
              node.title = `Clicked ${button.name}`
            }
          },
        })
      })
      await comfyPage.nodeOps.addNode('ImageScale', undefined, {
        x: 300,
        y: 600,
      })

      const node = await comfyPage.vueNodes.getFixtureByTitle('Upscale Image')
      const button = node.root.getByRole('button', { name: 'Show help' })

      await test.step('the button renders in the node header', async () => {
        await expect(button).toBeVisible()
        await expect(node.root.getByTestId('node-title-button')).toHaveCount(1)
        await expect(
          comfyPage.vueNodes
            .getNodeByTitle('KSampler')
            .getByTestId('node-title-button'),
        ).toHaveCount(0)
      })

      await test.step('clicking its corner under the resize handle calls onTitleButtonClick without resizing the node', async () => {
        const bounds = (await node.boundingBox())!
        await node.root.hover()
        const { width } = (await button.boundingBox())!
        await button.click({ position: { x: width - 3, y: 3 } })
        await expect(node.title).toHaveText('Clicked help')
        await expect(node.root).toHaveBounds(bounds)
      })

      await test.step('a button added after the node renders appears in the header', async () => {
        await comfyPage.page.evaluate(() => {
          window
            .app!.graph.nodes.find((n) => n.comfyClass === 'ImageScale')!
            .addTitleButton({
              name: 'pin',
              text: 'P',
              label: 'Pin preview',
              iconClass: 'icon-[lucide--pin]',
            })
        })
        await expect(
          node.root.getByRole('button', { name: 'Pin preview' }),
        ).toBeVisible()
      })
    })
  },
)
