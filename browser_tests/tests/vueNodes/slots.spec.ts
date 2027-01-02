import {
  comfyPageFixture as test,
  comfyExpect as expect,
} from '@e2e/fixtures/ComfyPage'
import { VueNodeFixture } from '@e2e/fixtures/utils/vueNodeFixtures'
import type { Page } from '@playwright/test'

test('Hovering a widget row reveals only its own input slot until the pointer leaves @vue-nodes', async ({
  comfyPage,
}) => {
  await comfyPage.workflow.loadWorkflow(
    'primitive/static_primitive_unconnected',
  )
  const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
  const stepsDot = ksampler.getWidgetSlotDot('steps')
  await expect(stepsDot).toBeAttached()
  await expect(stepsDot).toBeHidden()

  await ksampler.widgetRow('steps').hover()
  await expect(stepsDot).toBeVisible()
  await expect(ksampler.getWidgetSlotDot('cfg')).toBeHidden()

  const { x, y, height } = (await ksampler.boundingBox())!
  await comfyPage.page.mouse.move(x - 40, y + height / 2)
  await expect(stepsDot).toBeHidden()
})

test('A hollow socket dot stays painted while an earlier hollow widget dot is hidden @vue-nodes', async ({
  comfyPage,
}) => {
  await comfyPage.nodeOps.clearGraph()
  await comfyPage.nodeOps.addNode(
    'DevToolsNodeWithOptionalComboInput',
    undefined,
    { x: 100, y: 150 },
  )
  await comfyPage.nodeOps.addNode('DevToolsNodeWithOptionalInput', undefined, {
    x: 600,
    y: 150,
  })
  const comboNode = await comfyPage.vueNodes.getFixtureByTitle(
    'Node With Optional Combo Input',
  )
  const socketNode = await comfyPage.vueNodes.getFixtureByTitle(
    'Node With Optional Input',
  )
  const widgetDot = comboNode.getWidgetSlotDot('optional_combo_input')
  await expect(widgetDot).toBeAttached()
  await expect(widgetDot).toBeHidden()

  const socketRing = socketNode
    .getSlot('optional_input')
    .getByTestId('slot-fill')
  await expect
    .poll(() =>
      socketRing.evaluate((ring) => {
        const { left, top, width, height } = ring.getBoundingClientRect()
        return document
          .elementsFromPoint(left + width / 8, top + height / 2)
          .includes(ring)
      }),
    )
    .toBe(true)
})

test('Dragging a typed output reveals compatible widget input slots @vue-nodes', async ({
  comfyPage,
}) => {
  await comfyPage.workflow.loadWorkflow(
    'primitive/static_primitive_unconnected',
  )
  const { page } = comfyPage
  const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
  const intNode = await comfyPage.nodeOps.getNodeRefByType('PrimitiveInt')
  const intOutput = comfyPage.vueNodes.getOutputSlotConnectionDot(
    String(intNode.id),
    0,
  )

  await expect(ksampler.getWidgetSlotDot('seed')).toBeHidden()

  await intOutput.hover()
  await page.mouse.down()
  const { x, y } = (await intOutput.boundingBox())!
  await page.mouse.move(x, y + 200, { steps: 5 })

  await expect(
    ksampler.getWidgetSlotDot('seed'),
    'INT widget accepts INT',
  ).toBeVisible()
  await expect(
    ksampler.getWidgetSlotDot('steps'),
    'INT widget accepts INT',
  ).toBeVisible()
  await expect(
    ksampler.getWidgetSlotDot('cfg'),
    'FLOAT widget rejects INT',
  ).toBeHidden()

  await page.mouse.up()
  await expect(ksampler.getWidgetSlotDot('seed')).toBeHidden()
})

test('Moving an existing link off an input reveals compatible widget input slots @vue-nodes', async ({
  comfyPage,
}) => {
  await comfyPage.workflow.loadWorkflow(
    'primitive/static_primitive_unconnected',
  )
  const { page } = comfyPage
  const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
  const intNode = await comfyPage.nodeOps.getNodeRefByType('PrimitiveInt')
  const seedSlot = ksampler.getSlot('seed')
  await comfyPage.vueNodes
    .getOutputSlotConnectionDot(String(intNode.id), 0)
    .dragTo(seedSlot)
  await expect
    .poll(() => comfyPage.vueNodes.isSlotConnected(seedSlot))
    .toBe(true)

  await seedSlot.hover()
  await page.mouse.down()
  const { x, y } = (await seedSlot.boundingBox())!
  await page.mouse.move(x - 50, y + 250, { steps: 5 })

  await expect(
    ksampler.getWidgetSlotDot('steps'),
    'INT widget accepts the moved INT link',
  ).toBeVisible()
  await expect(
    ksampler.getWidgetSlotDot('cfg'),
    'FLOAT widget rejects the moved INT link',
  ).toBeHidden()

  await page.mouse.up()
  await expect(ksampler.getWidgetSlotDot('steps')).toBeHidden()
})

test('Dragging from a subgraph input reveals compatible widget input slots @vue-nodes @subgraph', async ({
  comfyPage,
}) => {
  await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
  await comfyPage.vueNodes.enterSubgraph('2')
  const { page, subgraph } = comfyPage
  const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
  const seedSlot = ksampler.getSlot('seed')
  await seedSlot.dragTo(subgraph.addInputSocket)
  await expect
    .poll(() => comfyPage.vueNodes.isSlotConnected(seedSlot))
    .toBe(true)
  await ksampler.title.hover()

  const { x, y } = await (await subgraph.getInputSlot('seed')).getPosition()
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + 40, y + 250, { steps: 5 })

  await expect(
    ksampler.getWidgetSlotDot('steps'),
    'INT widget accepts INT from the subgraph input',
  ).toBeVisible()
  await expect(
    ksampler.getWidgetSlotDot('cfg'),
    'FLOAT widget rejects INT from the subgraph input',
  ).toBeHidden()

  await page.mouse.up()
  await expect(ksampler.getWidgetSlotDot('steps')).toBeHidden()
})

test('A node added mid-drag reveals its compatible widget input slots @vue-nodes', async ({
  comfyPage,
}) => {
  await comfyPage.workflow.loadWorkflow(
    'primitive/static_primitive_unconnected',
  )
  const { page } = comfyPage
  const intNode = await comfyPage.nodeOps.getNodeRefByType('PrimitiveInt')
  const intOutput = comfyPage.vueNodes.getOutputSlotConnectionDot(
    String(intNode.id),
    0,
  )
  await intOutput.hover()
  await page.mouse.down()
  const { x, y } = (await intOutput.boundingBox())!
  await page.mouse.move(x, y + 200, { steps: 5 })

  const added = await comfyPage.nodeOps.addNode('KSampler', undefined, {
    x: 600,
    y: 500,
  })
  const addedSampler = new VueNodeFixture(
    comfyPage.vueNodes.getNodeLocator(String(added.id)),
  )

  await expect(
    addedSampler.getWidgetSlotDot('steps'),
    'INT widget on the added node accepts INT',
  ).toBeVisible()
  await expect(
    addedSampler.getWidgetSlotDot('cfg'),
    'FLOAT widget on the added node rejects INT',
  ).toBeHidden()

  await page.mouse.up()
  await expect(addedSampler.getWidgetSlotDot('steps')).toBeHidden()
})

function addNodeToCurrentGraph(
  page: Page,
  type: string,
  pos: [number, number],
) {
  return page.evaluate(
    ([nodeType, nodePos]) => {
      const node = window.LiteGraph!.createNode(nodeType)!
      node.pos = nodePos
      window.app!.canvas.graph!.add(node)
      return node.id
    },
    [type, pos] as const,
  )
}

test('A node added mid-drag while dragging from an input marks its compatible outputs @vue-nodes', async ({
  comfyPage,
}) => {
  await comfyPage.workflow.loadWorkflow(
    'primitive/static_primitive_unconnected',
  )
  const { page } = comfyPage
  const ksampler = await comfyPage.vueNodes.getFixtureByTitle('KSampler')
  const stepsSlot = ksampler.getSlot('steps')
  await stepsSlot.hover()
  await page.mouse.down()
  const { x, y } = (await stepsSlot.boundingBox())!
  await page.mouse.move(x - 50, y + 250, { steps: 5 })

  const intId = await addNodeToCurrentGraph(page, 'PrimitiveInt', [700, 300])
  const floatId = await addNodeToCurrentGraph(
    page,
    'PrimitiveFloat',
    [700, 450],
  )
  const intOutput = comfyPage.vueNodes.getOutputSlotRow(String(intId), 0)
  const floatOutput = comfyPage.vueNodes.getOutputSlotRow(String(floatId), 0)

  await expect(intOutput).toBeVisible()
  await expect(
    intOutput,
    'INT output on the added node accepts the INT input drag',
  ).not.toHaveClass(/opacity-40/)
  await expect(
    floatOutput,
    'FLOAT output on the added node rejects the INT input drag',
  ).toHaveClass(/opacity-40/)

  await page.mouse.up()
})

test('A node added mid-drag inside a subgraph marks its compatible inputs @vue-nodes @subgraph', async ({
  comfyPage,
}) => {
  await comfyPage.workflow.loadWorkflow('subgraphs/basic-subgraph')
  await comfyPage.vueNodes.enterSubgraph('2')
  const { page } = comfyPage
  const vaeId = await page.evaluate(
    () =>
      window.app!.canvas.graph!.nodes.find((n) => n.type === 'VAEEncode')!.id,
  )
  const vaeOutput = comfyPage.vueNodes.getOutputSlotConnectionDot(
    String(vaeId),
    0,
  )
  await vaeOutput.hover()
  await page.mouse.down()
  const { x, y } = (await vaeOutput.boundingBox())!
  await page.mouse.move(x + 60, y + 120, { steps: 5 })

  const addedId = await addNodeToCurrentGraph(page, 'KSampler', [150, 300])
  const inputIndex = (name: string) =>
    page.evaluate(
      ([id, inputName]) =>
        window
          .app!.canvas.graph!.getNodeById(id)!
          .inputs.findIndex((input) => input.name === inputName),
      [addedId, name] as const,
    )
  const latentInput = comfyPage.vueNodes.getInputSlotRow(
    String(addedId),
    await inputIndex('latent_image'),
  )
  const modelInput = comfyPage.vueNodes.getInputSlotRow(
    String(addedId),
    await inputIndex('model'),
  )

  await expect(
    latentInput,
    'LATENT input on the added node accepts LATENT',
  ).toHaveClass(/lg-slot--compatible/)
  await expect(
    modelInput,
    'MODEL input on the added node rejects LATENT',
  ).toHaveClass(/opacity-40/)

  await page.mouse.up()
})

test('A node pasted mid-drag marks inputs its paste config creates @vue-nodes', async ({
  comfyPage,
}) => {
  const { page } = comfyPage
  await comfyPage.nodeOps.clearGraph()
  const source = await comfyPage.nodeOps.addNode('EmptyImage', undefined, {
    x: 100,
    y: 100,
  })
  const feeder = await comfyPage.nodeOps.addNode('EmptyImage', undefined, {
    x: 100,
    y: 500,
  })
  const batch = await comfyPage.nodeOps.addNode('BatchImagesNode', undefined, {
    x: 500,
    y: 500,
  })
  for (const inputSlot of [1, 2, 3, 4]) {
    await page.evaluate(
      ([feederId, batchId, slot]) => {
        const graph = window.app!.canvas.graph!
        graph
          .getNodeById(feederId)!
          .connect(0, graph.getNodeById(batchId), slot)
      },
      [feeder.id, batch.id, inputSlot] as const,
    )
    await comfyPage.nextFrame()
  }
  await page.evaluate(
    ([feederId, batchId]) => {
      const canvas = window.app!.canvas
      const graph = canvas.graph!
      canvas.selectItems([
        graph.getNodeById(feederId)!,
        graph.getNodeById(batchId)!,
      ])
    },
    [feeder.id, batch.id] as const,
  )
  await comfyPage.clipboard.copy()
  const existingIds = await page.evaluate(() =>
    window.app!.canvas.graph!.nodes.map((n) => n.id),
  )

  const sourceOutput = comfyPage.vueNodes.getOutputSlotConnectionDot(
    String(source.id),
    0,
  )
  await sourceOutput.hover()
  await page.mouse.down()
  const { x, y } = (await sourceOutput.boundingBox())!
  await page.mouse.move(x + 300, y + 100, { steps: 5 })
  await page.keyboard.press('Control+v')

  const pastedId = await page.evaluate(
    (previous) =>
      window.app!.canvas.graph!.nodes.find(
        (n) => n.type === 'BatchImagesNode' && !previous.includes(n.id),
      )!.id,
    existingIds,
  )
  const lastGrownIndex = await page.evaluate(
    (id) =>
      window
        .app!.canvas.graph!.getNodeById(id)!
        .inputs.findIndex((input) => input.name === 'images.image4'),
    pastedId,
  )
  const lastGrownInput = comfyPage.vueNodes.getInputSlotRow(
    String(pastedId),
    lastGrownIndex,
  )

  await expect(lastGrownInput).toBeVisible()
  await expect(
    lastGrownInput,
    'IMAGE input created by the paste config accepts IMAGE',
  ).not.toHaveClass(/opacity-40/)

  await page.mouse.up()
})

test('MatchType updates output color @vue-nodes', async ({ comfyPage }) => {
  await comfyPage.menu.topbar.newWorkflowButton.click()
  await comfyPage.nextFrame()

  await comfyPage.searchBoxV2.addNode('Load Image')
  const loadImage = await comfyPage.vueNodes.getFixtureByTitle('Load Image')
  await comfyPage.searchBoxV2.addNode('Switch', {
    position: { x: 600, y: 200 },
  })
  const switchNode = await comfyPage.vueNodes.getFixtureByTitle('switch')

  await loadImage.getSlot('MASK').dragTo(switchNode.getSlot('on_false'))
  const slotEl = switchNode.getSlot('output').locator('.slot-dot')
  await expect.poll(() => slotEl.getAttribute('style')).toContain('MASK')
})
