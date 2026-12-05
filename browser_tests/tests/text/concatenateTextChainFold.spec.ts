import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

const workflow = 'text/concatenate_text_chain'
const convertChain = 'Convert 3 Concatenate Text Nodes to Format Text'
const convertOne = 'Convert to Format Text'
const convertAll = 'Convert All Concatenate Text Nodes to Format Text'
const formatString = '{a}, {b} -- {{literal}} | {c}'

test.describe(
  'Concatenate Text conversion',
  { tag: ['@vue-nodes', '@node', '@oss'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow(workflow)
    })

    test('Converts a chain from one node menu and undoes it', async ({
      comfyPage,
    }) => {
      const nodeTypes = async () => {
        const { nodes } = await comfyPage.workflow.getExportedWorkflow()
        return Object.fromEntries(nodes.map((node) => [node.id, node.type]))
      }

      await test.step('Open the menu of the middle Concatenate Text node', async () => {
        const { header } =
          await comfyPage.vueNodes.getFixtureByTitle('Add note')
        await comfyPage.contextMenu.openForVueNode(header)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      })

      await test.step('Convert the chain', async () => {
        await comfyPage.contextMenu.clickMenuItemExact(convertChain)
        await expect(
          comfyPage.toast.withText(
            'Converted 3 Concatenate Text nodes to Format Text',
          ),
        ).toBeVisible()
        const { nodes, links } = await comfyPage.workflow.getExportedWorkflow()
        const format = nodes.filter((node) => node.type === 'StringFormat')
        expect(format).toMatchObject([{ widgets_values: [formatString] }])
        expect(
          nodes
            .map((node) => node.type)
            .filter((type) => type !== 'PreviewAny'),
        ).toEqual([
          'PrimitiveString',
          'PrimitiveStringMultiline',
          'PrimitiveString',
          'StringConcatenate',
          'StringFormat',
        ])
        expect(links).toHaveLength(4)
        expect(links).toEqual(
          expect.arrayContaining([
            [1, 1, 0, format[0].id, 1, 'STRING'],
            [2, 2, 0, format[0].id, 2, 'STRING'],
            [5, 3, 0, format[0].id, 3, 'STRING'],
            [6, format[0].id, 0, 7, 0, 'STRING'],
          ]),
        )
      })

      await test.step('Undo', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(nodeTypes).toEqual({
          1: 'PrimitiveString',
          2: 'PrimitiveStringMultiline',
          3: 'PrimitiveString',
          4: 'StringConcatenate',
          5: 'StringConcatenate',
          6: 'StringConcatenate',
          7: 'PreviewAny',
          8: 'StringConcatenate',
        })
      })
    })

    test('Runs to the same text before and after converting every node', async ({
      comfyPage,
    }) => {
      const preview = comfyPage.vueNodes
        .getNodeLocator('7')
        .getByRole('textbox')

      await test.step('Run the workflow', async () => {
        await comfyPage.command.executeCommand('Comfy.QueuePrompt')
        await expect(preview).toHaveValue(
          'a cat, wearing {a hat} -- {literal} | by Monet',
        )
      })

      await test.step('Convert every node from the canvas menu', async () => {
        await comfyPage.canvasOps.rightClick(960, 564)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
        await comfyPage.contextMenu.clickLitegraphMenuItem(convertAll)
        await expect(
          comfyPage.toast.withText(
            'Converted 4 Concatenate Text nodes to Format Text',
          ),
        ).toBeVisible()
      })

      await test.step('Change the Subject text and run again', async () => {
        await comfyPage.vueNodes
          .getNodeLocator('1')
          .getByRole('textbox')
          .fill('a dog')
        await comfyPage.command.executeCommand('Comfy.QueuePrompt')
        await expect(preview).toHaveValue(
          'a dog, wearing {a hat} -- {literal} | by Monet',
        )
      })
    })

    test('Converts a lone Concatenate Text node from its menu', async ({
      comfyPage,
    }) => {
      const { header } = await comfyPage.vueNodes.getFixtureByTitle('Lone')
      await comfyPage.contextMenu.openForVueNode(header)
      await comfyPage.contextMenu.clickMenuItemExact(convertOne)
      await expect(
        comfyPage.toast.withText(
          'Converted 1 Concatenate Text node to Format Text',
        ),
      ).toBeVisible()
      const { nodes } = await comfyPage.workflow.getExportedWorkflow()
      expect(
        nodes.filter((node) => node.type === 'StringFormat'),
      ).toMatchObject([{ widgets_values: ['leftright'] }])
      expect(
        nodes.filter((node) => node.type === 'StringConcatenate'),
      ).toHaveLength(3)
    })
  },
)
