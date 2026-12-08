import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'

const workflow = 'math/pack_math_chain'
const convertChain = 'Convert 3 Math Nodes to Math Expression'
const convertAll = 'Convert All Math Nodes to Math Expression'
const chainExpression = '((a + b) // 2) / b'

function packNode(
  name: string,
  python_module: string,
  required: NonNullable<ComfyNodeDef['input']>['required'],
  output: string,
): ComfyNodeDef {
  return {
    name,
    display_name: name,
    description: '',
    category: 'math',
    output_node: false,
    python_module,
    input: { required },
    input_order: { required: Object.keys(required ?? {}) },
    output: [output],
  }
}

const packNodes = [
  packNode(
    'JWIntegerAdd',
    'custom_nodes.comfyui-various',
    { a: ['INT', { default: 0 }], b: ['INT', { default: 0 }] },
    'INT',
  ),
  packNode(
    'JWIntegerDiv',
    'custom_nodes.comfyui-various',
    { a: ['INT', { default: 0 }], b: ['INT', { default: 0 }] },
    'FLOAT',
  ),
  packNode(
    'CM_IntBinaryOperation',
    'custom_nodes.ComfyMath',
    {
      op: [['Add', 'Sub', 'Mul', 'Div', 'Mod', 'Pow']],
      a: ['INT', { default: 0 }],
      b: ['INT', { default: 0 }],
    },
    'INT',
  ),
  packNode(
    'CM_FloatBinaryCondition',
    'custom_nodes.ComfyMath',
    {
      op: [['Eq', 'Neq', 'Gt', 'Gte', 'Lt', 'Lte']],
      a: ['FLOAT', { default: 0 }],
      b: ['FLOAT', { default: 0 }],
    },
    'BOOLEAN',
  ),
]

async function exportedMath(comfyPage: ComfyPage) {
  const { nodes, links } = await comfyPage.workflow.getExportedWorkflow()
  const math = nodes
    .filter((node) => node.type === 'ComfyMathExpression')
    .toSorted((a, b) =>
      String(a.widgets_values).localeCompare(String(b.widgets_values)),
    )
  const slot = (node: (typeof nodes)[number], name: string) =>
    node.inputs?.findIndex((input) => input.name === name)
  return { nodes, links, math, slot }
}

test.describe(
  'Pack math node conversion',
  { tag: ['@vue-nodes', '@node', '@oss'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.page.evaluate(async (defs) => {
        for (const def of defs) await window.app!.registerNodeDef(def.name, def)
      }, packNodes)
      await comfyPage.workflow.loadWorkflow(workflow)
    })

    test('Converts a chain across both packs from one node menu and undoes it', async ({
      comfyPage,
    }) => {
      const nodesAndLinks = async () => {
        const { nodes, links } = await comfyPage.workflow.getExportedWorkflow()
        return {
          nodes: nodes.map(({ id, type, widgets_values }) => ({
            id,
            type,
            widgets_values,
          })),
          links,
        }
      }
      const before = await nodesAndLinks()

      await test.step('Open the menu of the middle node of the chain', async () => {
        const { header } = await comfyPage.vueNodes.getFixtureByTitle('Halve')
        await comfyPage.contextMenu.openForVueNode(header)
        await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      })

      await test.step('Convert the chain', async () => {
        await comfyPage.contextMenu.clickMenuItemExact(convertChain)
        await expect(
          comfyPage.toast.withText('Converted 3 math nodes to Math Expression'),
        ).toBeVisible()
        const { nodes, links, math, slot } = await exportedMath(comfyPage)
        const landscape = nodes.filter((node) => node.id === 7)
        expect(landscape).toHaveLength(1)
        expect(math).toMatchObject([{ widgets_values: [chainExpression] }])
        expect(
          Object.fromEntries(nodes.map((node) => [node.id, node.type])),
        ).toEqual({
          1: 'PrimitiveInt',
          2: 'PrimitiveInt',
          6: 'PreviewAny',
          7: 'CM_FloatBinaryCondition',
          8: 'PreviewAny',
          9: 'CM_IntBinaryOperation',
          10: 'PreviewAny',
          [math[0].id]: 'ComfyMathExpression',
        })
        expect(links).toEqual(
          expect.arrayContaining([
            [1, 1, 0, math[0].id, slot(math[0], 'values.a'), 'INT'],
            [2, 2, 0, math[0].id, slot(math[0], 'values.b'), 'INT'],
            [6, math[0].id, 0, 6, 0, 'FLOAT'],
            [7, math[0].id, 0, 7, slot(landscape[0], 'a'), 'FLOAT'],
          ]),
        )
      })

      await test.step('Undo', async () => {
        await comfyPage.keyboard.undo()
        await expect.poll(nodesAndLinks).toEqual(before)
      })
    })

    test('Converts every supported math node from the canvas menu and reports the one it leaves', async ({
      comfyPage,
    }) => {
      await comfyPage.canvasOps.rightClick(640, 620)
      await expect(comfyPage.contextMenu.menuItem('Repair')).toBeVisible()
      await comfyPage.contextMenu.clickLitegraphMenuItem(convertAll)

      await expect(
        comfyPage.toast.withText('Converted 4 math nodes to Math Expression'),
      ).toBeVisible()
      await expect(
        comfyPage.toast.withText(
          'Left 1 math node unchanged: uses an operation Math Expression does not have (1)',
        ),
      ).toBeVisible()
      const { nodes, links, math, slot } = await exportedMath(comfyPage)
      expect(math).toMatchObject([
        { widgets_values: [chainExpression] },
        { widgets_values: ['a > 1.0'] },
      ])
      const [chain, comparison] = math
      expect(links).toEqual(
        expect.arrayContaining([
          [
            7,
            chain.id,
            0,
            comparison.id,
            slot(comparison, 'values.a'),
            'FLOAT',
          ],
          [8, comparison.id, 2, 8, 0, 'BOOLEAN'],
        ]),
      )
      expect(nodes.find((node) => node.id === 9)).toMatchObject({
        type: 'CM_IntBinaryOperation',
        widgets_values: ['Pow', 0, 2],
      })
    })
  },
)
